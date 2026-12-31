import { strict as assert } from "node:assert";
import { test } from "node:test";
import { deflateRawSync, deflateSync } from "node:zlib";
import { checksum, maskedCrc, decompress } from "./binary";
import { parseMcstructure, writeMcstructure } from "./bedrock";
import { convertTemplate, openTemplate } from "./converter";
import { extractSubchunks, readTerrainDb, loadTerrain, terrainIsDeferred } from "./leveldb";
import { NbtReader, NbtWriter, tag } from "./nbt";
import { archiveFiles, folderFiles, pathFiles, type LocalWorldFiles } from "./world-files";
import { readWorld, selectStructure, selectWorldStructure, unpackSubchunk } from "./world";
import type { Structure } from "./structure";

const bytes=(...xs:number[])=>Buffer.from(xs);
const cat=(...parts:Uint8Array[])=>Buffer.concat(parts);
function le32(v:number) { const b=Buffer.alloc(4); b.writeUInt32LE(v>>>0); return b; }
function le64(v:number) { const b=Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; }
function vari(v:number){ const out=[];while(v>=128){out.push((v&127)|128);v=Math.floor(v/128);}return bytes(...out,v); }
const field=(b:Uint8Array)=>cat(vari(b.length),b);
const string=(a:string)=>field(Buffer.from(a));
function logRecord(payload:Uint8Array){
  const header=Buffer.alloc(7);
  header.writeUInt32LE(maskedCrc(checksum(payload,0x82f63b78,1)));
  header.writeUInt16LE(payload.length,4);header[6]=1;
  return cat(header,payload);
}
function block(entries:[Uint8Array,Uint8Array][]){
  return cat(...entries.map(([k,v])=>cat(bytes(0),vari(k.length),vari(v.length),k,v)),le32(0),le32(1));
}
function compressedBlock(data:Buffer,compression:number){
  const payload=cat(compression===4?deflateRawSync(data):compression===2?deflateSync(data):data,bytes(compression));
  return cat(payload,le32(maskedCrc(checksum(payload))));
}
function table(contents:[Uint8Array,Uint8Array][],compression:number) {
  const data=compressedBlock(block(contents),compression);
  const indexOffset=data.length;
  const index=compressedBlock(block([[Buffer.from("i"),cat(vari(0),vari(data.length-5))]]),0);
  const footer=Buffer.alloc(48);
  cat(vari(0),vari(0),vari(indexOffset),vari(index.length-5)).copy(footer);
  bytes(0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb).copy(footer,40);
  return cat(data,index,footer);
}
function multiTable(groups:{entries:[Uint8Array,Uint8Array][];compression:number}[]){
  const blocks:Buffer[]=[],index:[Uint8Array,Uint8Array][]=[];
  let offset=0;
  for(const [i,g] of groups.entries()){
    const data=compressedBlock(block(g.entries),g.compression);
    blocks.push(data);index.push([le32(i),cat(vari(offset),vari(data.length-5))]);offset+=data.length;
  }
  const indexBlock=compressedBlock(block(index),0),footer=Buffer.alloc(48);
  cat(vari(0),vari(0),vari(offset),vari(indexBlock.length-5)).copy(footer);
  bytes(0x57,0xfb,0x80,0x8b,0x24,0x75,0x47,0xdb).copy(footer,40);
  return cat(...blocks,indexBlock,footer);
}
function subchunk(name:string,y:number){
  return cat(bytes(9,1,y,0),new NbtWriter().root({name:tag(8,name),states:tag(10,{}),version:tag(3,18168865)}));
}
function key(x:number,z:number,y:number){return cat(le32(x),le32(z),bytes(0x2f,y));}
function fixture():Map<string,Buffer>{
  const terrain=key(-2,3,-1),removed=key(2,3,2);
  const a=table([[cat(terrain,le64(257)),subchunk("minecraft:dirt",-1)],[cat(removed,le64(769)),subchunk("minecraft:stone",2)]],4);
  const obsolete=table([[cat(terrain,le64(1025)),subchunk("minecraft:bedrock",-1)]],2);
  const added=(id:number,size:number)=>cat(bytes(7,0),vari(id),vari(size),field(bytes(1)),field(bytes(2)));
  const wal=logRecord(cat(le64(10),le32(2),bytes(1),field(terrain),field(subchunk("minecraft:stone",-1)),bytes(0),field(removed)));
  const manifest=logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,5),added(4,a.length),added(3,obsolete.length),bytes(6,0,3)));
  return new Map([["CURRENT",Buffer.from("MANIFEST-000002\n")],["MANIFEST-000002",manifest],["000004.ldb",a],["000003.ldb",obsolete],["000005.log",wal]]);
}
function asWorld(src:Map<string,Buffer>):LocalWorldFiles{
  return new Map([...src].map(([n,b])=>[n,{size:b.length,read:async()=>b}]));
}
function zip(entries:Map<string,Buffer>,method:0|8=8):File{
  const locals:Buffer[]=[], central:Buffer[]=[];
  let offset=0;
  for(const [name,data] of entries){
    const path=Buffer.from("Example Bedrock/db/"+name), packed=method===8?deflateRawSync(data):data, crc=checksum(data,0xedb88320);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(method,8);
    local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(path.length,26);
    const dir=Buffer.alloc(46);dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(method,10);
    dir.writeUInt32LE(crc,16);dir.writeUInt32LE(packed.length,20);dir.writeUInt32LE(data.length,24);dir.writeUInt16LE(path.length,28);dir.writeUInt32LE(offset,42);
    locals.push(local,path,packed);central.push(dir,path);offset+=local.length+path.length+packed.length;
  }
  const directory=cat(...central), end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.size,8);end.writeUInt16LE(entries.size,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return new File([Uint8Array.from(cat(...locals,directory,end))],"example.mcworld");
}

function alternatingArchiveTables(){
  const source=new Map<string,Buffer>(),adds:Buffer[]=[];
  for(let i=0;i<2;i++){
    const tableId=3+i,tableName=String(tableId).padStart(6,"0")+".ldb";
    const groups=Array.from({length:3},(_,x)=>({
      compression:4,
      entries:[[cat(key(x,i,0),le64(257)),subchunk(i?"minecraft:gold_block":"minecraft:stone",0)]] as [Uint8Array,Uint8Array][]
    }));
    const data=multiTable(groups);source.set(tableName,data);
    adds.push(cat(bytes(7,0),vari(tableId),vari(data.length),field(bytes(1)),field(bytes(2))));
  }
  source.set("CURRENT",Buffer.from("MANIFEST-000002\n"));
  source.set("MANIFEST-000002",logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,99),...adds)));
  return source;
}
test("alternating archive table reads reuse a bounded cache rather than repeatedly inflating the same ZIP entries",async()=>{
  const files=await archiveFiles(zip(alternatingArchiveTables())),counts=new Map<string,number>();
  for(const [name,file] of files){if(!name.endsWith(".ldb"))continue;const original=file.read;file.read=async()=>{counts.set(name,(counts.get(name)??0)+1);return original()};}
  const result=await readTerrainDb(files,undefined,true);
  for(let x=0;x<3;x++)for(let z=0;z<2;z++){
    const actual=await loadTerrain(result.subchunks.find(r=>r.x===x&&r.z===z)!);
    assert.equal(unpackSubchunk(actual)[0].palette[0].name,z?"minecraft:gold_block":"minecraft:stone");
  }
  assert.deepEqual([...counts.values()],[2,2]);
});
test("stored ZIP tables use validated bounded range reads after full integrity-checked indexing",async()=>{
  const source=alternatingArchiveTables(),files=await archiveFiles(zip(source,0)),counts=new Map<string,number>();
  let ranges=0;
  for(const [name,file] of files){if(!name.endsWith(".ldb"))continue;
    const original=file.read;file.read=async()=>{counts.set(name,(counts.get(name)??0)+1);return original()};
    assert(file.readRange);
    const first=await file.readRange(0,12);
    assert.deepEqual(first,Uint8Array.from(source.get(name)!.subarray(0,12)));
    await assert.rejects(()=>file.readRange!(-1,1),/range/);
    await assert.rejects(()=>file.readRange!(file.size,1),/range/);
    const range=file.readRange;file.readRange=async(offset,length)=>{ranges++;return range(offset,length)};
  }
  const result=await readTerrainDb(files,undefined,true);
  for(let x=0;x<3;x++)for(let z=0;z<2;z++){
    const actual=await loadTerrain(result.subchunks.find(r=>r.x===x&&r.z===z)!);
    assert.equal(unpackSubchunk(actual)[0].palette[0].name,z?"minecraft:gold_block":"minecraft:stone");
  }
  assert.deepEqual([...counts.values()],[1,1]);
  assert.equal(ranges,6);
});

test("LevelDB honors active table manifest, latest WAL write and tombstone",async()=>{
  const entries=await extractSubchunks(asWorld(fixture()));
  assert.equal(entries.length,1);
  assert.deepEqual([entries[0].x,entries[0].y,entries[0].z],[-2,-1,3]);
  assert.equal(unpackSubchunk(entries[0])[0].palette[0].name,"minecraft:stone");
});
test("batched compressed table indexing preserves the newest values and tombstones across batches",async()=>{
  const k=key(4,6,0),removed=key(7,6,0);
  const groups=Array.from({length:9},(_,i)=>({compression:[0,2,4][i%3],entries:[
    [cat(k,le64((i+1)*256+1)),subchunk(i===8?"minecraft:gold_block":"minecraft:stone",0)],
    [cat(key(i+20,0,0),le64(257)),subchunk("minecraft:stone",0)],
  ] as [Uint8Array,Uint8Array][]}));
  groups[0].entries.push([cat(removed,le64(257)),subchunk("minecraft:dirt",0)]);
  groups[7].entries.push([cat(removed,le64(4096)),bytes()]);
  const t=multiTable(groups);
  const manifest=logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,5),bytes(7,0),vari(4),vari(t.length),field(bytes(1)),field(bytes(2))));
  const db=new Map([["CURRENT",Buffer.from("MANIFEST-000002\n")],["MANIFEST-000002",manifest],["000004.ldb",t]]);
  const result=await readTerrainDb(asWorld(db),undefined,true);
  assert.equal(result.subchunks.length,10);
  const actual=await loadTerrain(result.subchunks.find(r=>r.x===4)!);
  assert.equal(unpackSubchunk(actual)[0].palette[0].name,"minecraft:gold_block");
  assert(!result.subchunks.some(r=>r.x===7));
  assert.equal(result.evidence.find(e=>e.x===7)?.deletedSubchunks,1);
  const world=await readWorld(asWorld(db),undefined,true,undefined,true);
  const columns=world.dimensions[0].columns;
  assert.equal(columns.length,10);
  assert(columns.every(c=>c.heights===columns[0].heights&&c.colors===columns[0].colors&&c.surfaceState==="pending"));
  const controller=new AbortController();controller.abort();
  await assert.rejects(()=>readTerrainDb(asWorld(db),undefined,true,controller.signal),{name:"AbortError"});
});
test("slicing-by-four CRC agrees with standard CRC32 and CRC32C for offsets and prefixes",()=>{
  const reference=(data:Uint8Array,poly:number,prefix?:number)=>{
    let c=-1;
    for(const v of prefix===undefined?data:cat(bytes(prefix),data)){
      c^=v;for(let j=0;j<8;j++)c=c&1?(c>>>1)^poly:c>>>1;
    }
    return (~c)>>>0;
  };
  assert.equal(checksum(Buffer.from("123456789"),0x82f63b78),0xe3069283);
  assert.equal(checksum(Buffer.from("123456789"),0xedb88320),0xcbf43926);
  const data=Uint8Array.from({length:289},(_,i)=>(i*37+i*i)%256);
  for(const polynomial of [0xedb88320,0x82f63b78])for(const prefix of [undefined,1,4,255])for(let end=0;end<256;end+=7){
    const sample=data.subarray(3,3+end);
    assert.equal(checksum(sample,polynomial,prefix),reference(sample,polynomial,prefix));
  }
});
test("native stream decompression rejects corruption and expansion beyond the byte limit",async()=>{
  const original=Buffer.alloc(1<<18,42),raw=deflateRawSync(original),zlib=deflateSync(original);
  assert.deepEqual(await decompress(raw,"deflate-raw",original.length),Uint8Array.from(original));
  await assert.rejects(()=>decompress(raw,"deflate-raw",original.length-1),/safety limit/);
  const corrupt=Buffer.from(zlib);corrupt[corrupt.length-1]^=1;
  await assert.rejects(()=>decompress(corrupt,"deflate",original.length));
});
test("archive → world map → inclusive 3D extraction → Bedrock reopen",async()=>{
  const files=await archiveFiles(zip(fixture())), world=await readWorld(files);
  const dim=world.dimensions[0];
  assert.equal(dim.id,0);
  assert.deepEqual(dim.bounds,{minX:-32,maxX:-17,minZ:48,maxZ:63,minY:-16,maxY:-1});
  assert.equal(dim.columns[0].heights[0],-1);
  const structure=selectStructure(dim,{minX:-31,maxX:-30,minZ:49,maxZ:49,minY:-4,maxY:-2});
  assert.deepEqual(structure.origin,[-31,-4,49]);
  const output=writeMcstructure(structure), decoded=await parseMcstructure(output.buffer);
  assert.deepEqual(decoded.size,[2,3,1]);
  assert.equal(decoded.blocks.length,6);
  assert.deepEqual(decoded.blocks.map(b=>[b.x,b.y,b.z,b.name]),[
    [0,0,0,"minecraft:stone"],[0,1,0,"minecraft:stone"],[0,2,0,"minecraft:stone"],
    [1,0,0,"minecraft:stone"],[1,1,0,"minecraft:stone"],[1,2,0,"minecraft:stone"]]);
  assert.throws(()=>selectStructure(dim,{...dim.bounds,minY:-20}),/inside the mapped world/);
});
test("folder picker accepts nested world folder, but not mixed worlds",async()=>{
  const f=[...fixture()].map(([name,data])=>{
    const file=new File([Uint8Array.from(data)],name);
    Object.defineProperty(file,"webkitRelativePath",{value:"Bedrock/db/"+name});return file;
  });
  const world=await readWorld(folderFiles(f));
  assert.equal(world.dimensions[0].columns.length,1);
  assert.throws(()=>folderFiles([...f,...f]),/Multiple databases/);
});
test("corrupted table and truncated archive are rejected",async()=>{
  const source=fixture(), table=source.get("000004.ldb")!;
  table[0]^=255;
  await assert.rejects(()=>readWorld(asWorld(source)),/integrity check/);
  await assert.rejects(()=>archiveFiles(new Blob([bytes(11,22)])),/22 bytes/);
});
const basic:Structure={format:"mcstructure",size:[2,1,2],warnings:[],blocks:[{x:1,y:0,z:0,layer:0,name:"minecraft:stone",states:{}}]};
test("Bedrock → portable JSON → Bedrock preserves the normalized NBT bytes",async()=>{
  const raw=writeMcstructure(basic), imported=await parseMcstructure(raw.buffer), result=await convertTemplate(imported,"portable");
  const reopened=await openTemplate(new File([result.data],"roundtrip.json"));
  assert.deepEqual(reopened.originalBedrock,raw);
});
test("Bedrock → gzip Java .nbt → Bedrock coordinates round-trip; unsafe mappings reject",async()=>{
  const result=await convertTemplate(basic,"java");
  const reopened=await openTemplate(new File([result.data],"roundtrip.nbt"));
  assert.deepEqual(reopened.size,basic.size);
  assert.deepEqual(reopened.blocks,basic.blocks);
  await assert.rejects(()=>convertTemplate({...basic,blocks:[{...basic.blocks[0],name:"minecraft:oak_stairs",states:{weirdo_direction:2}}]},"java"),/Unsupported block/);
  await assert.rejects(()=>convertTemplate({...basic,blocks:[{...basic.blocks[0],layer:1,name:"minecraft:water"}]},"java"),/secondary block layer/);
});
test("correct XYZ conversion when disk subchunk packed storage uses XZY",()=>{
  const slot=2*256+3*16+5;
  const words=new Uint32Array(128);words[slot>>>5]=1<<(slot&31);
  const pal=(name:string)=>new NbtWriter().root({name:tag(8,name),states:tag(10,{})});
  const data=cat(bytes(9,1,0,2),...Array.from(words,le32),le32(2),pal("minecraft:air"),pal("minecraft:stone"));
  const [storage]=unpackSubchunk({x:0,y:0,z:0,dimension:0,data});
  assert.equal(storage.indices[slot],1);
  assert.equal(storage.indices[2*256+5*16+3],0);
});
test("keeps typed Bedrock block-entity/position NBT in native and portable downloads",async()=>{
  const buf=writeMcstructure(basic);
  const root=new NbtReader(buf).root().value;
  const s=(root.structure.value as Record<string,ReturnType<typeof tag>>);
  const p=(s.palette.value as Record<string,ReturnType<typeof tag>>);
  const d=(p.default.value as Record<string,ReturnType<typeof tag>>);
  d.block_position_data=tag(10,{"2":tag(10,{block_entity_data:tag(10,{id:tag(8,"Chest"),x:tag(3,1),y:tag(3,0),z:tag(3,0)})})});
  const bytes=new NbtWriter().root(root);
  const parsed=await parseMcstructure(bytes.buffer);
  assert.deepEqual(writeMcstructure(parsed),bytes);
  await assert.rejects(()=>convertTemplate(parsed,"java"),/would drop entity data/);
  const result=await convertTemplate(parsed,"portable");
  assert.deepEqual((await openTemplate(new File([result.data],"entity.json"))).originalBedrock,bytes);
});

test("modern Bedrock v2 zlib structure stays readable and retains original NBT",async()=>{
  const base=writeMcstructure(basic);
  const root=new NbtReader(base).root().value;
  const inner=new NbtWriter().root(root.structure.value as Record<string,ReturnType<typeof tag>>,"structure");
  root.format_version=tag(3,2);
  root.compression=tag(1,1);
  root.structure=tag(7,deflateSync(inner));
  const compressed=new NbtWriter().root(root);
  const parsed=await parseMcstructure(compressed.buffer);
  assert.deepEqual(parsed.size,basic.size);
  assert.equal(parsed.blocks[0].name,"minecraft:stone");
  assert.deepEqual(writeMcstructure(parsed),compressed);
  assert.equal((await convertTemplate(parsed,"java")).extension,"nbt");
});
test("world extraction saves a selected block entity but not those outside the rectangle",async()=>{
  const src=fixture();
  const entity=(x:number)=>new NbtWriter().root({x:tag(3,x),y:tag(3,-4),z:tag(3,49),id:tag(8,"Chest"),
    Items:tag(9,{elementType:10,items:[{Name:tag(8,"minecraft:diamond"),Count:tag(1,3),Slot:tag(1,0)}]})});
  const writes=logRecord(cat(le64(100),le32(2),
    bytes(1),field(key(-2,3,-1)),field(subchunk("minecraft:chest",-1)),
    bytes(1),field(cat(le32(-2),le32(3),bytes(0x31))),field(cat(entity(-31),entity(-30)))));
  src.set("000005.log",cat(src.get("000005.log")!,writes));
  const world=await readWorld(asWorld(src));
  const selection=selectStructure(world.dimensions[0],{minX:-31,maxX:-31,minZ:49,maxZ:49,minY:-4,maxY:-4});
  assert.deepEqual(Object.keys(selection.positionData??{}),["0"]);
  const raw=writeMcstructure(selection);
  const reopened=await parseMcstructure(raw.buffer);
  assert.equal(reopened.blocks[0].name,"minecraft:chest");
  assert.deepEqual(writeMcstructure(reopened),raw);
  await assert.rejects(()=>convertTemplate(selection,"java"),/would drop entity data/);
});

test("indexed import preserves latest WAL writes and tombstones, and matches eager selection",async()=>{
  const source=fixture(), indexed=await readWorld(asWorld(source),undefined,true), eager=await readWorld(asWorld(source));
  assert.deepEqual(indexed.dimensions[0].bounds,eager.dimensions[0].bounds);
  const region={minX:-31,maxX:-30,minZ:49,maxZ:49,minY:-4,maxY:-2};
  assert.deepEqual(writeMcstructure(await selectWorldStructure(indexed.dimensions[0],region)),writeMcstructure(selectStructure(eager.dimensions[0],region)));
  const zipIndex=await readWorld(await archiveFiles(zip(source)),undefined,true);
  assert.deepEqual(writeMcstructure(await selectWorldStructure(zipIndex.dimensions[0],region)),writeMcstructure(selectStructure(eager.dimensions[0],region)));
});

test("large local folder >160 MiB and >20,000 active subchunks imports and lazily extracts lower levels",async()=>{
  const source=new Map<string,Buffer>(), added:Buffer[]=[];
  const rock=subchunk("minecraft:stone",0);
  // 1001 columns × 21 vertical slabs, split across independent active tables.
  let id=3;
  for(let start=0;start<1001;start+=100){
    const records:[Uint8Array,Uint8Array][]=[];
    for(let c=start;c<Math.min(start+100,1001);c++)for(let y=0;y<21;y++){
      const payload=Buffer.from(rock);payload[2]=y;
      records.push([cat(key(c%100,Math.floor(c/100),y),le64(257)),payload]);
    }
    const data=table(records,4);
    source.set(String(id).padStart(6,"0")+".ldb",data);
    added.push(cat(bytes(7,0),vari(id),vari(data.length),field(bytes(1)),field(bytes(2))));
    id++;
  }
  source.set("CURRENT",Buffer.from("MANIFEST-000002\n"));
  source.set("MANIFEST-000002",logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,99),...added)));
  const files=[...source].map(([name,data])=>({path:"Huge world/db/"+name,file:new File([Uint8Array.from(data)],name)}));
  const filler=new Blob([new Uint8Array(60*1024*1024)]);
  for(let n=100;n<103;n++)files.push({path:"Huge world/db/"+String(n).padStart(6,"0")+".ldb",file:new File([filler],String(n).padStart(6,"0")+".ldb")});
  const local=pathFiles(files);
  assert([...local.values()].reduce((sum,f)=>sum+f.size,0)>160*1024*1024);
  let fullReads=0,rangeReads=0;
  for(const [name,f] of local){const original=f.read;f.read=async()=>{if(/^00010[012]\.ldb$/.test(name))throw new Error("Obsolete table must not be loaded");fullReads++;return original()};if(f.readRange){const range=f.readRange;f.readRange=async(offset,length)=>{rangeReads++;return range(offset,length)};}}
  const world=await readWorld(local,undefined,true),dim=world.dimensions[0];
  assert.equal(dim.columns.length,1001);
  assert.equal(dim.columns.reduce((n,c)=>n+c.records.length,0),21021);
  assert.equal(dim.columns[0].topMax,335);
  assert(terrainIsDeferred(dim.columns[0].records[0].data));
  const before=rangeReads,wholeBefore=fullReads;
  const picked=await selectWorldStructure(dim,{minX:0,maxX:1,minZ:0,maxZ:1,minY:0,maxY:1});
  assert.deepEqual(picked.size,[2,2,2]);assert.equal(picked.blocks.length,8);
  assert(picked.blocks.every(b=>b.name==="minecraft:stone"));
  assert(rangeReads>before);assert.equal(fullReads,wholeBefore);
  assert.equal((await parseMcstructure(writeMcstructure(picked).buffer)).blocks.length,8);
});

test("active tables totaling over 160 MiB are scanned without retaining unneeded values",async()=>{
  const payload=Buffer.alloc(15*1024*1024,7);
  const data=table([[cat(key(0,0,0),le64(257)),subchunk("minecraft:stone",0)],[cat(Buffer.from("unrelated-value"),le64(257)),payload]],0);
  const shared=new Blob([Uint8Array.from(data)]);
  const files:{path:string;file:File}[]=[],adds:Buffer[]=[];
  for(let i=3;i<15;i++){
    const name=String(i).padStart(6,"0")+".ldb";
    files.push({path:"Active world/db/"+name,file:new File([shared],name)});
    adds.push(cat(bytes(7,0),vari(i),vari(data.length),field(bytes(1)),field(bytes(2))));
  }
  files.push({path:"Active world/db/CURRENT",file:new File(["MANIFEST-000002\n"],"CURRENT")});
  files.push({path:"Active world/db/MANIFEST-000002",file:new File([Uint8Array.from(logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,99),...adds)))],"MANIFEST-000002")});
  const local=pathFiles(files);
  assert([...local.values()].reduce((n,f)=>n+f.size,0)>160*1024*1024);
  const world=await readWorld(local,undefined,true);
  assert.equal(world.dimensions[0].columns.length,1);
  assert(terrainIsDeferred(world.dimensions[0].columns[0].records[0].data));
  const picked=await selectWorldStructure(world.dimensions[0],{minX:0,maxX:0,minZ:0,maxZ:0,minY:0,maxY:0});
  assert.equal(picked.blocks[0].name,"minecraft:stone");
});

test("large-world indexing honors a cancellation signal",async()=>{
  const abort=new AbortController();
  await assert.rejects(()=>readWorld(asWorld(fixture()),()=>abort.abort(),true,abort.signal),{name:"AbortError"});
});

test("48,223 saved columns open as an index without decoding any surface; visible tiles and checkout read only requested coordinates",async()=>{
  const {loadColumnSurface,releaseColumnSurface}=await import("./world");
  const count=48223,source=new Map<string,Buffer>(),adds:Buffer[]=[];
  for(let first=0,id=3;first<count;first+=1500,id++){
    const entries:[Uint8Array,Uint8Array][]=[];
    for(let i=first;i<Math.min(count,first+1500);i++)entries.push([cat(key(i%220,Math.floor(i/220),0),le64(257)),subchunk("minecraft:stone",0)]);
    const data=table(entries,4);source.set(String(id).padStart(6,"0")+".ldb",data);
    adds.push(cat(bytes(7,0),vari(id),vari(data.length),field(bytes(1)),field(bytes(2))));
  }
  source.set("CURRENT",Buffer.from("MANIFEST-000002\n"));
  source.set("MANIFEST-000002",logRecord(cat(bytes(1),string("leveldb.BytewiseComparator"),bytes(2,99),...adds)));
  let ranges=0;
  const files=asWorld(source);
  for(const [name,file] of files){const bytes=source.get(name)!;file.readRange=async(offset,length)=>{ranges++;return bytes.subarray(offset,offset+length)};}
  const progress:string[]=[];
  const start=performance.now(),world=await readWorld(files,m=>progress.push(m),true,undefined,true),dim=world.dimensions[0];
  assert.equal(dim.columns.length,count);assert.equal(ranges,0);
  assert(!progress.some(m=>m.startsWith("Mapping terrain")));assert(dim.columns.every(c=>c.surfaceState==="pending"&&c.colors.length===0));
  console.log("48,223-column synthetic index opened in "+Math.round(performance.now()-start)+" ms");
  const visible=dim.columns.find(c=>c.x===100&&c.z===100)!;
  await loadColumnSurface(visible);
  assert.equal(visible.topMax,15);assert.equal(visible.names?.[0],"minecraft:stone");assert.equal(ranges,1);
  assert.equal(dim.columns.filter(c=>c.surfaceState==="ready").length,1);
  const picked=await selectWorldStructure(dim,{minX:1600,maxX:1601,minZ:1600,maxZ:1601,minY:0,maxY:1});
  assert.deepEqual(picked.size,[2,2,2]);assert.equal(picked.blocks.length,8);
  releaseColumnSurface(visible);assert.equal(visible.surfaceState,"pending");assert.equal(visible.colors.length,0);
});

test("chunk inspection distinguishes absent blocks, metadata-only chunks, deleted and legacy records",async()=>{
 const {inspectChunk}=await import("./chunk-inspection");
 const src=fixture();
 const metadata=(x:number,z:number,tag:number)=>cat(le32(x),le32(z),bytes(tag));
 const writes=logRecord(cat(le64(100),le32(7),
  bytes(1),field(metadata(10,11,0x2b)),field(bytes(0)),
  bytes(1),field(metadata(10,11,0x2c)),field(bytes(42)),
  bytes(1),field(metadata(12,11,0x30)),field(bytes(10)),
  bytes(1),field(metadata(13,11,0x30)),field(bytes(99)),
  bytes(0),field(metadata(13,11,0x30)),
  bytes(1),field(key(11,11,0)),field(bytes(99,1)),
  bytes(1),field(key(11,11,-1)),field(subchunk("minecraft:stone",-1))));
 src.set("000005.log",cat(src.get("000005.log")!,writes));
 const world=await readWorld(asWorld(src),undefined,true,undefined,true),dim=world.dimensions[0];
 const inspect=(x:number,z:number)=>inspectChunk(0,x,z,dim.columns.find(c=>c.x===x&&c.z===z),dim.evidence?.find(e=>e.x===x&&e.z===z));
 const good=await inspect(-2,3);assert.equal(good.status,"readable");
 assert.equal(good.subchunks[0].nonAir,true);assert.equal(good.subchunks[0].y,-1);
 const metadataOnly=await inspect(10,11);assert.equal(metadataOnly.status,"metadata-only");assert.equal(metadataOnly.chunkVersion,42);
 assert.deepEqual(metadataOnly.metadata,["Data3D","Version"]);
 assert.equal((await inspect(12,11)).status,"legacy-terrain");
 assert.equal((await inspect(13,11)).status,"not-stored");
 const deleted=await inspect(2,3);assert.equal(deleted.status,"metadata-only");assert.equal(deleted.deletedSubchunks,1);
 const partial=await inspect(11,11);assert.equal(partial.status,"partially-readable");
 assert.match(partial.subchunks[0].error!,/Unsupported terrain subchunk version 99/);
 assert.equal((await inspect(14,11)).status,"not-stored");
});

test("valid empty Bedrock database with a world seed opens at spawn without inventing saved blocks",async()=>{
 const src=fixture();const terrain=key(-2,3,-1);
 src.set("000005.log",cat(src.get("000005.log")!,logRecord(cat(le64(100),le32(1),bytes(0),field(terrain)))));
 const files=asWorld(src);const nbt=new NbtWriter().root({LevelName:tag(8,"New world"),RandomSeed:tag(4,BigInt(12345)),Generator:tag(3,1),SpawnX:tag(3,10),SpawnY:tag(3,65),SpawnZ:tag(3,-5)});
 const dat=cat(le32(10),le32(nbt.length),nbt);files.metadata={level:{size:dat.length,read:async()=>dat}};
 const world=await readWorld(files,undefined,true,undefined,true);assert.equal(world.metadata?.seed,"12345");assert.equal(world.dimensions[0].columns.length,0);assert.equal(world.dimensions[0].bounds.minZ,-16);assert.deepEqual(world.dimensions.map(d=>d.id),[0,2]);assert.equal(world.dimensions[1].columns.length,0);assert.equal(world.dimensions[1].bounds.minY,0);
});
