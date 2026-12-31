import test from "node:test";
import assert from "node:assert/strict";
import {NbtWriter,tag} from "./nbt";
import {planNativeVolume,decodeNativeVolume,generatedSelectionDimension} from "./generated-blocks";
import {ENGINE_VERSION} from "./seed-terrain";
import {readPreviewGrid} from "./preview-grid";
import {selectWorldStructure,type Column,type WorldDimension} from "./world";
const chunk=(x:number,z:number):Column=>({x,z,records:[],heights:new Int16Array(0),colors:new Uint32Array(0),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"});
const base:WorldDimension={id:0,columns:[chunk(0,0)],blockEntities:[],evidence:[{x:1,z:0,dimension:0,tags:[48],deletedSubchunks:0},{x:2,z:0,dimension:0,tags:[],deletedSubchunks:1}],rejected:0,bounds:{minX:0,maxX:15,minY:0,maxY:15,minZ:0,maxZ:15}};
const box={minX:0,maxX:63,minY:0,maxY:15,minZ:0,maxZ:15};
test("native generation protects existing chunks and metadata-only or deleted records",()=>{
 const plan=planNativeVolume(base,box);assert.deepEqual([...plan.wanted],["3/0"]);assert.deepEqual(plan.batches,[{x:3,z:0,w:1,d:1,n:4}]);
 assert.deepEqual(planNativeVolume(base,box,()=>true).batches,[]);
 assert.equal(planNativeVolume(base,{...box,maxX:2000,maxZ:2000}).tooWide,true);
});
test("real native subchunk response preserves palette and coordinates in preview and export",async()=>{
 const nbt=new NbtWriter().root({name:tag(8,"minecraft:stone"),states:tag(10,{}),version:tag(3,18168865)});
 const encoded=Buffer.concat([Buffer.from([9,1,0,0]),Buffer.from(nbt)]).toString("base64");
 const b={x:3,z:0,w:1,d:1,n:4 as const},record={x:3,z:0,y:0,dimension:0,data:encoded},response={source:"bedrock-generated-blocks",version:ENGINE_VERSION,records:[record]};
 const cols=decodeNativeVolume(response,b);
 assert.throws(()=>decodeNativeVolume({...response,records:[{...record,x:4}]},b),/outside/);
 assert.throws(()=>decodeNativeVolume({...response,records:[]},b),/Incomplete/);
 assert.throws(()=>decodeNativeVolume({...response,records:[record,{...record}]},b),/Duplicate/);
 const metadata={seed:"42",generator:"infinite",version:[1,26,60,6],storageVersion:10,experimentsEnabled:false,behaviorPacks:"none"} as const;
 const extended=generatedSelectionDimension(base,metadata,true);assert.equal(generatedSelectionDimension(base,metadata,false),base);assert.ok(extended.bounds.maxX>63);
 const dim={...extended,columns:[...base.columns,...cols]},region={minX:48,maxX:63,minY:0,maxY:15,minZ:0,maxZ:15};
 const grid=await readPreviewGrid(dim,region);assert.equal(grid.savedPositions,4096);assert.equal(grid.palette[1].name,"minecraft:stone");
 const native=await selectWorldStructure(dim,region);assert.equal(native.blocks.length,4096);assert.equal(native.blocks[0].name,"minecraft:stone");assert.deepEqual(native.origin,[48,0,0]);
 await assert.rejects(()=>selectWorldStructure(extended,region),/does not overlap saved terrain/);
});

test("End native records cannot cross dimensions; confirmed void keeps empty storage",async()=>{
 const b={x:20,z:20,w:1,d:1,n:4 as const};
 const records=Array.from({length:16},(_,y)=>({x:20,z:20,y,dimension:2,data:Buffer.from([9,0,y]).toString("base64")}));
 const response={source:"bedrock-generated-blocks",version:ENGINE_VERSION,records};
 assert.throws(()=>decodeNativeVolume(response,b),/outside/);
 const cols=decodeNativeVolume(response,b,2);assert.equal(cols[0].records.length,16);
 const dim={...base,id:2,columns:cols,bounds:{minX:320,maxX:335,minZ:320,maxZ:335,minY:0,maxY:255}};
 const section={...dim.bounds,maxY:15};const structure=await selectWorldStructure(dim,section);
 assert.equal(structure.blocks.length,4096);assert.ok(structure.blocks.every(b=>b.name==="minecraft:air"));
});
