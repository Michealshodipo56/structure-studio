import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {selectionBounds,selectionProblem,clippedWorldBounds} from './map-selection';
import type {WorldDimension} from './world';
const dim:WorldDimension={id:0,bounds:{minX:-32,maxX:95,minZ:0,maxZ:127,minY:-64,maxY:191},columns:[{x:-1,z:0,records:[],heights:new Int16Array(256).fill(8),colors:new Uint32Array(256),topMin:8,topMax:8}],rejected:0,blockEntities:[]};
test('map selection normalizes reverse corners and clips to saved bounds',()=>{const b=selectionBounds(dim,{x:-12,z:12},{x:-99,z:0},dim.bounds);assert.deepEqual(b,{minX:-32,maxX:-12,minZ:0,maxZ:12,minY:0,maxY:16});assert.equal(selectionProblem(b,dim),null);});
test('selection validation rejects unordered and oversized bounds',()=>{assert.match(selectionProblem(dim.bounds,dim)!,/exceeds/);assert.match(selectionProblem({...dim.bounds,maxX:-33},dim)!,/ordered/);assert.match(selectionProblem({...dim.bounds,minY:1.5},dim)!,/whole-number/);});
test('height crop is inclusive, preserves X/Z and rejects out-of-range positions',()=>{const b={minX:-10,maxX:2,minZ:4,maxZ:6,minY:-10,maxY:20};assert.deepEqual(clippedWorldBounds(b,-3,5),{...b,minY:-3,maxY:5});assert.throws(()=>clippedWorldBounds(b,-11,5),/stay within/);assert.throws(()=>clippedWorldBounds(b,5,4),/stay within/);});

test('oversized checkout partitions only saved terrain into valid nonoverlapping export sections',async()=>{
 const {selectionSections}=await import('./map-selection');
 const record=(x:number,z:number,y:number)=>({x,z,y,dimension:0,data:new Uint8Array()});
 const columns=Array.from({length:6},(_,i)=>({x:i-2,z:0,heights:new Int16Array(0),colors:new Uint32Array(0),topMin:Infinity,topMax:-Infinity,surfaceState:"pending" as const,records:[record(i-2,0,0),record(i-2,0,8)]}));
 const world={...dim,columns};const box={minX:-32,maxX:63,minZ:0,maxZ:15,minY:0,maxY:143};
 assert(selectionProblem(box,world));assert.equal(selectionProblem(box,world,true),null);
 const parts=selectionSections(world,box);
 assert.equal(parts.length,4);assert(parts.every(p=>selectionProblem(p,world)===null));
 assert.deepEqual(parts.map(p=>[p.minX,p.maxX,p.minY,p.maxY]),[[-32,31,0,127],[-32,31,128,143],[32,63,0,127],[32,63,128,143]]);
 const empty=selectionSections(world,{...box,minZ:16,maxZ:127});assert.deepEqual(empty,[]);
 const auto=selectionBounds(world,{x:-31,z:0},{x:-30,z:1},dim.bounds);
 assert.deepEqual([auto.minY,auto.maxY],[0,143]);
});

test('automatic selection preserves full stored building height even after its roof has loaded',async()=>{
 const {refineSelectionBounds}=await import('./map-selection');
 const records=[20,-4].map(y=>({x:0,z:0,y,dimension:0,data:new Uint8Array()}));
 const tall:WorldDimension={...dim,bounds:{minX:0,maxX:15,minZ:0,maxZ:15,minY:-64,maxY:335},columns:[{x:0,z:0,records,heights:new Int16Array(256).fill(320),colors:new Uint32Array(256),topMin:320,topMax:320,surfaceState:"ready"}]};
 const selected=selectionBounds(tall,{x:2,z:3},{x:8,z:9},tall.bounds);
 assert.deepEqual([selected.minY,selected.maxY],[-64,335]);
 assert.deepEqual(await refineSelectionBounds(tall,selected),selected);
});
