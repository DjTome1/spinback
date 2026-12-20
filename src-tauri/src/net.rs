//! A game for two over the network. One player hosts (a TCP port, which can be opened on the
//! router to play over the internet), the other connects; what they say to each other is
//! decided in TypeScript (`src/core/net/protocol.ts`), here only lines of text go through.
//! On the local network the rooms are found by asking on a UDP port (`DISCOVERY_PORT`).
//!
//! Nothing listens until the user hosts a room, and only one guest at a time is let in. The
//! other side is never trusted: lines have a maximum length, and whoever sends longer ones,
//! or stays silent before introducing themselves, is disconnected.

use crate::text::msg;
use serde::Serialize;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{
    IpAddr, Ipv4Addr, Shutdown, SocketAddr, SocketAddrV4, TcpListener, TcpStream, ToSocketAddrs,
    UdpSocket,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

pub const DISCOVERY_PORT: u16 = 24872;
/// Longest line accepted, in bytes: the messages are small.
const MAX_LINE: usize = 16 * 1024;
const MAX_NAME: usize = 64;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// A connected guest must say something within this time (then TypeScript keeps watch).
const FIRST_LINE_TIMEOUT: Duration = Duration::from_secs(8);
/// How often the waiting threads look whether they have to stop.
const POLL: Duration = Duration::from_millis(100);
const QUESTION: &[u8] = b"spinback?1";
const ANSWER: &str = "spinback!1\n";

/// What happens on the connection. JSON: `{ "type": "line", "text": "…" }`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum NetEvent {
    /// The other player is connected.
    Connected {
        address: String,
    },
    Line {
        text: String,
    },
    /// The connection is over (a host goes on waiting for another guest).
    Disconnected,
}

type Sink = Arc<dyn Fn(NetEvent) + Send + Sync>;

/// A player's end of the connection; dropped = closed, with its threads.
struct Link {
    stop: Arc<AtomicBool>,
    peer: Peer,
}

/// The connected player, if any. Only the thread that reads from them empties it, after telling
/// that they are gone: the next guest is let in only then, and can never be taken for the old one.
type Peer = Arc<Mutex<Option<TcpStream>>>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Drop for Link {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        hang_up(&self.peer);
    }
}

/// Ends the connection; the reading thread notices and does the rest.
fn hang_up(peer: &Peer) {
    if let Some(s) = lock(peer).as_ref() {
        let _ = s.shutdown(Shutdown::Both);
    }
}

impl Link {
    /// Opens the port and waits for guests, one at a time.
    fn host(port: u16, name: &str, on: Sink) -> std::io::Result<(Self, u16)> {
        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let link = Link {
            stop: Arc::default(),
            peer: Arc::default(),
        };
        let (stop, peer) = (link.stop.clone(), link.peer.clone());
        thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, from)) => {
                        if lock(&peer).is_some() {
                            // Somebody is already playing.
                            drop(stream);
                        } else {
                            let _ = attach(stream, from, &peer, &stop, &on);
                        }
                    }
                    Err(e) if e.kind() == ErrorKind::WouldBlock => thread::sleep(POLL),
                    Err(_) => thread::sleep(POLL),
                }
            }
        });
        answer_questions(
            port,
            name.to_owned(),
            link.stop.clone(),
            link.peer.clone(),
            DISCOVERY_PORT,
        );
        Ok((link, port))
    }

    fn join(address: &str, on: Sink) -> std::io::Result<Self> {
        let link = Link {
            stop: Arc::default(),
            peer: Arc::default(),
        };
        let mut last = std::io::Error::from(ErrorKind::AddrNotAvailable);
        for a in address.to_socket_addrs()? {
            match TcpStream::connect_timeout(&a, CONNECT_TIMEOUT) {
                Ok(s) => {
                    attach(s, a, &link.peer, &link.stop, &on)?;
                    return Ok(link);
                }
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    fn send(&self, text: &str) -> std::io::Result<()> {
        if text.len() >= MAX_LINE || text.contains('\n') {
            return Err(ErrorKind::InvalidInput.into());
        }
        let mut peer = lock(&self.peer);
        let Some(stream) = peer.as_mut() else {
            return Err(ErrorKind::NotConnected.into());
        };
        let sent = stream.write_all(format!("{text}\n").as_bytes());
        if sent.is_err() {
            // The reading thread sees the end and tells the interface.
            let _ = stream.shutdown(Shutdown::Both);
        }
        sent
    }
}

/// Takes a connected stream as the other player and reads it on a thread of its own.
fn attach(
    stream: TcpStream,
    from: SocketAddr,
    peer: &Peer,
    stop: &Arc<AtomicBool>,
    on: &Sink,
) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
    stream.set_read_timeout(Some(FIRST_LINE_TIMEOUT))?;
    let reading = stream.try_clone()?;
    *lock(peer) = Some(stream);
    if stop.load(Ordering::SeqCst) {
        // Closed meanwhile: nobody else would hang up.
        hang_up(peer);
    }
    on(NetEvent::Connected {
        address: from.ip().to_string(),
    });
    let (peer, stop, on) = (peer.clone(), stop.clone(), on.clone());
    thread::spawn(move || {
        read_lines(reading, &on);
        hang_up(&peer);
        if !stop.load(Ordering::SeqCst) {
            on(NetEvent::Disconnected);
        }
        *lock(&peer) = None;
    });
    Ok(())
}

/// Reads until the connection ends, times out before the first line or breaks the rules.
fn read_lines(stream: TcpStream, on: &Sink) {
    let Ok(control) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(stream);
    let mut first = true;
    loop {
        let mut line = Vec::new();
        match (&mut reader)
            .take(MAX_LINE as u64)
            .read_until(b'\n', &mut line)
        {
            Ok(n) if n > 0 && line.ends_with(b"\n") => line.pop(),
            // The end, or a line that is too long.
            _ => return,
        };
        let Ok(text) = String::from_utf8(line) else {
            return;
        };
        if first {
            first = false;
            if control.set_read_timeout(None).is_err() {
                return;
            }
        }
        on(NetEvent::Line { text });
    }
}

/// While the room is free, answers who looks for rooms on the local network.
fn answer_questions(port: u16, name: String, stop: Arc<AtomicBool>, peer: Peer, udp_port: u16) {
    // Port taken (another room on this PC): the address can still be typed.
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, udp_port)) else {
        return;
    };
    let _ = socket.set_read_timeout(Some(POLL));
    let name: String = name.chars().take(MAX_NAME).collect();
    let answer = format!("{ANSWER}{port}\n{name}");
    thread::spawn(move || {
        let mut buf = [0u8; 64];
        while !stop.load(Ordering::SeqCst) {
            // An error is a timeout, or the answer to somebody who is gone.
            let Ok((n, from)) = socket.recv_from(&mut buf) else {
                continue;
            };
            if &buf[..n] == QUESTION && lock(&peer).is_none() {
                let _ = socket.send_to(answer.as_bytes(), from);
            }
        }
    });
}

/// A room on the local network. JSON: `{ "address": "192.168.1.5:24872", "name": "…" }`.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Room {
    pub address: String,
    pub name: String,
}

fn parse_answer(bytes: &[u8], from: IpAddr) -> Option<Room> {
    let text = std::str::from_utf8(bytes).ok()?;
    let (port, name) = text.strip_prefix(ANSWER)?.split_once('\n')?;
    let port: u16 = port.parse().ok().filter(|p| *p > 0)?;
    Some(Room {
        address: SocketAddr::new(from, port).to_string(),
        name: name
            .chars()
            .filter(|c| !c.is_control())
            .take(MAX_NAME)
            .collect(),
    })
}

/// Asks the local networks for rooms and collects the answers for `wait`.
fn find_rooms(targets: &[SocketAddrV4], wait: Duration) -> std::io::Result<Vec<Room>> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    socket.set_broadcast(true)?;
    socket.set_read_timeout(Some(POLL))?;
    for t in targets {
        // A network that is down must not stop the others.
        let _ = socket.send_to(QUESTION, t);
    }
    let mut rooms: Vec<Room> = Vec::new();
    let end = Instant::now() + wait;
    let mut buf = [0u8; 512];
    while Instant::now() < end {
        let Ok((n, from)) = socket.recv_from(&mut buf) else {
            continue;
        };
        if let Some(room) = parse_answer(&buf[..n], from.ip()) {
            if !rooms.contains(&room) {
                rooms.push(room);
            }
        }
    }
    Ok(rooms)
}

/// IPv4 addresses of this PC on its networks, each with its broadcast address.
fn networks() -> Vec<(Ipv4Addr, Option<Ipv4Addr>)> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.addr {
            if_addrs::IfAddr::V4(a) if !a.ip.is_loopback() && !a.ip.is_link_local() => {
                Some((a.ip, a.broadcast))
            }
            _ => None,
        })
        .collect()
}

#[derive(Default)]
pub struct NetState(Mutex<Option<Link>>);

fn sink(channel: Channel<NetEvent>) -> Sink {
    Arc::new(move |e| {
        let _ = channel.send(e);
    })
}

/// Opens a room; returns its port (the one asked for, or a free one for 0).
#[tauri::command]
pub async fn net_host(
    state: State<'_, NetState>,
    port: u16,
    name: String,
    on_event: Channel<NetEvent>,
) -> Result<u16, String> {
    let mut slot = lock(&state.0);
    drop(slot.take());
    let (link, port) =
        Link::host(port, &name, sink(on_event)).map_err(|e| msg("cannotOpenPort", &[&port, &e]))?;
    *slot = Some(link);
    Ok(port)
}

/// Enters a room: `address` = host name or IP, with the port.
#[tauri::command]
pub async fn net_join(
    state: State<'_, NetState>,
    address: String,
    on_event: Channel<NetEvent>,
) -> Result<(), String> {
    drop(lock(&state.0).take());
    let target = address.clone();
    let link = tauri::async_runtime::spawn_blocking(move || Link::join(&target, sink(on_event)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| msg("cannotReachRoom", &[&address, &e]))?;
    *lock(&state.0) = Some(link);
    Ok(())
}

#[tauri::command]
pub async fn net_send(state: State<'_, NetState>, text: String) -> Result<(), String> {
    match lock(&state.0).as_ref() {
        Some(link) => link.send(&text),
        None => Err(ErrorKind::NotConnected.into()),
    }
    .map_err(|e| msg("notSent", &[&e]))
}

/// Sends the guest away; the room stays open.
#[tauri::command]
pub async fn net_drop(state: State<'_, NetState>) -> Result<(), String> {
    if let Some(link) = lock(&state.0).as_ref() {
        hang_up(&link.peer);
    }
    Ok(())
}

/// Closes the room, or leaves it.
#[tauri::command]
pub async fn net_close(state: State<'_, NetState>) -> Result<(), String> {
    drop(lock(&state.0).take());
    Ok(())
}

/// Rooms on the local network (takes about a second).
#[tauri::command]
pub async fn net_rooms() -> Result<Vec<Room>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut targets = vec![SocketAddrV4::new(Ipv4Addr::BROADCAST, DISCOVERY_PORT)];
        for (_, broadcast) in networks() {
            targets.extend(broadcast.map(|b| SocketAddrV4::new(b, DISCOVERY_PORT)));
        }
        find_rooms(&targets, Duration::from_millis(900))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

/// Addresses of this PC on its networks, to tell the other player.
#[tauri::command]
pub async fn net_addresses() -> Vec<String> {
    networks().iter().map(|(ip, _)| ip.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};

    const WAIT: Duration = Duration::from_secs(5);

    fn events() -> (Sink, Receiver<NetEvent>) {
        let (tx, rx) = channel();
        let tx = Mutex::new(tx);
        let on: Sink = Arc::new(move |e| {
            let _ = lock(&tx).send(e);
        });
        (on, rx)
    }
    fn line(text: &str) -> NetEvent {
        NetEvent::Line { text: text.into() }
    }
    fn connected(rx: &Receiver<NetEvent>) {
        let e = rx.recv_timeout(WAIT).unwrap();
        assert!(matches!(e, NetEvent::Connected { .. }), "{e:?}");
    }

    #[test]
    fn two_players_talk_and_the_room_stays_open_for_another() {
        let (on_host, host_rx) = events();
        let (host, port) = Link::host(0, "Ada", on_host).unwrap();
        let address = format!("127.0.0.1:{port}");
        for _ in 0..2 {
            let (on_guest, guest_rx) = events();
            let guest = Link::join(&address, on_guest).unwrap();
            connected(&guest_rx);
            connected(&host_rx);
            guest.send("{\"t\":\"hello\"}").unwrap();
            assert_eq!(
                host_rx.recv_timeout(WAIT).unwrap(),
                line("{\"t\":\"hello\"}")
            );
            host.send("però ♪").unwrap();
            assert_eq!(guest_rx.recv_timeout(WAIT).unwrap(), line("però ♪"));
            drop(guest);
            assert_eq!(host_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
            assert!(host.send("nobody").is_err());
        }
    }

    #[test]
    fn closing_the_room_tells_the_guest() {
        let (on_host, host_rx) = events();
        let (host, port) = Link::host(0, "Ada", on_host).unwrap();
        let (on_guest, guest_rx) = events();
        let _guest = Link::join(&format!("127.0.0.1:{port}"), on_guest).unwrap();
        connected(&guest_rx);
        connected(&host_rx);
        drop(host);
        assert_eq!(guest_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
        // Whoever closes is not told.
        assert!(host_rx.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn a_third_player_is_turned_away() {
        let (on_host, host_rx) = events();
        let (_host, port) = Link::host(0, "Ada", on_host).unwrap();
        let address = format!("127.0.0.1:{port}");
        let (on_a, _a_rx) = events();
        let _a = Link::join(&address, on_a).unwrap();
        connected(&host_rx);
        let (on_b, b_rx) = events();
        let _b = Link::join(&address, on_b).unwrap();
        connected(&b_rx);
        assert_eq!(b_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
        assert!(host_rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[test]
    fn a_guest_sent_away_leaves_the_place_to_the_next() {
        let (on_host, host_rx) = events();
        let (host, port) = Link::host(0, "Ada", on_host).unwrap();
        let address = format!("127.0.0.1:{port}");
        for i in 0..20 {
            let (on_guest, _rx) = events();
            let guest = Link::join(&address, on_guest).unwrap();
            connected(&host_rx);
            hang_up(&host.peer);
            assert_eq!(host_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
            // The next one comes at once, and stays.
            let next = loop {
                let (on_next, next_rx) = events();
                let next = Link::join(&address, on_next).unwrap();
                if let Ok(e) = host_rx.recv_timeout(Duration::from_millis(400)) {
                    assert!(matches!(e, NetEvent::Connected { .. }), "{i}: {e:?}");
                    break (next, next_rx);
                }
            };
            next.0.send("here").unwrap();
            assert_eq!(host_rx.recv_timeout(WAIT).unwrap(), line("here"));
            drop((guest, next));
            assert_eq!(host_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
        }
    }

    #[test]
    fn too_long_lines_end_the_connection() {
        let (on_host, host_rx) = events();
        let (host, port) = Link::host(0, "Ada", on_host).unwrap();
        assert!(host.send(&"x".repeat(MAX_LINE)).is_err());
        assert!(host.send("two\nlines").is_err());
        let mut raw = TcpStream::connect(("127.0.0.1", port)).unwrap();
        connected(&host_rx);
        let _ = raw.write_all(&vec![b'x'; MAX_LINE + 10]);
        assert_eq!(host_rx.recv_timeout(WAIT).unwrap(), NetEvent::Disconnected);
    }

    #[test]
    fn nobody_at_the_address_is_an_error() {
        // A port just closed again.
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let (on, _rx) = events();
        assert!(Link::join(&format!("127.0.0.1:{port}"), on).is_err());
    }

    #[test]
    fn rooms_answer_only_while_free() {
        // A port of its own: the app may be open on this PC.
        let probe = UdpSocket::bind("127.0.0.1:0").unwrap();
        let udp = probe.local_addr().unwrap().port();
        drop(probe);
        let (stop, peer): (Arc<AtomicBool>, Peer) = Default::default();
        answer_questions(4321, "Ada ♪".into(), stop.clone(), peer.clone(), udp);
        let target = [SocketAddrV4::new(Ipv4Addr::LOCALHOST, udp)];
        let wait = Duration::from_millis(400);
        let room = Room {
            address: "127.0.0.1:4321".into(),
            name: "Ada ♪".into(),
        };
        assert_eq!(find_rooms(&target, wait).unwrap(), [room]);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        *lock(&peer) = Some(TcpStream::connect(listener.local_addr().unwrap()).unwrap());
        assert_eq!(find_rooms(&target, wait).unwrap(), []);
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn strange_answers_are_ignored() {
        let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
        for bad in [
            &b"hello"[..],
            b"spinback!1\n",
            b"spinback!1\n0\nx",
            b"spinback!1\n99999\nx",
            b"\xff\xfe",
        ] {
            assert_eq!(parse_answer(bad, ip), None);
        }
        let long = format!("{ANSWER}80\na\u{7}{}", "b".repeat(200));
        let room = parse_answer(long.as_bytes(), ip).unwrap();
        assert_eq!(room.name.chars().count(), MAX_NAME);
        assert!(!room.name.contains('\u{7}'));
    }
}
