/**
 * Typed wrappers around the Rust HID commands. Messages arrive through a Tauri
 * `Channel` (lower latency than global events). Shapes mirror `src-tauri/src/hid/reader.rs`.
 */
import { Channel, isTauri } from '@tauri-apps/api/core';
import { invoke } from '../native';
import type { ButtonId, ControllerProfile } from '../core/controller/profile';

export interface HidDeviceInfo {
  path: string;
  vendorId: number;
  productId: number;
  product: string | null;
  manufacturer: string | null;
  serial: string | null;
  usagePage: number;
  usage: number;
  interfaceNumber: number;
}

export type HidMessage =
  | { type: 'raw'; tUs: number; data: number[] }
  | { type: 'buttonDown' | 'buttonUp'; tUs: number; button: ButtonId }
  | { type: 'platter' | 'fader' | 'knob'; tUs: number; value: number }
  | {
      type: 'stats';
      reportsPerSec: number;
      changedPerSec: number;
      reportLen: number;
      decoding: boolean;
    }
  | { type: 'error'; message: string }
  | { type: 'closed' };

export interface OpenedDevice {
  vendorId: number;
  productId: number;
  decoding: boolean;
}

export const inTauri = (): boolean => isTauri();

export function listDevices(): Promise<HidDeviceInfo[]> {
  return invoke('hid_list_devices');
}

/** `slot`: 0 = the turntable of the app, 1 = the one of the second player. */
export function openDevice(
  slot: number,
  path: string,
  raw: boolean,
  onMessage: (m: HidMessage) => void,
): Promise<OpenedDevice> {
  const channel = new Channel<HidMessage>();
  channel.onmessage = onMessage;
  return invoke('hid_open', { slot, path, raw, onMessage: channel });
}

export function closeDevice(slot: number): Promise<void> {
  return invoke('hid_close', { slot });
}

export function loadProfile(): Promise<ControllerProfile | null> {
  return invoke('profile_load');
}

/** Returns the path of the written file. */
export function saveProfile(profile: ControllerProfile): Promise<string> {
  return invoke('profile_save', { profile });
}

export function appDataDir(): Promise<string> {
  return invoke('app_data_dir');
}

export function nowUs(): Promise<number> {
  return invoke('now_us');
}

/** Game controllers (Generic Desktop / Joystick or Gamepad) are listed first. */
export function isGameController(d: HidDeviceInfo): boolean {
  return d.usagePage === 0x01 && (d.usage === 0x04 || d.usage === 0x05);
}

export const hex = (n: number, digits = 2): string =>
  n.toString(16).toUpperCase().padStart(digits, '0');

/** Saves a diagnostic capture in %APPDATA%/Spinback/hid-captures; returns the path. */
export function saveCapture(fileName: string, contents: string): Promise<string> {
  return invoke('capture_save', { fileName, contents });
}
