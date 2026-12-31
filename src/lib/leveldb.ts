import { checksum, dataView, decompress, maskedCrc, MiB, Reader } from "./binary";
import type { LocalWorldFiles, WorldFile } from "./world-files";
const decoder = new TextDecoder();
const MAX_BLOCK = 16 * MiB;
const MAX_RECORD = 32 * MiB;
export interface SubchunkRecord {
  x: number; z: number; y: number; dimension: number; data: Uint8Array;
}
type Key = Omit<SubchunkRecord, "data">;
// Record metadata independently from subchunks. Metadata-only columns (or old
// full-column terrain) must not be mistaken for unreadable modern blocks.
export type ChunkEvidence={x:number;z:number;dimension:number;tags:number[];chunkVersion?:number;deletedSubchunks:number};
const EVIDENCE_TAGS=new Set([0x2b,0x2c,0x2d,0x2e,0x30,0x36,0x76]);
function evidenceKey(key:Uint8Array){
  const tag=key.at(-1);if((key.length!==9&&key.length!==13)||tag===undefined||!EVIDENCE_TAGS.has(tag))return;
  const v=dataView(key);return {x:v.getInt32(0,true),z:v.getInt32(4,true),dimension:key.length===13?v.getInt32(8,true):0,tag};
}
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
async function decodeTableBlock(bytes:Uint8Array,size:number) {
  if(bytes.length!==size+5)throw new Error("Truncated LevelDB table block");
  const type=bytes[size],crc=dataView(bytes).getUint32(size+1,true);
  if(maskedCrc(checksum(bytes.subarray(0,size+1)))!==crc)throw new Error("LevelDB table block failed integrity check");
  const data=bytes.subarray(0,size);
  if(type===0)return data;
  if(type===1)return snappy(data);
  if(type===2||type===4)return decompress(data,type===2?"deflate":"deflate-raw",MAX_BLOCK);
  throw new Error("Unsupported LevelDB compression "+type);
}
function handle(locator:Reader,limit:number){
  const offset=locator.varint(),size=locator.varint();
  if(size>MAX_BLOCK||offset+size+5>limit)throw new Error("Invalid LevelDB table block");
  return {offset,size};
}
async function tableBlock(bytes:Uint8Array,locator:Reader,limit:number){
  const {offset,size}=handle(locator,limit);
  return decodeTableBlock(bytes.subarray(offset,offset+size+5),size);
}
type BlockLocation={offset:number;size:number;crc:number};
type DeferredValue={file:WorldFile;block:BlockLocation;offset:number;length:number;cache:TerrainCache};
type TerrainData=Uint8Array|DeferredValue;
export type TerrainSubchunk=Omit<SubchunkRecord,"data">&{data:TerrainData};
export type TerrainEntity=Omit<BlockEntityRecord,"data">&{data:TerrainData};
class TerrainCache {
  private blocks=new Map<BlockLocation,Uint8Array>();
  private bytes=0;
  // Small compressed ZIP entries are often read alternately by nearby
  // columns/vertical slabs. Retaining only the last table repeatedly inflates
  // the same archive bytes. Keep an 8 MiB LRU, or one larger table, so mobile
  // memory never grows with the size of the world.
  private archives=new Map<WorldFile,Uint8Array>();
  private archiveBytes=0;
  private archiveReads=new Map<WorldFile,Promise<Uint8Array>>();
  private archive(file:WorldFile):Promise<Uint8Array>{
    const cached=this.archives.get(file);
    if(cached){this.archives.delete(file);this.archives.set(file,cached);return Promise.resolve(cached);}
    const pending=this.archiveReads.get(file);if(pending)return pending;
    const loading=file.read().then(bytes=>{
      // Do not restore a stale cache after the world has been closed.
      if(this.archiveReads.get(file)===loading){
        const budget=Math.max(8*MiB,bytes.length);
        while(this.archiveBytes+bytes.length>budget&&this.archives.size){
          const oldest=this.archives.keys().next().value!;
          this.archiveBytes-=this.archives.get(oldest)!.length;this.archives.delete(oldest);
        }
        this.archives.set(file,bytes);this.archiveBytes+=bytes.length;
      }
      return bytes;
    }).finally(()=>{if(this.archiveReads.get(file)===loading)this.archiveReads.delete(file);});
    this.archiveReads.set(file,loading);return loading;
  }
  async read(value:DeferredValue):Promise<Uint8Array>{
    let data=this.blocks.get(value.block);
    if(data){this.blocks.delete(value.block);this.blocks.set(value.block,data);}
    else{
      const {offset,size}=value.block;
      let encoded:Uint8Array;
      if(value.file.readRange)encoded=await value.file.readRange(offset,size+5);
      else{
        const archive=await this.archive(value.file);encoded=archive.subarray(offset,offset+size+5);
      }
      // Copy the decoded buffer so uncompressed blocks don't retain an entire table.
      if(encoded.length!==size+5||dataView(encoded).getUint32(size+1,true)!==value.block.crc)throw new Error("The world file changed after indexing. Reopen the world.");
      data=Uint8Array.from(await decodeTableBlock(encoded,size));
      while(this.bytes+data.length>32*MiB&&this.blocks.size){
        const key=this.blocks.keys().next().value!;
        this.bytes-=this.blocks.get(key)!.length;this.blocks.delete(key);
      }
      const prior=this.blocks.get(value.block);if(prior)this.bytes-=prior.length;this.blocks.set(value.block,data);this.bytes+=data.length;
    }
    if(value.offset<0||value.offset+value.length>data.length)throw new Error("Invalid indexed terrain record");
    return data.subarray(value.offset,value.offset+value.length);
  }
  clear(){this.blocks.clear();this.bytes=0;this.archives.clear();this.archiveBytes=0;this.archiveReads.clear();}
}
export async function loadTerrain<T extends TerrainSubchunk|TerrainEntity>(record:T):Promise<Omit<T,"data">&{data:Uint8Array}>{
  const data=record.data instanceof Uint8Array?record.data:await record.data.cache.read(record.data);
  return {...record,data};
}
export function terrainIsDeferred(data:TerrainData):boolean{return !(data instanceof Uint8Array);}
export function clearTerrainCache(records:Iterable<TerrainSubchunk|TerrainEntity>){
  const caches=new Set<TerrainCache>();
  for(const r of records)if(!(r.data instanceof Uint8Array))caches.add(r.data.cache);
  for(const c of caches)c.clear();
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
type EntryHandler = (key: Uint8Array, seq: bigint, value: Uint8Array | undefined, location?:{file:WorldFile;block:BlockLocation;offset:number}) => void;
async function table(bytes: Uint8Array, onEntry: EntryHandler, source?:WorldFile,signal?:AbortSignal) {
  const footer = bytes.length - 48;
  if (footer < 0 || ![0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb].every((b,i) => bytes[bytes.length - 8 + i] === b))
    throw new Error("Unsupported LevelDB table footer");
  const f = new Reader(bytes.subarray(footer,footer + 40)); f.varint(); f.varint();
  const index = await tableBlock(bytes,f,footer);
  // Browser decompression streams have a per-block scheduling cost. Decode a
  // small batch in parallel, but publish in index order so sequence/tombstone
  // reconciliation remains identical. Keep the worst-case decoded batch
  // bounded to four 16 MiB blocks; bigger compressed inputs are handled alone.
  const batch:BlockLocation[]=[];
  let lastYield=performance.now();
  async function flush(){
    if(!batch.length)return;
    signal?.throwIfAborted();
    const locations=batch.splice(0);
    const blocks=await Promise.all(locations.map(({offset,size})=>decodeTableBlock(bytes.subarray(offset,offset+size+5),size)));
    signal?.throwIfAborted();
    for(let i=0;i<blocks.length;i++){
      const block=blocks[i],blockLocation=locations[i];
      for(const [key,value] of entries(block)){
        if(key.length<8)throw new Error("Invalid LevelDB internal key");
        const ver=dataView(key).getBigUint64(key.length-8,true),type=Number(ver&BigInt(255));
        if(type>1)throw new Error("Unsupported LevelDB entry type");
        onEntry(key.subarray(0,key.length-8),ver>>BigInt(8),type?value:undefined,source&&type?{file:source,block:blockLocation,offset:value.byteOffset-block.byteOffset}:undefined);
      }
    }
    // Yield according to elapsed work rather than after every small file or
    // fixed block count. Avoid throttled timer overhead on mobile.
    if(signal&&performance.now()-lastYield>=32){await new Promise(resolve=>setTimeout(resolve,0));signal.throwIfAborted();lastYield=performance.now();}
  }
  for(const [,raw] of entries(index)){
    signal?.throwIfAborted();
    const {offset,size}=handle(new Reader(raw),footer);
    if(size>128*1024)await flush();
    batch.push({offset,size,crc:dataView(bytes).getUint32(offset+size+1,true)});
    if(batch.length>=4||size>128*1024)await flush();
  }
  await flush();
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
type TerrainResult={subchunks:TerrainSubchunk[];blockEntities:TerrainEntity[];evidence:ChunkEvidence[]};
type MemoryResult={subchunks:SubchunkRecord[];blockEntities:BlockEntityRecord[];evidence:ChunkEvidence[]};
export function readTerrainDb(files:LocalWorldFiles,progress?: (message:string)=>void,lazy?:false):Promise<MemoryResult>;
export function readTerrainDb(files:LocalWorldFiles,progress:((message:string)=>void)|undefined,lazy:true,signal?:AbortSignal):Promise<TerrainResult>;
export function readTerrainDb(files:LocalWorldFiles,progress:((message:string)=>void)|undefined,lazy:boolean,signal?:AbortSignal):Promise<TerrainResult>;
export async function readTerrainDb(files:LocalWorldFiles,progress?: (message:string)=>void,lazy=false,signal?:AbortSignal):Promise<TerrainResult> {
  signal?.throwIfAborted();
  const current = files.get("CURRENT");
  if (!current || current.size > 1024) throw new Error("Invalid LevelDB CURRENT file");
  const name = decoder.decode(await current.read()).trim();
  const mf = /^MANIFEST-\d+$/.test(name) ? files.get(name) : undefined;
  if (!mf) throw new Error("The world database is missing its active manifest");
  const meta = manifest(await mf.read());
  const tables = new Map<number,WorldFile[]>();
  for(const [n,file] of files)if(/^\d+\.(?:ldb|sst)$/.test(n)){const id=Number(n.split(".")[0]);const list=tables.get(id)??[];list.push(file);tables.set(id,list);}
  const journal = [...files].filter(([n]) => /^\d+\.log$/.test(n) &&
    (Number(n.split(".")[0]) === meta.previous || Number(n.split(".")[0]) >= meta.log));
  const latest = new Map<string,{version: bigint; hit?: TerrainSubchunk}>();
  const latestEntities=new Map<string,{version:bigint;hit?:TerrainEntity}>();
  let retained=0,entityBytes=0;
  const chunkEvidence=new Map<string,{x:number;z:number;dimension:number;entries:Map<number,{version:bigint;present:boolean;chunkVersion?:number}>}>();
  const deletedByColumn=new Map<string,number>();
  const cache=new TerrainCache();
  const copyOrIndex=(value:Uint8Array,location:Parameters<EntryHandler>[3]):TerrainData=>lazy&&location?{...location,length:value.length,cache}:Uint8Array.from(value);
  const memoryLength=(data:TerrainData|undefined)=>data instanceof Uint8Array?data.length:0;
  const collect: EntryHandler = (raw,version,value,location) => {
    const k = subchunkKey(raw);
    if (!k) {
      const entity=blockEntityKey(raw);
      if(entity){
        const id=[entity.dimension,entity.x,entity.z].join("/");
        const old=latestEntities.get(id);
        if(old&&old.version>=version)return;
        entityBytes+=(value&&(!lazy||!location)?value.length:0)-memoryLength(old?.hit?.data);
        if(entityBytes>32*MiB||(!old&&latestEntities.size>=(lazy?200_000:20_000)))throw new Error("World block data exceeds the import limit");
        latestEntities.set(id,{version,hit:value?{...entity,data:copyOrIndex(value,location)}:undefined});
      }else{
        const k=evidenceKey(raw);if(!k)return;
        const id=[k.dimension,k.x,k.z].join("/");let group=chunkEvidence.get(id);
        if(!group){if(chunkEvidence.size>=300_000)throw new Error("This world exceeds the supported chunk metadata limit.");group={x:k.x,z:k.z,dimension:k.dimension,entries:new Map()};chunkEvidence.set(id,group);}
        const old=group.entries.get(k.tag);if(old&&old.version>=version)return;
        group.entries.set(k.tag,{version,present:value!==undefined,chunkVersion:(k.tag===0x2c||k.tag===0x76)&&value?.length===1?value[0]:undefined});
      }
      return;
    }
    const id = [k.dimension,k.x,k.z,k.y].join("/");
    const old = latest.get(id);
    if (old && old.version >= version) return;
    if (!old && latest.size >= (lazy?2_000_000:20_000)) throw new Error("This world exceeds the supported terrain index size.");
    retained += (value&&(!lazy||!location)?value.length:0)-memoryLength(old?.hit?.data);
    if (retained > 64 * MiB) throw new Error("The active terrain journal exceeds the 64 MiB in-memory limit. Close the world in Minecraft and export a fresh copy.");
    latest.set(id,{version,hit:value ? {...k,data:copyOrIndex(value,location)} : undefined});
  };
  let completed=0,lastProgress=0,lastYield=performance.now();const total=meta.files.size+journal.length;
  const activeTables=[...meta.files].map(([id,size])=>{
    const matches=tables.get(id)??[];
    if(matches.length!==1||matches[0].size!==size)throw new Error("Missing, duplicate or truncated active LevelDB table "+id);
    return matches[0];
  });
  function report(){
    completed++;
    const now=performance.now();
    if(completed===1||completed===total||now-lastProgress>=100){progress?.("Reading database file "+completed+" / "+total);lastProgress=now;}
  }
  // Read at most one small upcoming file while indexing the current one.
  // Store rejections as values until awaited so cancellation cannot cause an
  // unhandled rejection. Large tables are never simultaneously buffered.
  type ReadResult={bytes:Uint8Array}|{error:unknown};
  const read=(file:WorldFile):Promise<ReadResult>=>file.read().then(bytes=>({bytes}),error=>({error}));
  let next:Promise<ReadResult>|undefined;
  for(let i=0;i<activeTables.length;i++){
    signal?.throwIfAborted();report();
    const file=activeTables[i],result=await(next??read(file));next=undefined;
    if("error" in result)throw result.error;
    signal?.throwIfAborted();
    const upcoming=activeTables[i+1];
    if(file.size<=8*MiB&&upcoming&&upcoming.size<=8*MiB)next=read(upcoming);
    await table(result.bytes,collect,lazy?file:undefined,signal);
    if(signal&&performance.now()-lastYield>=32){await new Promise(resolve=>setTimeout(resolve,0));signal.throwIfAborted();lastYield=performance.now();}
  }
  for(const [,file] of journal){
    signal?.throwIfAborted();report();replay(await file.read(),collect);
  }
  signal?.throwIfAborted();
  const subchunks:TerrainSubchunk[]=[];
  for(const [key,entry] of latest){if(entry.hit)subchunks.push(entry.hit);else{const col=key.slice(0,key.lastIndexOf("/"));deletedByColumn.set(col,(deletedByColumn.get(col)??0)+1);}}
  latest.clear(); // Drop the temporary version/key index before building column metadata.
  const evidence:ChunkEvidence[]=[];
  for(const [id,group] of chunkEvidence){const tags=[...group.entries].filter(([,entry])=>entry.present).map(([tag])=>tag).sort((a,b)=>a-b);const deletedSubchunks=deletedByColumn.get(id)??0;deletedByColumn.delete(id);if(!tags.length&&!deletedSubchunks)continue;
    evidence.push({x:group.x,z:group.z,dimension:group.dimension,tags,chunkVersion:group.entries.get(0x2c)?.chunkVersion??group.entries.get(0x76)?.chunkVersion,deletedSubchunks});}
  for(const [id,deletedSubchunks] of deletedByColumn){const [dimension,x,z]=id.split("/").map(Number);evidence.push({x,z,dimension,tags:[],deletedSubchunks});}
  chunkEvidence.clear();deletedByColumn.clear();
  if (!subchunks.length) throw new Error(evidence.some(e=>e.tags.includes(0x30)) ? "This world has legacy pre-palette terrain. Re-save it in a modern Bedrock version first." : "No saved Bedrock terrain subchunks found in this world.");
  return {subchunks,evidence,blockEntities:[...latestEntities.values()].flatMap(e=>e.hit?[e.hit]:[])};
}
export async function extractSubchunks(files:LocalWorldFiles,progress?:(message:string)=>void){
  return (await readTerrainDb(files,progress)).subchunks;
}
