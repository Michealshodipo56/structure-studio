import {test} from "node:test";
import assert from "node:assert/strict";
import {beginPreview,visiblePreview,publishPreview,type PreviewDisplay} from "./preview-display";
import type {PreviewGrid} from "./preview-grid";
import type {PreviewMesh} from "./preview-mesh";

function display(source:object,offset:number,partial=false):PreviewDisplay{
 const size=[4,8,4] as const;
 const grid:PreviewGrid={size,cells:size,step:1,values:new Uint32Array(0),palette:[],occupied:128,savedPositions:128,unreadable:0,processed:1,total:1};
 const mesh:PreviewMesh={size,step:1,parts:[],faces:24};
 return {source,offset,grid,mesh,partial};
}
test("height changes retain the last actual geometry at its original offset until the new mesh publishes",()=>{
 const scope={},original={},next={};
 const old=display(original,0),updated=display(next,2);
 const status=publishPreview(beginPreview(undefined,original,scope),original,{message:"",display:old});
 const waiting=visiblePreview(status,next,scope);
 assert.equal(waiting.display,old);
 assert.equal(waiting.display?.offset,0);
 assert.notEqual(waiting.display?.source,waiting.source);
 const ready=publishPreview(waiting,next,{message:"",display:updated});
 assert.equal(ready.display,updated);
 assert.equal(ready.display?.offset,2);
});
test("out-of-order height requests cannot replace the newest display",()=>{
 const scope={},first={},second={},third={};
 let status=beginPreview(undefined,first,scope);
 status=publishPreview(status,first,{display:display(first,0)});
 status=beginPreview(status,second,scope);
 status=beginPreview(status,third,scope);
 const stale=publishPreview(status,second,{display:display(second,2),message:""});
 assert.equal(stale,status);
 const current=publishPreview(stale,third,{display:display(third,4),message:""});
 assert.equal(current.display?.offset,4);
});
test("a new selection never shows the previous selection mesh",()=>{
 const first={},next={},source={},nextSource={};
 const status=publishPreview(beginPreview(undefined,source,first),source,{display:display(source,3)});
 assert.equal(visiblePreview(status,nextSource,next).display,undefined);
 assert.equal(beginPreview(undefined,source,first).display,undefined);
});
