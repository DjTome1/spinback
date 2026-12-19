import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { ZipFile } from '../../cli/zipReader';

/** Builds a minimal zip (no CRC check needed by the reader). */
function buildZip(files: { name: string; data: Buffer; deflate: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const body = f.deflate ? deflateRawSync(f.data) : f.data;
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(0x800, 6);
    loc.writeUInt16LE(f.deflate ? 8 : 0, 8);
    loc.writeUInt32LE(body.length, 18);
    loc.writeUInt32LE(f.data.length, 22);
    loc.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt16LE(f.deflate ? 8 : 0, 10);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    locals.push(loc, name, body);
    centrals.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('ZipFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spinback-zip-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('lists entries and extracts stored and deflated files', () => {
    const text = Buffer.from('osu file format v14\n'.repeat(50));
    const path = join(dir, 'a.osz');
    writeFileSync(
      path,
      buildZip([
        { name: 'song [Hard].osu', data: text, deflate: true },
        { name: 'audio.mp3', data: Buffer.from([1, 2, 3]), deflate: false },
      ]),
    );
    const zip = new ZipFile(path);
    try {
      expect(zip.entries.map((e) => e.name)).toEqual(['song [Hard].osu', 'audio.mp3']);
      expect(zip.extract(zip.entries[0]!).equals(text)).toBe(true);
      expect([...zip.extract(zip.entries[1]!)]).toEqual([1, 2, 3]);
    } finally {
      zip.close();
    }
  });

  it('rejects files that are not zips', () => {
    const path = join(dir, 'b.osz');
    writeFileSync(path, 'not a zip');
    expect(() => new ZipFile(path)).toThrow(/non è uno zip/);
  });
});
