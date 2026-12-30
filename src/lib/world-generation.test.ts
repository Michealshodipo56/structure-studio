import {test} from "node:test";
import {strict as assert} from "node:assert";
import {chunkGenerationCommand} from "./world-generation";
test("generation commands preserve world coordinates and convert inclusive maxima",()=>{
 const bounds={minX:-33,maxX:31,minZ:-17,maxZ:15,minY:-64,maxY:319};
 assert.equal(chunkGenerationCommand(bounds),"/chunk_generator:generate -33 -17 32 16");
 assert.throws(()=>chunkGenerationCommand({...bounds,maxX:-34}),/ordered/);
});
