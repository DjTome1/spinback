/** Maps made in Spinback: Rust commands (`created.rs`) and file pickers. */
import { open } from '@tauri-apps/plugin-dialog';
import { createdOsu, type CreatedInfo } from '../../core/osu/created';
import { invoke } from '../../native';

export interface NewMap {
  id: string;
  songId: string;
  folder: string;
  audioFile: string;
}

export type ExtraKind = 'cover' | 'video';

/** Copies the audio into a new map; it joins the library with the first `saveCreated`. */
export const beginCreated = (audio: string): Promise<NewMap> => invoke('created_begin', { audio });

/** Adds or replaces the cover or the video; returns the file name of the copy. */
export const addCreatedFile = (id: string, kind: ExtraKind, path: string): Promise<string> =>
  invoke('created_add_file', { id, kind, path });

export const removeCreatedFile = (id: string, kind: ExtraKind): Promise<void> =>
  invoke('created_remove_file', { id, kind });

export const saveCreated = (info: CreatedInfo): Promise<void> =>
  invoke('created_save', { id: info.id, contents: createdOsu(info) });

/** Deletes the map (the app's copies, never the original files) and its charts. */
export const deleteCreated = (id: string): Promise<void> => invoke('created_delete', { id });

/** Same formats as `created.rs`. */
const FORMATS = {
  audio: ['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus'],
  cover: ['jpg', 'jpeg', 'png', 'webp'],
  video: ['mp4', 'm4v', 'webm', 'mov'],
};

export async function pickFile(kind: keyof typeof FORMATS, title: string): Promise<string | null> {
  const res = await open({
    multiple: false,
    directory: false,
    title,
    filters: [{ name: title, extensions: FORMATS[kind] }],
  });
  return typeof res === 'string' ? res : null;
}
