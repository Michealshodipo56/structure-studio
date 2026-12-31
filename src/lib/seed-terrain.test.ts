import test from "node:test";
import assert from "node:assert/strict";
import {ENGINE_VERSION,validateTerrainRequest,supportedTerrain} from "./seed-terrain";
const base={seed:"-9223372036854775808",version:ENGINE_VERSION,x:-10,z:12,w:4,d:4,n:16};
test("preserves signed 64-bit seed and rejects excessive terrain work",()=>{
 assert.deepEqual(validateTerrainRequest(base),base);assert.deepEqual(validateTerrainRequest({...base,dimension:2}),{...base,dimension:2});assert.throws(()=>validateTerrainRequest({...base,dimension:1}));
 for(const patch of [{seed:"9223372036854775808"},{seed:"1;stop"},{seed:"0"},{x:1.2},{x:2000000},{w:8,d:8},{n:8},{version:"latest"}])assert.throws(()=>validateTerrainRequest({...base,...patch}));
});
test("only supported vanilla Overworld and End metadata is eligible",()=>{
 const metadata={seed:"42",generator:"infinite",version:[1,26,60,6],storageVersion:10,experimentsEnabled:false,behaviorPacks:"none"} as const;
 assert.equal(supportedTerrain(metadata,0),true);
 assert.equal(supportedTerrain(metadata,1),false);assert.equal(supportedTerrain(metadata,2),true);
 assert.equal(supportedTerrain({...metadata,version:[1,26,50]},0),false);
 assert.equal(supportedTerrain({...metadata,experimentsEnabled:true},0),false);
 assert.equal(supportedTerrain({...metadata,behaviorPacks:"present"},0),false);
});
import {terrainAvailability,planTerrainBatches} from "./seed-terrain";
test("seed parser fallback communicates older/custom preview versus unsupported world",()=>{
 const base={seed:"42",generator:"infinite",version:[1,26,50],storageVersion:10,experimentsEnabled:false,behaviorPacks:"none"} as const;
 assert.equal(terrainAvailability(base,0).available,true);
 assert.equal(terrainAvailability(base,0).approximate,true);
 assert.equal(terrainAvailability({...base,version:[1,26,60,6]},0).approximate,false);
 assert.match(terrainAvailability(undefined,0).reason,/level.dat/);
 assert.equal(terrainAvailability({...base,generator:"flat"},0).available,false);
 assert.equal(terrainAvailability(base,1).available,false);
});
test("wide visible map progressively plans all missing batches, including negative coordinates",()=>{
 const view={x:120,z:-200,scale:.7,width:1920,height:793};
 const saved=(x:number,z:number)=>x===0&&z===0,cache=new Map<string,number>();
 const has=(x:number,z:number,n:number)=>(cache.get(x+"/"+z)??0)>=n;
 let plan=planTerrainBatches(view,saved,has),count=plan.remaining,steps=0;
 assert.equal(plan.tooWide,false);assert.ok(count>10000);assert.ok(plan.batches.length>3);
 while(plan.batches.length){const b=plan.batches[0];for(let z=b.z;z<b.z+b.d;z++)for(let x=b.x;x<b.x+b.w;x++)if(!saved(x,z))cache.set(x+"/"+z,b.n);const next=planTerrainBatches(view,saved,has);assert.ok(next.remaining<plan.remaining);plan=next;steps++;}
 assert.equal(plan.remaining,0);assert.ok(steps>100);
 assert.equal(planTerrainBatches({...view,scale:.001},saved,has).tooWide,true);
 assert.ok(planTerrainBatches({...view,scale:3,width:320,height:180},saved,has).batches.every(b=>b.n===16));
});
import {terrainRequestOriginAllowed} from "./seed-terrain";
test("permits same-origin browser POST even with suppressed Origin but denies cross-site",()=>{
 const url="https://mcstructurestudio.vercel.app/api/terrain",origin="https://mcstructurestudio.vercel.app";
 assert.equal(terrainRequestOriginAllowed(url,new Headers({origin,"sec-fetch-site":"same-origin"})),true);
 assert.equal(terrainRequestOriginAllowed(url,new Headers({referer:origin+"/","sec-fetch-site":"same-origin"})),true);
 assert.equal(terrainRequestOriginAllowed("http://localhost:4201/api/terrain",new Headers({host:"127.0.0.1:4201",referer:"http://127.0.0.1:4201/","sec-fetch-site":"same-origin"})),true);
 assert.equal(terrainRequestOriginAllowed(url,new Headers({origin:"https://example.com",referer:origin,"sec-fetch-site":"same-origin"})),false);
 assert.equal(terrainRequestOriginAllowed(url,new Headers({referer:origin,"sec-fetch-site":"cross-site"})),false);
 assert.equal(terrainRequestOriginAllowed(url,new Headers({referer:origin})),false);
});

import {planProgressiveTerrain} from "./seed-terrain";
test("a single absent chunk requests one actual tile, not an entire 8x8 batch",()=>{
 const view={x:8,z:8,scale:1,width:100,height:100};
 const p=planTerrainBatches(view,(x,z)=>x!==0||z!==0,()=>false);
 assert.equal(p.remaining,1);assert.deepEqual(p.batches,[{x:0,z:0,w:1,d:1,n:4}]);
});
test("progressive generation fills visible missing terrain before detailed refinement",()=>{
 const view={x:8,z:8,scale:4,width:180,height:180};
 const saved=(x:number,z:number)=>x!==0||z!==0;
 const coarse=planProgressiveTerrain(view,saved,()=>false);
 assert.equal(coarse.refining,false);assert.equal(coarse.batches[0].n,4);
 const detail=planProgressiveTerrain(view,saved,(_x,_z,n)=>n<=4);
 assert.equal(detail.refining,true);assert.equal(detail.batches[0].n,16);
 assert.equal(planProgressiveTerrain(view,saved,()=>true).remaining,0);
});
