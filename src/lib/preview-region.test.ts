import {test} from "node:test";
import assert from "node:assert/strict";
import {blockShape,previewBlockAt,previewStep,readPreviewGrid,regionExportSections,croppedSection,structurePreviewGrid} from "./preview-grid";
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
test("vast sparse region keeps every actual block without filling empty space",async()=>{
 const bounds={minX:-32,maxX:800,minY:-16,maxY:95,minZ:-48,maxZ:1335};
 const dim=world([col(-2,-3,-1,"minecraft:dirt"),col(50,83,5,"minecraft:gold_block")],bounds);
 const grid=await readPreviewGrid(dim,bounds);
 assert.equal(grid.step,1);assert.equal(grid.values.length,0);assert(grid.tiles);assert(grid.tiles.size<=4);
 assert.equal(grid.savedPositions,16*16*16+1*16*8);assert.equal(grid.occupied,grid.savedPositions);
 assert.equal(grid.palette[previewBlockAt(grid,0,0,0)].name,"minecraft:dirt");
 assert.equal(grid.palette[previewBlockAt(grid,832,96,1376)].name,"minecraft:gold_block");
 assert.equal(previewBlockAt(grid,400,50,600),0);
 const mesh=await buildPreviewMesh(grid);assert(mesh.faces>0);assert.equal(mesh.step,1);
 assert.equal(mesh.step,previewStep(grid.size,8));
 const parts=await regionExportSections(dim,bounds);assert.equal(parts.length,2);
});
test("greedy mesh removes shared faces including cross-tile neighbors",async()=>{
 const s:Structure={format:"mcstructure",size:[17,1,1],warnings:[],blocks:Array.from({length:17},(_,x)=>({x,y:0,z:0,layer:0,name:"minecraft:stone",states:{}}))};
 const mesh=await buildPreviewMesh(await structurePreviewGrid(s,0,0));
 assert.equal(mesh.faces,10);
 for(const p of mesh.parts)for(let i=0;i<p.position.length;i+=3)assert(Math.abs(p.position[i]+(p.origin?.[0]??0))<=8.5);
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
 const bounds={minX:0,maxX:2399,minY:0,maxY:7,minZ:0,maxZ:15},dim=world(Array.from({length:150},(_,x)=>col(x,0)),bounds);
 let partial:Awaited<ReturnType<typeof readPreviewGrid>>|undefined;
 const final=await readPreviewGrid(dim,bounds,undefined,undefined,1,g=>{partial=g});
 assert(partial);assert(partial.processed<final.processed);assert(partial.savedPositions<final.savedPositions);
 assert(partial.values!==final.values);assert(partial.values.filter(Boolean).length<final.values.filter(Boolean).length);
});

test("large checker pattern and one-block holes are never merged or relocated",async()=>{
 const size=[160,32,160] as const,blocks:Structure["blocks"]=[];
 for(let x=0;x<160;x++)for(let z=0;z<160;z++)if((x+z)%2===0)blocks.push({x,y:1,z,layer:0,name:(x%2?"minecraft:gold_block":"minecraft:stone"),states:{}});
 blocks.push({x:159,y:31,z:159,layer:0,name:"minecraft:oak_stairs",states:{weirdo_direction:3}});
 const g=await structurePreviewGrid({format:"mcstructure",size,blocks,warnings:[]},0,31,undefined,4);
 assert.equal(g.step,1);assert.equal(g.occupied,blocks.length);assert(g.tiles);assert.equal(previewBlockAt(g,0,1,1),0);
 for(const b of blocks){const id=previewBlockAt(g,b.x,b.y,b.z);assert.equal(g.palette[id].name,b.name);assert.deepEqual(g.palette[id].states,b.states);}
 const m=await buildPreviewMesh(g);assert.equal(m.step,1);assert(m.faces>=blocks.length*6);
});
test("waterlogged stair retains both saved block layers",async()=>{
 const s:Structure={format:"mcstructure",size:[1,1,1],warnings:[],blocks:[{x:0,y:0,z:0,layer:0,name:"minecraft:oak_stairs",states:{weirdo_direction:2}},{x:0,y:0,z:0,layer:1,name:"minecraft:water",states:{liquid_depth:0}}]};
 const g=await structurePreviewGrid(s,0,0);assert.equal(g.occupied,2);
 assert.equal(g.palette[previewBlockAt(g,0,0,0)].name,"minecraft:oak_stairs");
 assert.equal(g.palette[previewBlockAt(g,0,0,0,true)].name,"minecraft:water");
 const m=await buildPreviewMesh(g);assert(m.parts.some(p=>p.transparent));assert(m.parts.some(p=>!p.transparent));
});
test("sparse exact coordinates remain local even in a very wide selection",async()=>{
 const s:Structure={format:"mcstructure",size:[59_999_361,1,1],warnings:[],blocks:[{x:0,y:0,z:0,name:"minecraft:stone",layer:0,states:{}},{x:59_999_360,y:0,z:0,name:"minecraft:gold_block",layer:0,states:{}}]};
 const g=await structurePreviewGrid(s,0,0);assert.equal(g.occupied,2);
 const m=await buildPreviewMesh(g);assert.equal(m.faces,12);assert.equal(m.parts.length,2);
 for(const p of m.parts)assert(Math.max(...p.position)-Math.min(...p.position)<=16);
});
