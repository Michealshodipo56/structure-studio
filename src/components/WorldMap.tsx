"use client";

import {useEffect,useRef,useState} from "react";
import type {PointerEvent} from "react";
import type {Bounds,WorldDimension} from "@/lib/world";

const W=800,H=520;
type Point={x:number;z:number};
type View={x:number;z:number;scale:number};
function center(dim:WorldDimension):View{
  const b=dim.bounds;
  return {x:(b.minX+b.maxX+1)/2,z:(b.minZ+b.maxZ+1)/2,scale:Math.min(16,(W-28)/(b.maxX-b.minX+1),(H-28)/(b.maxZ-b.minZ+1))};
}
export default function WorldMap({dimension,box,onBox}:{dimension:WorldDimension;box:Bounds;onBox:(box:Bounds)=>void}){
  const cv=useRef<HTMLCanvasElement>(null);
  const [view,setView]=useState(()=>center(dimension)),[anchor,setAnchor]=useState<Point|null>(null),
    [hover,setHover]=useState<Point|null>(null),[mode,setMode]=useState<"select"|"pan">("select");
  const drag=useRef<{x:number;y:number;view:View}|null>(null);
  const b=dimension.bounds;
  const tiles=useRef(new Map<WorldDimension["columns"][number],HTMLCanvasElement>());
  useEffect(()=>{setView(center(dimension));setAnchor(null);setHover(null);tiles.current.clear();},[dimension]);
  function tile(c:WorldDimension["columns"][number]){
    const cached=tiles.current.get(c);
    if(cached)return cached;
    const canvas=document.createElement("canvas");canvas.width=canvas.height=16;
    const context=canvas.getContext("2d");
    if(context){
      const pixels=context.createImageData(16,16);
      for(let z=0;z<16;z++)for(let x=0;x<16;x++){
        const index=x*16+z,color=c.colors[index];
        if(!color)continue;
        const offset=(z*16+x)*4,shade=Math.max(.7,Math.min(1.27,1+(c.heights[index]-64)*.003));
        pixels.data[offset]=(color>>16&255)*shade; pixels.data[offset+1]=(color>>8&255)*shade;
        pixels.data[offset+2]=(color&255)*shade; pixels.data[offset+3]=255;
      }
      context.putImageData(pixels,0,0);
    }
    if(tiles.current.size>=512)tiles.current.delete(tiles.current.keys().next().value!);
    tiles.current.set(c,canvas);
    return canvas;
  }
  useEffect(()=>{
    const ctx=cv.current?.getContext("2d"); if(!ctx)return;
    ctx.fillStyle="#0d1720";ctx.fillRect(0,0,W,H);
    const {scale,x,z}=view, px=(vx:number)=>(vx-x)*scale+W/2, py=(vz:number)=>(vz-z)*scale+H/2;
    ctx.imageSmoothingEnabled=false;
    for(const column of dimension.columns){
      const left=px(column.x*16),top=py(column.z*16),d=16*scale;
      if(left>W||top>H||left+d<0||top+d<0)continue;
      if(scale<0.5){
        const color=column.colors[136]||column.colors.find(Boolean);
        if(!color)continue;
        ctx.fillStyle="#"+color.toString(16).padStart(6,"0");
        ctx.fillRect(left,top,Math.max(1,d),Math.max(1,d));
      }else ctx.drawImage(tile(column),left,top,d,d);
    }
    const r=anchor&&hover ? {minX:Math.min(anchor.x,hover.x),maxX:Math.max(anchor.x,hover.x),minZ:Math.min(anchor.z,hover.z),maxZ:Math.max(anchor.z,hover.z)}:box;
    ctx.fillStyle="#c7ec8b45";ctx.strokeStyle="#d2ff9b";ctx.lineWidth=2;
    const left=px(r.minX),top=py(r.minZ),width=(r.maxX-r.minX+1)*scale,height=(r.maxZ-r.minZ+1)*scale;
    if(width>0&&height>0){ctx.fillRect(left,top,width,height);ctx.strokeRect(left,top,width,height);}
    if(anchor&&!hover){ctx.fillStyle="#d2ff9b";ctx.fillRect(px(anchor.x),py(anchor.z),Math.max(3,scale),Math.max(3,scale));}
  },[view,dimension,box,anchor,hover]);
  function relative(e:PointerEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height};
  }
  function coordinate(e:PointerEvent<HTMLCanvasElement>){
    const p=relative(e);
    return {x:Math.max(b.minX,Math.min(b.maxX,Math.floor((p.x-W/2)/view.scale+view.x))),
      z:Math.max(b.minZ,Math.min(b.maxZ,Math.floor((p.y-H/2)/view.scale+view.z)))};
  }
  function corner(e:PointerEvent<HTMLCanvasElement>){
    if(mode==="pan"){const p=relative(e);drag.current={...p,view};e.currentTarget.setPointerCapture(e.pointerId);return;}
    const point=coordinate(e);
    if(!anchor){setAnchor(point);setHover(null);return;}
    const next={...box,minX:Math.min(point.x,anchor.x),maxX:Math.max(point.x,anchor.x),minZ:Math.min(point.z,anchor.z),maxZ:Math.max(point.z,anchor.z)};
    let floor=Infinity,ceiling=-Infinity;
    for(const c of dimension.columns) if(c.x*16<=next.maxX&&c.x*16+15>=next.minX&&c.z*16<=next.maxZ&&c.z*16+15>=next.minZ){
      for(let x=Math.max(0,next.minX-c.x*16);x<=Math.min(15,next.maxX-c.x*16);x++)for(let z=Math.max(0,next.minZ-c.z*16);z<=Math.min(15,next.maxZ-c.z*16);z++){
        const height=c.heights[x*16+z];if(height!==-32768){floor=Math.min(floor,height);ceiling=Math.max(ceiling,height);}
      }
    }
    if(Number.isFinite(floor)){next.minY=Math.max(b.minY,ceiling-247,floor-8);next.maxY=Math.min(b.maxY,ceiling+8);}
    onBox(next);setAnchor(null);setHover(null);
  }
  function move(e:PointerEvent<HTMLCanvasElement>){
    if(drag.current){const p=relative(e),s=drag.current;setView({...s.view,x:s.view.x+(s.x-p.x)/s.view.scale,z:s.view.z+(s.y-p.y)/s.view.scale});}
    else if(anchor&&e.pointerType==="mouse")setHover(coordinate(e));
  }
  return <div className="map-panel">
    <div className="map-toolbar" aria-label="Map tools">
      <button aria-pressed={mode==="select"} onClick={()=>setMode("select")}>Select area</button>
      <button aria-pressed={mode==="pan"} onClick={()=>setMode("pan")}>Pan map</button>
      <button aria-label="Zoom in" onClick={()=>setView(v=>({...v,scale:Math.min(48,v.scale*1.6)}))}>＋</button>
      <button aria-label="Zoom out" onClick={()=>setView(v=>({...v,scale:Math.max(center(dimension).scale/2,v.scale/1.6)}))}>−</button>
      <button onClick={()=>{setView(center(dimension));setAnchor(null);setHover(null);}}>Fit world</button>
    </div>
    <canvas ref={cv} width={W} height={H} aria-label="Top-down map of saved terrain. Numeric selection controls follow the map."
      data-map-mode={mode} onPointerDown={corner} onPointerMove={move} onPointerUp={()=>drag.current=null}
      onPointerCancel={()=>drag.current=null} onLostPointerCapture={()=>drag.current=null}/>
    <p role="status">{mode==="pan"?"Drag to pan.":anchor?"Tap the opposite corner.":"Tap two opposite corners, or enter exact coordinates below."} Map axes: right = +X, down = +Z.</p>
  </div>;
}
