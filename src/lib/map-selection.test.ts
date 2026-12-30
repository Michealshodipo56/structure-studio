import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {selectionBounds,selectionProblem,clippedWorldBounds} from './map-selection';
import type {WorldDimension} from './world';
const dim:WorldDimension={id:0,bounds:{minX:-32,maxX:95,minZ:0,maxZ:127,minY:-64,maxY:191},columns:[{x:-1,z:0,records:[],heights:new Int16Array(256).fill(8),colors:new Uint32Array(256),topMin:8,topMax:8}],rejected:0,blockEntities:[]};
test('map selection normalizes reverse corners and clips to saved bounds',()=>{const b=selectionBounds(dim,{x:-12,z:12},{x:-99,z:0},dim.bounds);assert.deepEqual(b,{minX:-32,maxX:-12,minZ:0,maxZ:12,minY:0,maxY:16});assert.equal(selectionProblem(b,dim),null);});
test('selection validation rejects unordered and oversized bounds',()=>{assert.match(selectionProblem(dim.bounds,dim)!,/exceeds/);assert.match(selectionProblem({...dim.bounds,maxX:-33},dim)!,/ordered/);assert.match(selectionProblem({...dim.bounds,minY:1.5},dim)!,/whole-number/);});
test('height crop is inclusive, preserves X/Z and rejects out-of-range positions',()=>{const b={minX:-10,maxX:2,minZ:4,maxZ:6,minY:-10,maxY:20};assert.deepEqual(clippedWorldBounds(b,-3,5),{...b,minY:-3,maxY:5});assert.throws(()=>clippedWorldBounds(b,-11,5),/stay within/);assert.throws(()=>clippedWorldBounds(b,5,4),/stay within/);});
