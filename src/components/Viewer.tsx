"use client";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Grid, PerspectiveCamera } from "@react-three/drei";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { isAir, type Structure } from "@/lib/structure";
import {blockColor} from "@/lib/block-appearance";
export type HeightRange=readonly [number,number];
function materialTextures(name:string){
 const base=new THREE.Color(blockColor(name));const n=name.toLowerCase();const textures:THREE.CanvasTexture[]=[];
 const glass=/glass/.test(n),water=/water/.test(n),grass=/grass(_block)?$/.test(n),logs=/log|stem/.test(n),wood=/planks|wood/.test(n),bricks=/brick|cobble/.test(n);
 function texture(face:'side'|'top'|'bottom'){
  const c=document.createElement('canvas');c.width=c.height=16;const ctx=c.getContext('2d')!;
  const seed=[...n].reduce((a,v)=>Math.imul(a,31)+v.charCodeAt(0)|0,0);const color=base.clone();if(grass&&face!=='top')color.setHex(0x896442);if(logs&&face==='top')color.offsetHSL(0,.02,.15);
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){const noise=(((Math.imul(x+seed,0x45d9f3b)^Math.imul(y+41,0x119de1f3))>>>0)%27)/100-.12;let shade=1+noise;
   if(wood&&y%4===0)shade*=.75;if(wood&&y%4===1)shade*=1.10;
   if(logs&&face==='side'&&x%4===0)shade*=.68;if(logs&&face==='top'&&(Math.max(Math.abs(x-7.5),Math.abs(y-7.5))|0)%3===0)shade*=.70;
   if(bricks&&((y%4===0)||((x+(Math.floor(y/4)%2)*4)%8===0)))shade*=.72;
   if(grass&&face==='side'&&y<3){const g=new THREE.Color(0x659c48).multiplyScalar(shade);ctx.fillStyle='#'+g.getHexString();}else ctx.fillStyle='#'+color.clone().multiplyScalar(shade).getHexString();ctx.fillRect(x,y,1,1);
  }
  if(glass){ctx.clearRect(2,2,12,12);ctx.fillStyle='#e7f6fb';ctx.fillRect(3,3,1,4);ctx.fillRect(4,3,4,1);}
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.NearestFilter;t.minFilter=THREE.NearestMipmapNearestFilter;t.generateMipmaps=true;textures.push(t);return t;
 }
 const side=texture('side'),top=grass||logs?texture('top'):side,bottom=grass?texture('bottom'):side;
 const create=(map:THREE.CanvasTexture)=>new THREE.MeshLambertMaterial({map,transparent:glass||water,opacity:water?.72:1,alphaTest:glass?.45:0,depthWrite:!water});
 const sm=create(side),tm=top===side?sm:create(top),bm=bottom===side?sm:create(bottom);return {m:[sm,sm,tm,bm,sm,sm],dispose:()=>{textures.forEach(t=>t.dispose());new Set([sm,tm,bm]).forEach(m=>m.dispose());}};
}
export default function Viewer({structure,layer,range,grid=true}:{structure:Structure,layer?:number|null;range?:HeightRange;grid?:boolean}) {
 const [sx,sy,sz]=structure.size;const low=layer!=null?layer:range?.[0]??0,high=layer!=null?layer:range?.[1]??sy-1;
 const groups=useMemo(()=>{
  const m=new Map<string,number[][]>();const solid=new Uint8Array(sx*sy*sz);const index=(x:number,y:number,z:number)=>(x*sy+y)*sz+z;
  const opaque=(name:string)=>/(?:stone|cobblestone|dirt|grass_block|planks|bedrock|gravel|andesite|granite|diorite|deepslate|netherrack|end_stone|sand|concrete|stone_bricks|terracotta|wool)$/.test(name);
  for(const b of structure.blocks)if(b.y>=low&&b.y<=high&&b.layer===0&&opaque(b.name))solid[index(b.x,b.y,b.z)]=1;
  const occupied=(x:number,y:number,z:number)=>x>=0&&x<sx&&y>=low&&y<=high&&z>=0&&z<sz&&solid[index(x,y,z)]!==0;
  for(const b of structure.blocks){if(isAir(b.name)||b.y<low||b.y>high)continue;if(occupied(b.x,b.y,b.z)&&b.layer!==0)continue;if(b.layer===0&&opaque(b.name)&&occupied(b.x-1,b.y,b.z)&&occupied(b.x+1,b.y,b.z)&&occupied(b.x,b.y-1,b.z)&&occupied(b.x,b.y+1,b.z)&&occupied(b.x,b.y,b.z-1)&&occupied(b.x,b.y,b.z+1))continue;
   const list=m.get(b.name)??[];if(!m.has(b.name))m.set(b.name,list);list.push([b.x-sx/2+.5,b.y-sy/2+.5,b.z-sz/2+.5]);}
  return [...m.entries()];
 },[structure,low,high,sx,sy,sz]);
 const distance=Math.max(sx,sy,sz)*1.5+5;
 return <Canvas frameloop="demand" fallback={<p className="viewer-loading">3D needs WebGL. You can still inspect dimensions and download the structure.</p>} dpr={[1,1.5]} gl={{antialias:true,powerPreference:'high-performance'}} style={{width:'100%',height:'100%'}}>
  <color attach="background" args={['#9ed0ed']}/><ambientLight intensity={1.6}/><directionalLight position={[12,22,8]} intensity={2.2}/><directionalLight position={[-12,10,-8]} intensity={.6}/>
  <PerspectiveCamera makeDefault position={[distance*.85,distance*.7,distance]} fov={44} near={.1} far={Math.max(2000,distance*8)}/>
  {groups.map(([name,positions])=><InstancedBlocks key={name} positions={positions} name={name}/>)}
  {grid&&<Grid position={[0,low-sy/2-.05,0]} args={[Math.max(sx,20),Math.max(sz,20)]} cellColor="#739eaf" sectionColor="#678d9e" fadeDistance={distance*2.5} infiniteGrid/>}
  <OrbitControls makeDefault enableDamping minDistance={1} maxDistance={distance*7}/>
 </Canvas>;
}
function InstancedBlocks({positions,name}:{positions:number[][];name:string}){
 const mesh=useRef<THREE.InstancedMesh>(null);const mat=useMemo(()=>materialTextures(name),[name]);useEffect(()=>()=>mat.dispose(),[mat]);
 useLayoutEffect(()=>{if(!mesh.current)return;const matrix=new THREE.Matrix4();positions.forEach((p,i)=>mesh.current!.setMatrixAt(i,matrix.makeTranslation(p[0],p[1],p[2])));mesh.current.instanceMatrix.needsUpdate=true;mesh.current.computeBoundingSphere();},[positions]);
 return <instancedMesh key={positions.length} ref={mesh} args={[undefined,mat.m,positions.length]} frustumCulled={false}><boxGeometry args={[1,1,1]}/></instancedMesh>;
}
