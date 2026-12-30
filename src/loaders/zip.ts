import { inflateRawSync } from "node:zlib";

/** One file inside a zip archive, not yet decompressed. */
interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** Thrown for archives that cannot be read. */
export class ZipError extends Error {
  override name = "ZipError";
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * A minimal zip reader, enough for Office files: stored and deflated entries,
 * no encryption, no zip64. Every read is capped, so a small archive cannot
 * expand into gigabytes (a "zip bomb").
 */
export class ZipReader {
  private readonly view: DataView;
  private readonly entries = new Map<string, ZipEntry>();

  constructor(
    private readonly bytes: Uint8Array,
    private readonly maxEntryBytes: number,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.readDirectory();
  }

  private u16(at: number): number {
    return this.view.getUint16(at, true);
  }

  private u32(at: number): number {
    return this.view.getUint32(at, true);
  }

  private readDirectory(): void {
    const len = this.bytes.byteLength;
    // The end record is in the last 22 bytes, plus a comment of up to 64 KB.
    let eocd = -1;
    for (let i = len - 22; i >= Math.max(0, len - 22 - 0xffff); i--) {
      if (this.u32(i) === EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError("not a zip archive");
    const count = this.u16(eocd + 10);
    let at = this.u32(eocd + 16);
    if (count === 0xffff || at === 0xffffffff)
      throw new ZipError("zip64 is not supported");

    const decoder = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (at + 46 > len || this.u32(at) !== CENTRAL) throw new ZipError("corrupt zip");
      const nameLength = this.u16(at + 28);
      const entry: ZipEntry = {
        method: this.u16(at + 10),
        compressedSize: this.u32(at + 20),
        size: this.u32(at + 24),
        localOffset: this.u32(at + 42),
        name: decoder.decode(this.bytes.subarray(at + 46, at + 46 + nameLength)),
      };
      this.entries.set(entry.name, entry);
      at += 46 + nameLength + this.u16(at + 30) + this.u16(at + 32);
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The decompressed bytes of one entry, or undefined if there is no such entry. */
  read(name: string): Uint8Array | undefined {
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    if (entry.size > this.maxEntryBytes) {
      throw new ZipError(`"${name}" is too large once decompressed`);
    }
    const at = entry.localOffset;
    if (at + 30 > this.bytes.byteLength || this.u32(at) !== LOCAL) {
      throw new ZipError("corrupt zip");
    }
    const start = at + 30 + this.u16(at + 26) + this.u16(at + 28);
    const data = this.bytes.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new ZipError(`unsupported compression in "${name}"`);
    try {
      // The size in the directory can lie: cap the real output too.
      return inflateRawSync(data, { maxOutputLength: this.maxEntryBytes });
    } catch (err) {
      throw new ZipError(`cannot decompress "${name}" (${(err as Error).message})`);
    }
  }
}
