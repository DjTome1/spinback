/** The app's room, on the connection made by Rust. */
import { Channel } from '@tauri-apps/api/core';
import { useEffect, useState } from 'preact/hooks';
import { invoke } from '../native';
import { Room, type Wire, type WireEvent } from './room';

/** A room found on the local network. */
export interface FoundRoom {
  address: string;
  name: string;
}

const channel = (on: (e: WireEvent) => void) => {
  const c = new Channel<WireEvent>();
  c.onmessage = on;
  return c;
};

const wire: Wire = {
  host: (port, name, on) => invoke<number>('net_host', { port, name, onEvent: channel(on) }),
  join: (address, on) => invoke('net_join', { address, onEvent: channel(on) }),
  send: (text) => invoke('net_send', { text }),
  drop: () => invoke('net_drop'),
  close: () => invoke('net_close'),
};

const room = new Room(wire);
export const getRoom = () => room;

export function useRoom(): Room {
  const [, setTick] = useState(0);
  useEffect(() => room.subscribe(() => setTick((t) => t + 1)), []);
  return room;
}

export const findRooms = () => invoke<FoundRoom[]>('net_rooms');
export const ownAddresses = () => invoke<string[]>('net_addresses');
