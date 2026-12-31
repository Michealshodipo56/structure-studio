import {test} from "node:test";
import assert from "node:assert/strict";
import {NbtWriter,tag} from "./nbt";
import {MAX_STRUCT_POSITIONS,parseMcstructure,writeMcstructure} from "./bedrock";
import {convertTemplate,openTemplate} from "./converter";
import {buildPreviewMesh} from "./preview-mesh";
import {previewBlockAt,readPreviewGrid,structurePreviewGrid,regionExportSections} from "./preview-grid";
import {indexOf,position,type Structure} from "./structure";
import {selectWorldStructure,type WorldDimension,type Column} from "./world";

test("a maximum-size basic Java export reopens with every position intact",async()=>{
 const size=[64,128,64] as const;
 const blocks:Structure["blocks"]=Array.from({length:MAX_STRUCT_POSITIONS},(_,i)=>{
  const [x,y,z]=position(i,size);
  return {x,y,z,name:i%113===0?"minecraft:gold_block":i%37===0?"minecraft:air":"minecraft:stone",states:{},layer:0};
 });
 const structure:Structure={format:"mcstructure",size,blocks,warnings:[]};
 const output=await convertTemplate(structure,"java");
 assert.equal(output.extension,"nbt");
 const result=await openTemplate(new File([output.data],"large.nbt"));
 assert.deepEqual(result.size,size);
 assert.equal(result.blocks.length,MAX_STRUCT_POSITIONS);
 for(let i=0;i<blocks.length;i++){
  const expected=blocks[i],actual=result.blocks[i];
  assert.equal(indexOf(actual.x,actual.y,actual.z,size),i);
  assert.equal(actual.name,expected.name);
  assert.equal(actual.layer,0);
 }
 // Bedrock export of the reopened Java template retains the complete block list.
 const bedrock=await parseMcstructure(writeMcstructure(result).buffer);
 assert.equal(bedrock.blocks.length,blocks.length);
 for(let i=0;i<blocks.length;i++)assert.equal(bedrock.blocks[i].name,blocks[i].name);
});

test("a saved secondary-only block remains in the secondary layer of the preview and native/portable outputs",async()=>{
 const structure:Structure={format:"mcstructure",size:[3,1,1],warnings:[],blocks:[
  {x:0,y:0,z:0,name:"minecraft:water",states:{liquid_depth:0},layer:1},
  {x:1,y:0,z:0,name:"minecraft:air",states:{},layer:0},
  {x:1,y:0,z:0,name:"minecraft:water",states:{liquid_depth:0},layer:1},
  {x:2,y:0,z:0,name:"minecraft:oak_stairs",states:{weirdo_direction:2},layer:0},
  {x:2,y:0,z:0,name:"minecraft:water",states:{liquid_depth:0},layer:1},
 ]};
 const native=writeMcstructure(structure),reopened=await parseMcstructure(native.buffer);
 assert.equal(reopened.blocks.length,5);
 assert.equal(reopened.blocks.find(b=>b.x===0)?.layer,1);
 const portable=await convertTemplate(reopened,"portable"),roundtrip=await openTemplate(new File([portable.data],"layer.json"));
 assert.deepEqual(writeMcstructure(roundtrip),native);
 const grid=await structurePreviewGrid(roundtrip,0,0);
 assert.equal(grid.savedPositions,3);
 assert.equal(grid.occupied,4);
 for(const x of [0,1,2]){
  assert.equal(grid.palette[previewBlockAt(grid,x,0,0,true)].name,"minecraft:water");
  if(x<2)assert.equal(previewBlockAt(grid,x,0,0),0);
 }
 const mesh=await buildPreviewMesh(grid);
 assert(mesh.parts.some(part=>part.transparent));
 assert(mesh.parts.some(part=>!part.transparent));
});

function uniformPalette(name:string,states:Record<string,ReturnType<typeof tag>>={}){
 return new NbtWriter().root({name:tag(8,name),states:tag(10,states),version:tag(3,18168865)});
}
function twoLayers(y:number,primary:string,secondary:string){
 const a=uniformPalette(primary),b=uniformPalette(secondary,{liquid_depth:tag(3,0)});
 const result=new Uint8Array(5+a.length+b.length);
 result.set([9,2,y&255,0]);result.set(a,4);result[4+a.length]=0;result.set(b,5+a.length);
 return result;
}
test("a multi-part selection preserves all exact saved positions, both block layers and missing cells across negative chunk boundaries",async()=>{
 const bounds={minX:-17,maxX:79,minY:-16,maxY:-1,minZ:-1,maxZ:15};
 const cols:Column[]=[];
 for(const [x,z,primary,secondary] of [[-2,-1,"minecraft:air","minecraft:water"],[-1,0,"minecraft:stone","minecraft:water"],[0,0,"minecraft:gold_block","minecraft:water"],[4,0,"minecraft:stone","minecraft:water"]] as const){
  cols.push({x,z,records:[{x,z,y:-1,dimension:0,data:twoLayers(-1,primary,secondary)}],heights:new Int16Array(),colors:new Uint32Array(),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"});
 }
 const dim:WorldDimension={id:0,bounds,columns:cols,rejected:0,blockEntities:[]};
 const grid=await readPreviewGrid(dim,bounds);assert.equal(grid.step,1);
 const parts=await regionExportSections(dim,bounds);assert(parts.length>1);
 const seen=new Set<string>();let entries=0,saved=0;
 for(const part of parts){
  const file=writeMcstructure(await selectWorldStructure(dim,part));
  const parsed=await parseMcstructure(file.buffer);
  for(const b of parsed.blocks){
   const x=b.x+part.minX-bounds.minX,y=b.y+part.minY-bounds.minY,z=b.z+part.minZ-bounds.minZ;
   const key=x+"/"+y+"/"+z+"/"+b.layer;
   assert(!seen.has(key));seen.add(key);
   if(b.layer===0)saved++;
   const id=previewBlockAt(grid,x,y,z,b.layer===1);
   if(b.name==="minecraft:air")assert.equal(id,0);
   else{entries++;assert.equal(grid.palette[id].name,b.name);assert.deepEqual(grid.palette[id].states,b.states);}
  }
 }
 assert.equal(entries,grid.occupied);
 assert.equal(saved,grid.savedPositions);
 assert.equal(previewBlockAt(grid,41,0,6),0);
 assert.equal(previewBlockAt(grid,0,0,0,true)!==0,true);
});
