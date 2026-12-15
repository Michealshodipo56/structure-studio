export const MiB = 1024 * 1024;
export function dataView(bytes: Uint8Array) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.length); }
export async function decompress(bytes: Uint8Array, format: "deflate" | "deflate-raw" | "gzip", limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot unzip files. Use current Android Chrome or desktop Firefox/Chrome.");
  const input = Uint8Array.from(bytes);
  const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  try {
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > limit) throw new Error("Expanded data exceeds the safety limit");
      parts.push(item.value);
    }
    const output = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { output.set(part, at); at += part.length; }
    return output;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
const tables = new Map<number, Uint32Array>();
export function checksum(bytes: Uint8Array, polynomial = 0x82f63b78, prefix?: number) {
  let table = tables.get(polynomial);
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? (c >>> 1) ^ polynomial : c >>> 1;
      table[i] = c;
    }
    tables.set(polynomial, table);
  }
  let c = prefix === undefined ? -1 : table[(-1 ^ prefix) & 255] ^ (-1 >>> 8);
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (~c) >>> 0;
}
export function maskedCrc(crc: number) { return (((crc >>> 15) | (crc << 17)) + 0xa282ead8) >>> 0; }
export class Reader {
  readonly view: DataView;
  at = 0;
  constructor(readonly bytes: Uint8Array) { this.view = dataView(bytes); }
  take(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || this.at + n > this.bytes.length) throw new Error("Truncated binary record");
    const p = this.at; this.at += n; return p;
  }
  byte() { return this.view.getUint8(this.take(1)); }
  varint() {
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const b = this.byte(); n += (b & 0x7f) * 2 ** (7 * i);
      if (!Number.isSafeInteger(n)) break;
      if (!(b & 0x80)) return n;
    }
    throw new Error("Invalid variable-length integer");
  }
  slice(n: number) { const at = this.take(n); return this.bytes.subarray(at, at + n); }
  field() { return this.slice(this.varint()); }
  get done() { return this.at === this.bytes.length; }
}
