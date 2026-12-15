/** Bounded, little/big endian file NBT. Preserves the original tag types. */
export type NbtValue = number | bigint | string | Uint8Array | Int32Array | BigInt64Array | NbtCompound | NbtList;
export type NbtTag = { type: number; value: NbtValue };
export type NbtCompound = Record<string, NbtTag>;
export type NbtList = { elementType: number; items: NbtValue[] };
const utf8 = new TextDecoder();
const enc = new TextEncoder();
export class NbtReader {
  private view: DataView;
  private budget = 2_000_000;
  constructor(readonly bytes: Uint8Array, readonly little = true, public at = 0) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  take(size: number) {
    if (size < 0 || !Number.isSafeInteger(size) || this.at + size > this.bytes.length) throw new Error("Truncated NBT data");
    const at = this.at; this.at += size; return at;
  }
  u8() { return this.view.getUint8(this.take(1)); }
  private text() { const size = this.view.getUint16(this.take(2), this.little); const at = this.take(size); return utf8.decode(this.bytes.subarray(at, at + size)); }
  private length() {
    const n = this.view.getInt32(this.take(4), this.little);
    if (n < 0 || n > 16_777_216) throw new Error("NBT array length exceeds safety limit");
    return n;
  }
  read(type: number, depth = 0): NbtValue {
    if (depth > 40 || --this.budget < 0) throw new Error("NBT exceeds complexity limit");
    const v = this.view, le = this.little;
    switch (type) {
      case 1: return v.getInt8(this.take(1));
      case 2: return v.getInt16(this.take(2), le);
      case 3: return v.getInt32(this.take(4), le);
      case 4: return v.getBigInt64(this.take(8), le);
      case 5: return v.getFloat32(this.take(4), le);
      case 6: return v.getFloat64(this.take(8), le);
      case 7: { const size = this.length(); const at = this.take(size); return this.bytes.subarray(at, at + size); }
      case 8: return this.text();
      case 9: {
        const elementType = this.u8(), size = this.length();
        if ((elementType === 0 && size) || elementType > 12 || size > this.budget || size > this.bytes.length - this.at) throw new Error("Invalid or oversized NBT list");
        const items: NbtValue[] = [];
        for (let i = 0; i < size; i++) items.push(this.read(elementType, depth + 1));
        return { elementType, items };
      }
      case 10: {
        const out: NbtCompound = Object.create(null);
        for (;;) {
          const child = this.u8();
          if (!child) return out;
          const name = this.text();
          if (Object.hasOwn(out, name)) throw new Error("Duplicate NBT key");
          out[name] = {type: child, value: this.read(child, depth + 1)};
        }
      }
      case 11: { const size = this.length(); const at = this.take(size * 4);
        return Int32Array.from({length: size}, (_, i) => v.getInt32(at + i * 4, le)); }
      case 12: { const size = this.length(); const at = this.take(size * 8); const a = new BigInt64Array(size);
        for (let i = 0; i < size; i++) a[i] = v.getBigInt64(at + i * 8, le);
        return a; }
      default: throw new Error("Unknown NBT tag: " + type);
    }
  }
  root(): { name: string; value: NbtCompound } {
    if (this.u8() !== 10) throw new Error("Expected an NBT compound");
    return { name: this.text(), value: this.read(10) as NbtCompound };
  }
}
export class NbtWriter {
  private data = new Uint8Array(4096);
  private view = new DataView(this.data.buffer);
  private at = 0;
  constructor(private little = true) {}
  private alloc(n: number) {
    if (this.at + n > 128 * 1024 * 1024) throw new Error("Export exceeds the 128 MiB file limit");
    if (this.at + n > this.data.length) {
      const next = new Uint8Array(Math.min(128 * 1024 * 1024, Math.max(this.data.length * 2, this.at + n)));
      next.set(this.data); this.data = next; this.view = new DataView(next.buffer);
    }
    const at = this.at; this.at += n; return at;
  }
  private byte(n: number) { const at = this.alloc(1); this.view.setUint8(at, n); }
  private int(n: number) { const at = this.alloc(4); this.view.setInt32(at, n, this.little); }
  private bytes(b: Uint8Array) { const at = this.alloc(b.length); this.data.set(b, at); }
  private text(s: string) {
    const b = enc.encode(s);
    if (b.length > 65535) throw new Error("NBT string is too long");
    const at = this.alloc(2); this.view.setUint16(at, b.length, this.little);
    this.bytes(b);
  }
  private tag(type: number, val: NbtValue, depth = 0) {
    if (depth > 40) throw new Error("NBT nesting exceeds safety limit");
    const le = this.little;
    switch (type) {
      case 1: this.byte(val as number); break;
      case 2: { const at = this.alloc(2); this.view.setInt16(at, val as number, le); break; }
      case 3: this.int(val as number); break;
      case 4: { const at = this.alloc(8); this.view.setBigInt64(at, val as bigint, le); break; }
      case 5: { const at = this.alloc(4); this.view.setFloat32(at, val as number, le); break; }
      case 6: { const at = this.alloc(8); this.view.setFloat64(at, val as number, le); break; }
      case 7: { const a = val as Uint8Array; this.int(a.length); this.bytes(a); break; }
      case 8: this.text(val as string); break;
      case 9: { const {elementType, items} = val as NbtList; this.byte(elementType); this.int(items.length); for (const item of items) this.tag(elementType, item, depth + 1); break; }
      case 10: for (const [name, item] of Object.entries(val as NbtCompound)) {
        this.byte(item.type); this.text(name); this.tag(item.type, item.value, depth + 1);
      } this.byte(0); break;
      case 11: { const a = val as Int32Array; this.int(a.length); for (const n of a) this.int(n); break; }
      case 12: { const a = val as BigInt64Array; this.int(a.length); for (const n of a) this.tag(4,n,depth+1); break; }
      default: throw new Error("Unsupported NBT tag: " + type);
    }
  }
  root(value: NbtCompound, name = ""): Uint8Array<ArrayBuffer> {
    this.byte(10); this.text(name); this.tag(10,value);
    return this.data.slice(0,this.at);
  }
}
export const tag = (type: number, value: NbtValue): NbtTag => ({type,value});
export const compound = (value: NbtTag | undefined, name: string): NbtCompound => {
  if (value?.type !== 10) throw new Error("Invalid or missing " + name);
  return value.value as NbtCompound;
};
export const list = (value: NbtTag | undefined, elementType: number, name: string): NbtValue[] => {
  if (value?.type !== 9) throw new Error("Invalid or missing " + name);
  const a = value.value as NbtList;
  if (a.elementType !== elementType && !(a.elementType === 0 && !a.items.length)) throw new Error("Wrong NBT list type for " + name);
  return a.items;
};
