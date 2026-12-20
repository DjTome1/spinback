/**
 * Lobby of a game over the network: open a room or enter one, then the host picks the song,
 * the guest says when they are ready (downloading the map first if they do not have it) and
 * the host starts. Everybody chooses their own profile; the host's options count for both.
 */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import { isPort } from '../../core/game/duel';
import { TIMING_LABEL } from '../../core/game/judge';
import type { GameSettings } from '../../core/game/settings';
import { resolvePlayableProfile } from '../../core/library/mapStats';
import type { DiffItem } from '../../core/library/songs';
import { setIdOf, withPort, type NetSong } from '../../core/net/protocol';
import { useDownloads } from '../../mirror/downloads';
import { findRooms, ownAddresses, useRoom, type FoundRoom } from '../../net';
import type { Room, RoomProblem } from '../../net/room';
import { usePlayer } from '../../progress/playerStore';
import { rich } from '../rich';
import { PROFILE_LABEL } from '../select/labels';
import { useLibrary } from '../select/libraryStore';
import { useSlotStates } from './duelDevices';
import type { DuelSong } from './DuelScreen';
import { rulesOf } from './NetGame';
import { ProfilePicker, randomSong, SongCard } from './parts';

/** The list of the rooms around is read again this long after the last time. */
const LOOK_EVERY_MS = 3000;

interface Props {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  song: DuelSong | null;
  onSong: (song: DuelSong) => void;
  onPickSong: () => void;
}

export function NetLobby(props: Props) {
  const room = useRoom();
  return room.status === 'together' ? (
    <Together {...props} room={room} />
  ) : (
    <Door {...props} room={room} />
  );
}

function problemText(p: RoomProblem): string {
  if (typeof p === 'object') return p.message;
  return {
    refused: tr('net.refused'),
    version: tr('net.otherVersion'),
    lost: tr('net.connectionLost'),
    closedByHost: tr('net.closedByHost'),
  }[p];
}

// --- before: open or enter a room -----------------------------------------------------------

function Door({ settings, onSettings, room }: Props & { room: Room }) {
  const { duel } = settings;
  const player = usePlayer();
  const { status, role } = room;
  const busy = status !== 'closed';
  const hosting = busy && role === 'host';
  const [port, setPort] = useState(String(duel.port));
  const [address, setAddress] = useState(duel.address);
  const setDuel = (patch: Partial<typeof duel>) => onSettings({ duel: { ...duel, ...patch } });
  const portOk = isPort(Number(port));

  const host = () => {
    if (!portOk) return;
    setDuel({ port: Number(port) });
    void room.host(Number(port), player.name);
  };
  const join = (to: string) => {
    if (to) void room.join(to, player.name);
  };
  const enterTyped = () => {
    setDuel({ address: address.trim() });
    join(withPort(address));
  };

  return (
    <>
      {room.problem && <p class="warn net-problem">{problemText(room.problem)}</p>}
      <div class="net-door">
        <section class="duel-card duel-card-0">
          <h3>{tr('net.openARoom')}</h3>
          {!hosting ? (
            <>
              <p class="muted small">{tr('net.openARoomHint')}</p>
              <label class="net-field">
                {tr('net.port')}
                <input
                  inputMode="numeric"
                  value={port}
                  maxLength={5}
                  disabled={busy}
                  onInput={(e) => setPort(e.currentTarget.value.replace(/\D/g, ''))}
                />
              </label>
              {!portOk && <p class="warn small">{tr('net.portRange')}</p>}
              <button class="primary" disabled={busy || !portOk} onClick={host}>
                {tr('net.open')}
              </button>
            </>
          ) : status === 'asked' ? (
            <div class="net-ask">
              <p>{rich('net.wantsToPlay', { name: room.rival.name })}</p>
              <div class="duel-song-actions">
                <button class="primary" onClick={() => room.answer(true)}>
                  {tr('net.letIn')}
                </button>
                <button onClick={() => room.answer(false)}>{tr('net.no')}</button>
              </div>
            </div>
          ) : (
            <Hosting room={room} />
          )}
          {hosting && (
            <button class="link small" onClick={() => room.close()}>
              {tr('net.closeTheRoom')}
            </button>
          )}
        </section>

        <section class="duel-card duel-card-1">
          <h3>{tr('net.enterARoom')}</h3>
          {busy && role === 'guest' ? (
            <div class="net-ask">
              <p>{status === 'asking' ? tr('net.waitingForTheHost') : tr('net.calling')}</p>
              <button onClick={() => room.close()}>{tr('net.cancel')}</button>
            </div>
          ) : (
            <>
              <RoomsAround looking={!busy} onEnter={join} disabled={busy} />
              <label class="net-field">
                {tr('net.address')}
                <input
                  value={address}
                  placeholder="192.168.1.5"
                  maxLength={200}
                  disabled={busy}
                  onInput={(e) => setAddress(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && address.trim()) enterTyped();
                  }}
                />
              </label>
              <button disabled={busy || !address.trim()} onClick={enterTyped}>
                {tr('net.enter')}
              </button>
            </>
          )}
        </section>
      </div>
      <p class="muted small duel-note">{tr('net.howItWorks')}</p>
    </>
  );
}

/** The open room: what to tell the other player. */
function Hosting({ room }: { room: Room }) {
  const [own, setOwn] = useState<string[]>([]);
  useEffect(() => {
    ownAddresses()
      .then(setOwn)
      .catch(() => undefined);
  }, []);
  if (room.status === 'opening') return <p class="muted">…</p>;
  return (
    <>
      <p>{tr('net.waitingForAPlayer')}</p>
      <p class="muted small">{tr('net.sameNetwork')}</p>
      <ul class="net-addresses">
        {own.map((ip) => (
          <li key={ip}>
            <code>
              {ip}:{room.port}
            </code>
          </li>
        ))}
      </ul>
      <p class="muted small">{rich('net.overTheInternet', { port: room.port })}</p>
    </>
  );
}

/** Rooms on the local network, looked for while the list is on screen. */
function RoomsAround(props: {
  looking: boolean;
  disabled: boolean;
  onEnter: (address: string) => void;
}) {
  const [rooms, setRooms] = useState<FoundRoom[] | null>(null);
  useEffect(() => {
    if (!props.looking) return;
    let on = true;
    let timer = 0;
    const look = () => {
      findRooms()
        .then((r) => on && setRooms(r))
        .catch(() => on && setRooms([]))
        .finally(() => {
          if (on) timer = window.setTimeout(look, LOOK_EVERY_MS);
        });
    };
    look();
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [props.looking]);
  if (!rooms?.length)
    return (
      <p class="muted small net-rooms">
        {rooms ? tr('net.noRoomsAround') : tr('net.lookingForRooms')}
      </p>
    );
  return (
    <div class="net-rooms">
      {rooms.map((r) => (
        <button key={r.address} disabled={props.disabled} onClick={() => props.onEnter(r.address)}>
          <b>{r.name}</b> <small class="muted">{r.address}</small>
        </button>
      ))}
    </div>
  );
}

// --- together: song, profiles, ready --------------------------------------------------------

const songOf = (d: DiffItem): NetSong => ({
  id: d.id,
  setId: d.created ? null : setIdOf(d.songId),
  title: d.titleUnicode || d.title,
  artist: d.artistUnicode || d.artist,
  version: d.version,
});

function Together({
  settings,
  onSettings,
  song,
  onSong,
  onPickSong,
  room,
}: Props & { room: Room }) {
  const { duel } = settings;
  const lib = useLibrary();
  const host = room.role === 'host';
  const wanted = host ? song?.id : room.song?.id;
  const diff = wanted ? (lib.diffs.find((d) => d.id === wanted) ?? null) : null;
  const choice = duel.profiles[0];
  const profile = diff && resolvePlayableProfile(choice, diff.stats);
  const [turntable] = useSlotStates([{ turntable: 0 }, { keys: 'all' }]);
  const { me, rival } = room;

  useEffect(() => {
    if (host) room.setSong(diff && songOf(diff));
  }, [host, diff?.id]);
  useEffect(
    () => room.setMe(diff !== null, profile),
    [room.song?.id, diff === null, profile, me.has, me.profile],
  );

  return (
    <>
      <div class="duel-main">
        <section class="duel-card duel-card-0 ready">
          <h3 class="net-name">{me.name}</h3>
          <div class="duel-state">
            <span class={`led ${turntable.ready ? 'on' : ''}`} /> <b>{turntable.name}</b>
            <span class="muted">{turntable.text}</span>
          </div>
          <p class="muted small">{tr('net.keyboardWorksToo')}</p>
          <ProfilePicker
            profile={choice}
            onProfile={(p) => onSettings({ duel: { ...duel, profiles: [p, duel.profiles[1]] } })}
            diff={diff}
          />
        </section>

        <div class="duel-middle">
          {room.song && !diff && !host ? (
            <MissingSong song={room.song} settings={settings} />
          ) : (
            <SongCard diff={diff} loading={Boolean(wanted) && !lib.loaded} />
          )}
          {host ? (
            <>
              <div class="duel-song-actions">
                <button onClick={onPickSong}>{tr('duel.chooseTheSong')}</button>
                <button
                  disabled={lib.diffs.length === 0}
                  onClick={() => {
                    const d = randomSong(lib.diffs);
                    if (d) onSong(d);
                  }}
                >
                  {tr('duel.random')}
                </button>
              </div>
              <button
                class="primary big"
                disabled={!room.canStart}
                onClick={() => room.start(rulesOf(settings))}
              >
                {tr('duel.start')}
              </button>
              {room.song && rival.has && !rival.ready && (
                <p class="muted small net-center">
                  {tr('net.waitingForReady', { name: rival.name })}
                </p>
              )}
            </>
          ) : (
            <>
              <button
                class={`primary big ${me.ready ? 'on' : ''}`}
                disabled={!me.has || !me.profile}
                aria-pressed={me.ready}
                onClick={() => room.setReady(!me.ready)}
              >
                {me.ready ? tr('net.readyWait') : tr('net.iAmReady')}
              </button>
              {!room.song && (
                <p class="muted small net-center">
                  {tr('net.theHostChooses', { name: rival.name })}
                </p>
              )}
            </>
          )}
        </div>

        <section class={`duel-card duel-card-1 ${rival.ready ? 'ready' : ''}`}>
          <h3 class="net-name">{rival.name}</h3>
          <div class="duel-state">
            <span class="led on" /> <b>{tr('duel.connected')}</b>
            {room.ping !== null && <span class="muted">{tr('net.ping', { ms: room.ping })}</span>}
          </div>
          {rival.has && rival.profile ? (
            <p>{tr('duel.playsIn', { profile: PROFILE_LABEL[rival.profile] })}</p>
          ) : (
            <p class="small warn">{room.song ? tr('net.doesNotHaveIt') : tr('net.noSongYet')}</p>
          )}
          {rival.ready && <p class="net-ready">✓ {tr('net.isReady')}</p>}
          <button class="link small net-leave" onClick={() => room.close()}>
            {host ? tr('net.closeTheRoom') : tr('net.leaveTheRoom')}
          </button>
        </section>
      </div>
      <p class="muted small duel-note">
        {host
          ? tr('net.yourRules', { timing: TIMING_LABEL[settings.timing] })
          : tr('net.hostRules', { name: rival.name })}
      </p>
    </>
  );
}

/** The host's song is not in this library: from the mirrors, if it is an osu! map. */
function MissingSong({ song, settings }: { song: NetSong; settings: GameSettings }) {
  const downloads = useDownloads();
  const lib = useLibrary();
  const { setId } = song;
  const job = setId === null ? null : downloads.jobOf(setId);
  const here = setId !== null && downloads.isDone(setId);
  const name = `${song.artist} - ${song.title}`;
  return (
    <div class="duel-song net-missing">
      <div class="kicker">{song.artist}</div>
      <h3>{song.title}</h3>
      <div class="small muted">[{song.version}]</div>
      {setId === null ? (
        <p class="warn small">{tr('net.cannotBeDownloaded')}</p>
      ) : job && job.state !== 'failed' ? (
        <p class="small">
          {tr('net.downloading', {
            percent: job.total > 0 ? Math.round((job.received / job.total) * 100) : 0,
          })}
        </p>
      ) : here ? (
        <p class="warn small">
          {lib.scanning || lib.stats.running ? tr('net.addingIt') : tr('net.differentVersion')}
        </p>
      ) : (
        <>
          <p class="warn small">{job?.error ?? tr('net.youDoNotHaveIt')}</p>
          <button onClick={() => downloads.add(setId, name, settings.downloadVideo)}>
            {tr('net.downloadIt')}
          </button>
        </>
      )}
    </div>
  );
}
