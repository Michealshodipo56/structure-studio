import {test} from "node:test";
import assert from "node:assert/strict";
import {blockShape,previewStep,readPreviewGrid,regionExportSections,croppedSection,structurePreviewGrid} from "./preview-grid";
import {buildPreviewMesh,PreviewBudgetError} from "./preview-mesh";
import {NbtWriter,tag} from "./nbt";
import type {Bounds,Column,WorldDimension} from "./world";
import type {Structure} from "./structure";
function rock(name:string,y=0){
 const raw=new NbtWriter().root({name:tag(8,name),states:tag(10,{}),version:tag(3,18168865)});
 const a=new Uint8Array(raw.length+4);a.set([9,1,y&255,0]);a.set(raw,4);return a;
}
function col(x:number,z:number,y=0,name="minecraft:stone"):Column{
 return {x,z,records:[{x,z,y,dimension:0,data:rock(name,y)}],heights:new Int16Array(),colors:new Uint32Array(),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"};
}
function world(columns:Column[],bounds:Bounds):WorldDimension{return {id:0,bounds,columns,rejected:0,blockEntities:[]};}
test("whole region wider than native export opens at actual block resolution",async()=>{
 const bounds={minX:0,maxX:79,minY:0,maxY:15,minZ:0,maxZ:15};
 const dim=world(Array.from({length:5},(_,x)=>col(x,0)),bounds);
 const grid=await readPreviewGrid(dim,bounds);
 assert.equal(grid.step,1);assert.deepEqual(grid.size,[80,16,16]);assert.equal(grid.values.filter(Boolean).length,20_480);
 const mesh=await buildPreviewMesh(grid);
 assert(mesh.faces<25);assert(mesh.parts.length>1);
 // Native export splits only the output, preserving original coordinates.
 const parts=await regionExportSections(dim,bounds);
 assert.deepEqual(parts.map(b=>[b.minX,b.maxX]),[[0,63],[64,79]]);
 assert.deepEqual(croppedSection(parts[1],2,5),{...parts[1],minY:2,maxY:5});
});
test("vast sparse region chooses bounded overview resolution without inventing terrain",async()=>{
 const bounds={minX:-32,maxX:800,minY:-16,maxY:95,minZ:-48,maxZ:1335};
 const dim=world([col(-2,-3,-1,"minecraft:dirt"),col(50,83,5,"minecraft:gold_block")],bounds);
 const grid=await readPreviewGrid(dim,bounds);
 assert(grid.step>1);assert(grid.values.length<=524288);
 assert.equal(grid.savedPositions,16*16*16+1*16*8);assert(grid.values.filter(Boolean).length<100);
 assert(grid.palette.some(p=>p.name==="minecraft:gold_block"));assert(grid.palette.some(p=>p.name==="minecraft:dirt"));
 const center=(Math.floor(grid.cells[0]/2)*grid.cells[1]+Math.floor(grid.cells[1]/2))*grid.cells[2]+Math.floor(grid.cells[2]/2);
 assert.equal(grid.values[center],0);
 const mesh=await buildPreviewMesh(grid);assert(mesh.faces>0);
 assert.equal(mesh.step,previewStep(grid.size));
 const parts=await regionExportSections(dim,bounds);assert.equal(parts.length,2);
});
test("greedy mesh removes shared faces including cross-tile neighbors",async()=>{
 const s:Structure={format:"mcstructure",size:[17,1,1],warnings:[],blocks:Array.from({length:17},(_,x)=>({x,y:0,z:0,layer:0,name:"minecraft:stone",states:{}}))};
 const mesh=await buildPreviewMesh(await structurePreviewGrid(s,0,0));
 assert.equal(mesh.faces,10);
 for(const p of mesh.parts)for(let i=0;i<p.position.length;i+=3)assert(Math.abs(p.position[i])<=8.5);
});
test("slabs and stairs use state-dependent boxes; preview keeps native orientation",async()=>{
 assert.deepEqual(blockShape("minecraft:oak_slab",{top_slot_bit:1}),[[0,.5,0,1,1,1]]);
 assert.deepEqual(blockShape("minecraft:wooden_slab",{"minecraft:vertical_half":"bottom"}),[[0,0,0,1,.5,1]]);
 assert.equal(blockShape("minecraft:oak_stairs",{upside_down_bit:1,weirdo_direction:2}).length,2);
 const s:Structure={format:"mcstructure",size:[1,1,1],warnings:[],blocks:[{x:0,y:0,z:0,layer:0,name:"minecraft:oak_slab",states:{top_slot_bit:1}}]};
 const mesh=await buildPreviewMesh(await structurePreviewGrid(s,0,0));
 const ys=mesh.parts.flatMap(p=>Array.from(p.position).filter((_,i)=>i%3===1));
 assert.equal(Math.min(...ys),0);assert.equal(Math.max(...ys),.5);
});
test("preview cancellation and face budget are explicit",async()=>{
 const b={minX:0,maxX:15,minY:0,maxY:15,minZ:0,maxZ:15};
 const dim=world([col(0,0)],b),ctrl=new AbortController();
 ctrl.abort();
 await assert.rejects(readPreviewGrid(dim,b,ctrl.signal),{name:"AbortError"});
 const grid=await readPreviewGrid(dim,b);
 await assert.rejects(buildPreviewMesh(grid,undefined,undefined,5),PreviewBudgetError);
});
test("unreadable source records remain missing rather than filled",async()=>{
 const b={minX:0,maxX:31,minY:0,maxY:15,minZ:0,maxZ:15},bad=col(1,0);
 bad.records[0].data=new Uint8Array([0xff]);
 const grid=await readPreviewGrid(world([col(0,0),bad],b),b);
 assert.equal(grid.unreadable,1);assert.equal(grid.savedPositions,4096);
 assert.equal(grid.values[(16*16+4)*16+4],0);
});

test("large checkout publishes a clearly bounded saved-terrain snapshot before the complete grid",async()=>{
 const bounds={minX:0,maxX:2399,minY:0,maxY:15,minZ:0,maxZ:15},dim=world(Array.from({length:150},(_,x)=>col(x,0)),bounds);
 let partial:Awaited<ReturnType<typeof readPreviewGrid>>|undefined;
 const final=await readPreviewGrid(dim,bounds,undefined,undefined,1,g=>{partial=g});
 assert(partial);assert(partial.processed<final.processed);assert(partial.savedPositions<final.savedPositions);
 assert(partial.values!==final.values);assert(partial.values.filter(Boolean).length<final.values.filter(Boolean).length);
});
