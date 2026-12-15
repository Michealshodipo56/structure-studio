import { checksum, dataView, decompress, maskedCrc, MiB, Reader } from "./binary";
import type { LocalWorldFiles } from "./world-files";
const decoder = new TextDecoder();
const MAX_BLOCK = 16 * MiB;
const MAX_RECORD = 32 * MiB;
export interface SubchunkRecord {
  x: number; z: number; y: number; dimension: number; data: Uint8Array;
}
type Key = Omit<SubchunkRecord, "data">;
export type BlockEntityRecord=Omit<SubchunkRecord,"y">;
function subchunkKey(key: Uint8Array): Key | undefined {
  if ((key.length !== 10 && key.length !== 14) || key[key.length - 2] !== 0x2f) return;
  const v = dataView(key);
  return {x:v.getInt32(0,true), z:v.getInt32(4,true), dimension:key.length === 14 ? v.getInt32(8,true) : 0, y:v.getInt8(key.length - 1)};
}
function blockEntityKey(key:Uint8Array):Omit<BlockEntityRecord,"data">|undefined{
  if((key.length!==9&&key.length!==13)||key.at(-1)!==0x31)return;
  const v=dataView(key);return {x:v.getInt32(0,true),z:v.getInt32(4,true),dimension:key.length===13?v.getInt32(8,true):0};
}
function* logs(bytes: Uint8Array): Generator<Uint8Array> {
  const view = dataView(bytes);
  let at = 0, pending: Uint8Array[] = [], size = 0;
  while (at < bytes.length) {
    const blockEnd = Math.min(bytes.length, (Math.floor(at / 32768) + 1) * 32768);
    if (at + 7 > blockEnd) {
      if (bytes.subarray(at,blockEnd).some(Boolean)) throw new Error("Truncated LevelDB log header");
      at = blockEnd; continue;
    }
    const crc = view.getUint32(at,true), n = view.getUint16(at + 4,true), type = bytes[at + 6];
    if (!crc && !n && !type) {
      if (bytes.subarray(at,blockEnd).some(Boolean)) throw new Error("Invalid LevelDB log padding");
      at = blockEnd; continue;
    }
    if (at + 7 + n > blockEnd) throw new Error("Truncated LevelDB log fragment. Export the world after leaving it.");
    const body = bytes.subarray(at + 7, at + 7 + n); at += 7 + n;
    if (maskedCrc(checksum(body,0x82f63b78,type)) !== crc) throw new Error("LevelDB log failed its integrity check");
    if (type === 1 && !pending.length) { yield body; continue; }
    if (type === 2 && !pending.length) { pending.push(body); size = n; continue; }
    if ((type === 3 || type === 4) && pending.length) {
      size += n;
      if (size > MAX_RECORD) throw new Error("LevelDB log record is too large");
      pending.push(body);
      if (type === 4) {
        const joined = new Uint8Array(size); let p = 0;
        for (const piece of pending) { joined.set(piece,p); p += piece.length; }
        pending = []; size = 0; yield joined;
      }
      continue;
    }
    throw new Error("Invalid LevelDB log fragment sequence");
  }
  if (pending.length) throw new Error("Incomplete LevelDB log. Export the world after leaving it.");
}
function manifest(bytes: Uint8Array) {
  const files = new Map<number,number>(); let log = 0, previous = 0;
  for (const record of logs(bytes)) {
    const reader = new Reader(record);
    while (!reader.done) switch (reader.varint()) {
      case 1: {
        const comparator = decoder.decode(reader.field());
        if (comparator !== "leveldb.BytewiseComparator") throw new Error("Unsupported LevelDB comparator: " + comparator);
        break;
      }
      case 2: log = reader.varint(); break;
      case 3: case 4: reader.varint(); break;
      case 5: reader.varint(); reader.field(); break;
      case 6: { reader.varint(); files.delete(reader.varint()); break; }
      case 7: {
        const level = reader.varint(), id = reader.varint(), size = reader.varint();
        if (level > 6 || !id || !size) throw new Error("Invalid LevelDB manifest file entry");
        reader.field(); reader.field();
        files.set(id,size); break;
      }
      case 9: previous = reader.varint(); break;
      default: throw new Error("Unsupported LevelDB manifest record; export this world from a supported Bedrock version.");
    }
  }
  return {files,log,previous};
}
function snappy(bytes: Uint8Array): Uint8Array {
  const r = new Reader(bytes), n = r.varint();
  if (n > MAX_BLOCK) throw new Error("Compressed LevelDB block is too large");
  const output = new Uint8Array(n); let write = 0;
  while (!r.done) {
    const tag = r.byte(), type = tag & 3;
    let len: number, distance = 0;
    if (type === 0) {
      len = tag >>> 2;
      if (len >= 60) {
        const count = len - 59; len = 0;
        for (let j = 0; j < count; j++) len += r.byte() * 2 ** (j * 8);
      }
      len++;
      if (len > n - write) throw new Error("Invalid Snappy literal length");
      output.set(r.slice(len),write); write += len; continue;
    }
    if (type === 1) { len = ((tag >>> 2) & 7) + 4; distance = ((tag & 224) << 3) | r.byte(); }
    else {
      len = (tag >>> 2) + 1;
      const count = type === 2 ? 2 : 4;
      for (let j = 0; j < count; j++) distance += r.byte() * 2 ** (j * 8);
    }
    if (!distance || distance > write || len > n - write) throw new Error("Invalid Snappy copy");
    while (len--) { output[write] = output[write - distance]; write++; }
  }
  if (write !== n) throw new Error("Truncated Snappy block");
  return output;
}
async function tableBlock(bytes: Uint8Array, locator: Reader, limit: number) {
  const offset = locator.varint(), size = locator.varint(), end = offset + size;
  if (size > MAX_BLOCK || end + 5 > limit) throw new Error("Invalid LevelDB table block");
  const type = bytes[end], crc = dataView(bytes).getUint32(end + 1,true);
  if (maskedCrc(checksum(bytes.subarray(offset,end + 1))) !== crc) throw new Error("LevelDB table block failed integrity check");
  const data = bytes.subarray(offset,end);
  if (type === 0) return data;
  if (type === 1) return snappy(data);
  if (type === 2 || type === 4) return decompress(data,type === 2 ? "deflate" : "deflate-raw",MAX_BLOCK);
  throw new Error("Unsupported LevelDB compression " + type);
}
function* entries(block: Uint8Array): Generator<[Uint8Array,Uint8Array]> {
  if (block.length < 8) throw new Error("Truncated LevelDB data block");
  const view = dataView(block), restarts = view.getUint32(block.length - 4,true);
  const end = block.length - (restarts + 1) * 4;
  if (!restarts || end < 0 || view.getUint32(end,true) !== 0) throw new Error("Invalid LevelDB restart table");
  const r = new Reader(block.subarray(0,end)); let previous = new Uint8Array();
  while (!r.done) {
    const shared = r.varint(), rest = r.varint(), length = r.varint();
    if (shared > previous.length || shared + rest > 16 * 1024) throw new Error("Invalid LevelDB key prefix");
    const key = new Uint8Array(shared + rest);
    key.set(previous.subarray(0,shared)); key.set(r.slice(rest),shared);
    const value = r.slice(length); previous = key; yield [key,value];
  }
}
type EntryHandler = (key: Uint8Array, seq: bigint, value: Uint8Array | undefined) => void;
async function table(bytes: Uint8Array, onEntry: EntryHandler) {
  const footer = bytes.length - 48;
  if (footer < 0 || ![0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb].every((b,i) => bytes[bytes.length - 8 + i] === b))
    throw new Error("Unsupported LevelDB table footer");
  const f = new Reader(bytes.subarray(footer,footer + 40)); f.varint(); f.varint();
  const index = await tableBlock(bytes,f,footer);
  for (const [,handle] of entries(index)) {
    const block = await tableBlock(bytes,new Reader(handle),footer);
    for (const [key,value] of entries(block)) {
      if (key.length < 8) throw new Error("Invalid LevelDB internal key");
      const ver = dataView(key).getBigUint64(key.length - 8,true), type = Number(ver & BigInt(255));
      if (type > 1) throw new Error("Unsupported LevelDB entry type");
      onEntry(key.subarray(0,key.length - 8), ver >> BigInt(8),type ? value : undefined);
    }
  }
}
function replay(bytes: Uint8Array, onEntry: EntryHandler) {
  for (const record of logs(bytes)) {
    const r = new Reader(record), seq = r.view.getBigUint64(r.take(8),true), count = r.view.getUint32(r.take(4),true);
    if (count > 1_000_000) throw new Error("LevelDB write batch exceeds safety limit");
    for (let i = 0; i < count; i++) {
      const type = r.byte();
      if (type > 1) throw new Error("Unsupported LevelDB write batch type");
      const key = r.field(); onEntry(key,seq + BigInt(i),type ? r.field() : undefined);
    }
    if (!r.done) throw new Error("Unexpected data after LevelDB write batch");
  }
}
export async function readTerrainDb(files: LocalWorldFiles, progress?: (message: string) => void) {
  const current = files.get("CURRENT");
  if (!current || current.size > 1024) throw new Error("Invalid LevelDB CURRENT file");
  const name = decoder.decode(await current.read()).trim();
  const mf = /^MANIFEST-\d+$/.test(name) ? files.get(name) : undefined;
  if (!mf) throw new Error("The world database is missing its active manifest");
  const meta = manifest(await mf.read());
  const tables = [...files].filter(([n]) => /^\d+\.(?:ldb|sst)$/.test(n));
  const journal = [...files].filter(([n]) => /^\d+\.log$/.test(n) &&
    (Number(n.split(".")[0]) === meta.previous || Number(n.split(".")[0]) >= meta.log));
  const latest = new Map<string,{version: bigint; hit?: SubchunkRecord}>();
  const latestEntities=new Map<string,{version:bigint;hit?:BlockEntityRecord}>();
  let retained = 0; let legacy = 0; let entityBytes=0;
  const collect: EntryHandler = (raw,version,value) => {
    const k = subchunkKey(raw);
    if (!k) {
      const entity=blockEntityKey(raw);
      if(entity){
        const id=[entity.dimension,entity.x,entity.z].join("/");
        const old=latestEntities.get(id);
        if(old&&old.version>=version)return;
        entityBytes+=(value?.length||0)-(old?.hit?.data.length||0);
        if(entityBytes>16*MiB||(!old&&latestEntities.size>=20_000))throw new Error("World block data exceeds the import limit");
        latestEntities.set(id,{version,hit:value?{...entity,data:Uint8Array.from(value)}:undefined});
      }else if (value && (raw.length === 9 || raw.length === 13) && raw.at(-1) === 0x30) legacy++;
      return;
    }
    const id = [k.dimension,k.x,k.z,k.y].join("/");
    const old = latest.get(id);
    if (old && old.version >= version) return;
    if (!old && latest.size >= 20_000) throw new Error("This world has over 20,000 terrain subchunks. Use a smaller world or area.");
    retained += (value?.length || 0) - (old?.hit?.data.length || 0);
    if (retained > 64 * MiB) throw new Error("This world has more than 64 MiB of terrain records.");
    latest.set(id,{version,hit:value ? {...k,data:Uint8Array.from(value)} : undefined});
  };
  let completed = 0; const total = meta.files.size + journal.length;
  for (const [id,size] of meta.files) {
    progress?.("Reading database file " + (++completed) + " / " + total);
    const matches = tables.filter(([n]) => Number(n.split(".")[0]) === id);
    if (matches.length !== 1 || matches[0][1].size !== size) throw new Error("Missing, duplicate or truncated active LevelDB table " + id);
    await table(await matches[0][1].read(),collect);
  }
  for (const [,file] of journal) {
    progress?.("Reading database file " + (++completed) + " / " + total);
    replay(await file.read(),collect);
  }
  const subchunks = [...latest.values()].flatMap(entry => entry.hit ? [entry.hit] : []);
  if (!subchunks.length) throw new Error(legacy ? "This world has legacy pre-palette terrain. Re-save it in a modern Bedrock version first." : "No saved Bedrock terrain subchunks found in this world.");
  return {subchunks,blockEntities:[...latestEntities.values()].flatMap(e=>e.hit?[e.hit]:[])};
}
export async function extractSubchunks(files:LocalWorldFiles,progress?:(message:string)=>void){
  return (await readTerrainDb(files,progress)).subchunks;
}
