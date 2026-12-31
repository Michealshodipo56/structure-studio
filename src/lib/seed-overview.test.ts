import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {gunzipSync} from "node:zlib";
import {planSeedOverview,seedOverviewVersion,SEED_WORLD_BORDER} from "./seed-overview";
const meta={seed:"12345",generator:"infinite",version:[1,26,60,6],storageVersion:10,experimentsEnabled:false,behaviorPacks:"none"} as const;
test("seed overview maps current versions and preserves seed 0 without a server",()=>{
 assert.equal(seedOverviewVersion(meta,0),10);assert.equal(seedOverviewVersion({...meta,seed:"0"},0),10);
 assert.equal(seedOverviewVersion({...meta,version:[1,21,50]},0),4);
 assert.equal(seedOverviewVersion({...meta,generator:"flat"},0),null);
 assert.equal(seedOverviewVersion(meta,1),null);assert.equal(seedOverviewVersion(meta,2),10);
});
test("fast overview covers the whole visible region without a saved chunk count limit",()=>{
 for(const view of [{x:500,z:500,scale:1.05},{x:-20000,z:3500,scale:.01},{x:0,z:0,scale:828/(2*SEED_WORLD_BORDER)}]){
 const size={w:1920,h:828},frames=planSeedOverview(view,size);assert.ok(frames.length);
 for(const f of frames){assert.ok(f.w*f.h<=512*512);assert.equal(f.step%4,0);
 assert.ok(f.x<=Math.max(-SEED_WORLD_BORDER,view.x-size.w/(2*view.scale)));
 assert.ok(f.x+f.w*f.step>=Math.min(SEED_WORLD_BORDER,view.x+size.w/(2*view.scale)));
 assert.ok(f.z+f.h*f.step>=Math.min(SEED_WORLD_BORDER,view.z+size.h/(2*view.scale)));}
 }
});
test("pinned WASM engine returns deterministic actual biome IDs and approximate altitude for the seed",async()=>{
 const module=await WebAssembly.compile(gunzipSync(fs.readFileSync("public/seed-map/bedrock-biomes.wasm.gz")));
 const unsupported=()=>8;
 const {exports:e}=await WebAssembly.instantiate(module,{wasi_snapshot_preview1:{fd_close:unsupported,fd_fdstat_get:unsupported,fd_seek:unsupported,fd_write:unsupported,proc_exit:()=>{throw Error("WASM exit");}}}) as unknown as {exports:{memory:WebAssembly.Memory;_initialize:()=>void;studio_seed:(low:number,high:number,v:number,dimension?:number)=>number;studio_sample:(x:number,z:number,w:number,h:number,s:number)=>number;studio_biomes:()=>number;studio_heights:()=>number}};
 e._initialize();assert.equal(e.studio_seed(12345,0,10),1);
 const sample=(x:number,z:number)=>{assert.equal(e.studio_sample(x,z,8,8,1),64);return Array.from(new Uint8Array(e.memory.buffer,e.studio_biomes(),64));};
 // These two regions were also sampled in native Bedrock 26.60.6:
 // all 64 taiga samples and 63 ocean samples, one submerged cave biome.
 assert.ok(sample(124,128).every(v=>v===32));assert.ok(sample(16,16).every(v=>v===0));
 const first=sample(-1000,2000);e.studio_seed(12345,0,10);assert.deepEqual(sample(-1000,2000),first);
 e.studio_seed(987654,0,10);assert.notDeepEqual(sample(-1000,2000),first);
 assert.equal(e.studio_sample(-7000000,-7000000,120,120,100000),14400);
 // Native Bedrock 26.60.6 seed 12345: center is end stone at Y65,
 // (320,320) is void, and outer island (1600,1600) is end stone at Y56.
 assert.equal(e.studio_seed(12345,0,10,2),1);
 for(const [x,z,land] of [[0,0,true],[80,80,false],[400,400,true]] as const){
  assert.equal(e.studio_sample(x,z,1,1,1),1);
  const ids=new Uint8Array(e.memory.buffer,e.studio_biomes(),1),h=new Int16Array(e.memory.buffer,e.studio_heights(),1);
  assert.equal(ids[0]===9,land);assert.equal(h[0]>0,land);
 }
 // Native Bedrock 26.60.6 confirmed end stone at Y53 at
 // (-1464, -2392). The old coarse island-noise threshold labeled it void.
 // A 16-block regional cell now samples its real surface-density center.
 assert.equal(e.studio_sample(-368,-600,1,1,4),1);
 assert.equal(new Uint8Array(e.memory.buffer,e.studio_biomes(),1)[0],9);
 assert.equal(new Int16Array(e.memory.buffer,e.studio_heights(),1)[0],53);
 // The regional approximation must not paint the known true central void.
 assert.equal(e.studio_sample(78,78,1,1,4),1);
 assert.equal(new Uint8Array(e.memory.buffer,e.studio_biomes(),1)[0],255);
 assert.equal(e.studio_seed(12345,0,10,1),0);
 assert.equal(e.studio_seed(12345,0,10,0),1);assert.ok(sample(124,128).every(v=>v===32));

});
