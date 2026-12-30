import {strict as assert} from "node:assert";
import {test} from "node:test";
import {NbtWriter,tag} from "./nbt";
import {parseLevelDat,readWorldMetadata} from "./world-metadata";
import {archiveFiles,pathFiles} from "./world-files";
import {checksum} from "./binary";

function level(seed:bigint){
 const payload=new NbtWriter().root({RandomSeed:tag(4,seed),Generator:tag(3,1),LevelName:tag(8,"My city"),lastOpenedWithVersion:tag(9,{elementType:3,items:[1,26,60,0,0]}),SpawnX:tag(3,-100),SpawnY:tag(3,70),SpawnZ:tag(3,200),experiments:tag(10,{custom_biomes:tag(1,1)})});
 const bytes=new Uint8Array(payload.length+8),v=new DataView(bytes.buffer);v.setInt32(0,10,true);v.setUint32(4,payload.length,true);bytes.set(payload,8);return bytes;
}
test("Bedrock level.dat preserves signed 64-bit seed, version, generator and spawn",()=>{
 const seed=BigInt("-9223372036854775807"),m=parseLevelDat(level(seed));
 assert.equal(m.seed,seed.toString());assert.equal(m.name,"My city");assert.equal(m.generator,"infinite");assert.deepEqual(m.version,[1,26,60,0,0]);assert.deepEqual(m.spawn,[-100,70,200]);assert.equal(m.experimentsEnabled,true);
 assert.equal(parseLevelDat(level(BigInt("0"))).seed,"0");
 const truncated=level(seed).subarray(0,12);assert.throws(()=>parseLevelDat(truncated),/header/);
});
test("folder metadata must be a sibling of the active database, not another world",async()=>{
 const files=pathFiles([{path:"other/level.dat",file:new File([level(BigInt("999"))],"level.dat")},{path:"world/db/CURRENT",file:new File(["MANIFEST-000001\n"],"CURRENT")},{path:"world/level.dat",file:new File([level(BigInt("9007199254740993"))],"level.dat")},{path:"world/world_behavior_packs.json",file:new File(['[{"pack_id":"example"}]'],"world_behavior_packs.json")}]);
 assert.equal(files.size,1);const m=await readWorldMetadata(files);assert.equal(m.metadata?.seed,"9007199254740993");assert.equal(m.metadata?.behaviorPacks,"present");
 const other=pathFiles([{path:"another/level.dat",file:new File([level(BigInt("999"))],"level.dat")},{path:"world/db/CURRENT",file:new File([""],"CURRENT")}]);
 assert.equal((await readWorldMetadata(other)).metadata,undefined);
});
function zip(entries:[string,Uint8Array][]){
 const locals:Buffer[]=[],directory:Buffer[]=[];let offset=0;
 for(const [name,body] of entries){const path=Buffer.from(name),crc=checksum(body,0xedb88320),local=Buffer.alloc(30),dir=Buffer.alloc(46);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(body.length,22);local.writeUInt16LE(path.length,26);dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(20,4);dir.writeUInt16LE(20,6);dir.writeUInt32LE(crc,16);dir.writeUInt32LE(body.length,20);dir.writeUInt32LE(body.length,24);dir.writeUInt16LE(path.length,28);dir.writeUInt32LE(offset,42);locals.push(local,path,Buffer.from(body));directory.push(dir,path);offset+=local.length+path.length+body.length;}
 const dirs=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(dirs.length,12);end.writeUInt32LE(offset,16);return new Blob([Uint8Array.from(Buffer.concat([...locals,dirs,end]))]);
}
test("archive importer reads the correct level.dat without adding metadata to the terrain database",async()=>{
 const files=await archiveFiles(zip([["world/db/CURRENT",new TextEncoder().encode("MANIFEST-000001\n")],["other/level.dat",level(BigInt("999"))],["world/level.dat",level(BigInt("-1234567890123456789"))],["world/world_behavior_packs.json",new TextEncoder().encode("[]")]]));
 assert.equal(files.size,1);const m=await readWorldMetadata(files);assert.equal(m.metadata?.seed,"-1234567890123456789");assert.equal(m.metadata?.behaviorPacks,"none");
});
test("malformed metadata does not prevent inspecting saved terrain",async()=>{
 const files=pathFiles([{path:"world/db/CURRENT",file:new File([""],"CURRENT")},{path:"world/level.dat",file:new File(["bad"],"level.dat")}]);
 const m=await readWorldMetadata(files);assert.equal(m.metadata,undefined);assert.match(m.warning!,/saved terrain/i);
});
