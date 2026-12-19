/**
 * Commands of the Rust side. Same as Tauri's `invoke`, but the errors arrive as message keys
 * with their values (`src-tauri/src/text.rs`) and are turned into the interface language here.
 */
import { invoke as tauriInvoke, type InvokeArgs } from '@tauri-apps/api/core';
import { localizeNative } from './core/i18n';

export const invoke = <T>(command: string, args?: InvokeArgs): Promise<T> =>
  tauriInvoke<T>(command, args).catch((e: unknown) => {
    throw typeof e === 'string' ? localizeNative(e) : e;
  });
