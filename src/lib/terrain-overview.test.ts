import {strict as assert} from "node:assert";
import {test} from "node:test";
import {tag,NbtWriter} from "./nbt";
import {cachedOverview,loadColumnOverview} from "./terrain-overview";
import {loadColumnSurface,releaseColumnSurface,type Column} from "./world";
import {blockColor} from "./block-appearance";

function slab(name:string,y:number){
 const nbt=new NbtWriter().root({name:tag(8,name),states:tag(10,{})});
 const data=new Uint8Array(nbt.length+4);data.set([9,1,y&255,0]);data.set(nbt,4);
 return {x:-1,z:3,y,dimension:0,data};
}
function column(...records:ReturnType<typeof slab>[]):Column{return {x:-1,z:3,records,heights:new Int16Array(0),colors:new Uint32Array(0),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"};}
test("distant tiles sample actual topmost saved blocks without allocating a full surface",async()=>{
 const c=column(slab("minecraft:air",1),slab("minecraft:water",0),slab("minecraft:stone",-1));
 assert.equal(cachedOverview(c),undefined);
 const tile=await loadColumnOverview(c);
 assert.equal(tile.unreadable,false);assert.equal(tile.colors.length,16);assert(tile.colors.every(v=>v===blockColor("minecraft:water")));
 assert.equal(c.surfaceState,"pending");assert.equal(c.colors.length,0);assert.equal(c.heights.length,0);
 assert.equal(await loadColumnOverview(c),tile);
 await loadColumnSurface(c);assert.equal(c.surfaceState,"ready");assert.equal(c.topMax,15);
 releaseColumnSurface(c);assert.equal(c.surfaceState,"pending");assert.equal(cachedOverview(c),tile);
});
test("samples are derived immediately from full resolution surfaces and persist across eviction",async()=>{
 const c=column(slab("minecraft:grass_block",0));await loadColumnSurface(c);
 c.colors[2*16+2]=blockColor("minecraft:gold_block");
 const t=cachedOverview(c)!;assert.equal(t.colors[0],blockColor("minecraft:gold_block"));assert.equal(t.colors[1],blockColor("minecraft:grass_block"));
 releaseColumnSurface(c);assert.equal(cachedOverview(c),t);
});
test("unreadable data and valid saved air are distinct and never receive fabricated colors",async()=>{
 const corrupt=column({...slab("minecraft:stone",0),data:new Uint8Array([255])});
 assert.equal((await loadColumnOverview(corrupt)).unreadable,true);
 const empty=await loadColumnOverview(column(slab("minecraft:air",0)));
 assert.equal(empty.unreadable,false);assert(empty.colors.every(v=>v===0));
});
test("missing surface can be distinguished from fully saved empty volume",async()=>{
 const partial=column(slab("minecraft:air",0));
 const full=column(...Array.from({length:24},(_,i)=>slab("minecraft:air",19-i)));
 await loadColumnSurface(partial);await loadColumnSurface(full);
 assert.equal(partial.completeSurfaceVolume,false);assert.equal(full.completeSurfaceVolume,true);
 assert.equal(cachedOverview(partial)?.completeSurfaceVolume,false);
 assert.equal(cachedOverview(full)?.completeSurfaceVolume,true);
});
