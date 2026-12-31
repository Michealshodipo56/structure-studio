import {strict as assert} from "node:assert";
import {test} from "node:test";
import {tag,NbtWriter} from "./nbt";
import {loadColumnSurface,type Column,type World} from "./world";
import {loadColumnOverview,overviewPaintColor} from "./terrain-overview";
import {endIslandView,planSeedOverview} from "./seed-overview";
import {withWorldMetadata,emptyEnd} from "./world-dimensions";
import type {WorldMetadata} from "./world-metadata";
import {blockColor} from "./block-appearance";

function slab(name:string,y:number,dimension=2){
 const nbt=new NbtWriter().root({name:tag(8,name),states:tag(10,{})});
 const data=new Uint8Array(nbt.length+4);data.set([9,1,y&255,0]);data.set(nbt,4);
 return {x:64,z:64,y,dimension,data};
}
function column(...records:ReturnType<typeof slab>[]):Column{return {x:64,z:64,records,heights:new Int16Array(0),colors:new Uint32Array(0),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"};}
test("an End chunk with only an air subchunk is not confirmed void in its entire vertical volume",async()=>{
 const partial=column(slab("minecraft:air",4)),full=column(...Array.from({length:16},(_,i)=>slab("minecraft:air",15-i)));
 for(const c of [partial,full])await loadColumnSurface(c);
 assert.equal(partial.completeSurfaceVolume,false);assert.equal(full.completeSurfaceVolume,true);
 for(const coarse of [await loadColumnOverview(partial),await loadColumnOverview(column(slab("minecraft:air",4)))]) {
  assert.equal(coarse.completeSurfaceVolume,false);assert.equal(overviewPaintColor(coarse,0,2,true),0);
  assert.equal(overviewPaintColor(coarse,0,2,false),0x211c30);
 }
 assert.equal(overviewPaintColor(await loadColumnOverview(full),0,2,true),0x211c30);
});
test("saved End stone wins over the estimate and unreadable records remain distinguishable",async()=>{
 const solid=await loadColumnOverview(column(slab("minecraft:end_stone",4)));
 assert.equal(overviewPaintColor(solid,0,2,true),blockColor("minecraft:end_stone"));
 const corrupt=await loadColumnOverview(column({...slab("minecraft:end_stone",4),data:new Uint8Array([255])}));
 assert.equal(overviewPaintColor(corrupt,0,2,true),0x825644);
 assert.equal(overviewPaintColor(undefined,0,2,true),0);
});
test("late world metadata exposes an unvisited End without inventing records or replacing actual saved dimensions",()=>{
 const overworld={...emptyEnd(),id:0},savedEnd={...emptyEnd(),columns:[column(slab("minecraft:end_stone",4))]};
 const world:World={dimensions:[overworld],warnings:[]};
 const meta:WorldMetadata={storageVersion:10,seed:"-123456789",experimentsEnabled:false,behaviorPacks:"unknown"};
 const opened=withWorldMetadata(world,meta);
 assert.deepEqual(opened.dimensions.map(d=>d.id),[0,2]);assert.equal(opened.dimensions[0],overworld);assert.equal(opened.dimensions[1].columns.length,0);
 assert.equal(withWorldMetadata({...world,dimensions:[overworld,savedEnd]},meta).dimensions[1],savedEnd);
 assert.equal(withWorldMetadata(world,{...meta,generator:"flat"}).dimensions.length,1);
});
test("End navigation focuses a central island and surrounding region on phone and desktop",()=>{
 for(const size of [{w:390,h:700},{w:1920,h:850}]){
  const center=endIslandView(size),outer=endIslandView(size,true);
  assert.equal(center.x,0);assert.equal(center.z,0);assert.ok(center.scale>outer.scale);
  assert.ok(Math.min(size.w,size.h)/center.scale>=420);
  assert.ok(Math.min(size.w,size.h)/outer.scale>=5999);
  assert.ok(planSeedOverview(center,size,2).length>0);assert.ok(planSeedOverview(outer,size,2).length>0);
 }
});
