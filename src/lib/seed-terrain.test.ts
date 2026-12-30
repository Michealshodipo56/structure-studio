import test from "node:test";
import assert from "node:assert/strict";
import {ENGINE_VERSION,validateTerrainRequest,supportedTerrain} from "./seed-terrain";
const base={seed:"-9223372036854775808",version:ENGINE_VERSION,x:-10,z:12,w:4,d:4,n:16};
test("preserves signed 64-bit seed and rejects excessive terrain work",()=>{
 assert.deepEqual(validateTerrainRequest(base),base);
 for(const patch of [{seed:"9223372036854775808"},{seed:"1;stop"},{seed:"0"},{x:1.2},{x:2000000},{w:8,d:8},{n:8},{version:"latest"}])assert.throws(()=>validateTerrainRequest({...base,...patch}));
});
test("only supported vanilla Overworld metadata is eligible",()=>{
 const metadata={seed:"42",generator:"infinite",version:[1,26,60,6],storageVersion:10,experimentsEnabled:false,behaviorPacks:"none"} as const;
 assert.equal(supportedTerrain(metadata,0),true);
 assert.equal(supportedTerrain(metadata,1),false);
 assert.equal(supportedTerrain({...metadata,version:[1,26,50]},0),false);
 assert.equal(supportedTerrain({...metadata,experimentsEnabled:true},0),false);
 assert.equal(supportedTerrain({...metadata,behaviorPacks:"present"},0),false);
});
