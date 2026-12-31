import {ENGINE_VERSION,terrainAvailability,type TerrainBatch} from "./seed-terrain";
import type {WorldMetadata} from "./world-metadata";
import {unpackSubchunk,type Bounds,type WorldDimension,type Column} from "./world";
import type {SubchunkRecord} from "./leveldb";
const key=(x:number,z:number)=>x+"/"+z;
const MAX_GENERATED_COLUMNS=64;
const caches=new WeakMap<WorldDimension,{seed:string;columns:Map<string,Column>}>();
export function generatedSelectionDimension(dim:WorldDimension,metadata:WorldMetadata|undefined,enabled:boolean):WorldDimension{
 if(!enabled||!terrainAvailability(metadata,dim.id).available)return dim;
 // The real stored bounds remain the camera's fit target. Only selection can
 // extend into the finite legal engine-coordinate range of an infinite world.
 const limit=1874980*16-1;
 return {...dim,bounds:{minX:Math.min(-limit,dim.bounds.minX),maxX:Math.max(limit,dim.bounds.maxX),minZ:Math.min(-limit,dim.bounds.minZ),maxZ:Math.max(limit,dim.bounds.maxZ),minY:Math.min(dim.id===2?0:-64,dim.bounds.minY),maxY:Math.max(dim.id===2?255:319,dim.bounds.maxY)}};
}
export function planNativeVolume(dim:WorldDimension,box:Bounds,hasCached:(x:number,z:number)=>boolean=()=>false){
 const saved=new Set(dim.columns.map(c=>key(c.x,c.z))),known=new Set((dim.evidence??[]).filter(e=>e.tags.length||e.deletedSubchunks).map(e=>key(e.x,e.z)));
 const batches:TerrainBatch[]=[],wanted=new Set<string>();let tooWide=false;
 const x0=Math.floor(box.minX/16),x1=Math.floor(box.maxX/16),z0=Math.floor(box.minZ/16),z1=Math.floor(box.maxZ/16);
 // Avoid iterating a planet-sized rectangle if a user manually enters bounds.
 if((x1-x0+1)*(z1-z0+1)>200_000)return {wanted,batches,tooWide:true};
 for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
  const k=key(x,z);if(saved.has(k)||known.has(k))continue;
  wanted.add(k);if(wanted.size>MAX_GENERATED_COLUMNS){tooWide=true;return {wanted,batches:[],tooWide};}
 }
 const groups=new Map<string,TerrainBatch>();
 for(const k of wanted){const [x,z]=k.split("/").map(Number);if(hasCached(x,z))continue;
  const group=key(Math.floor(x/4),Math.floor(z/4)),b=groups.get(group);
  if(!b)groups.set(group,{x,z,w:1,d:1,n:4});
  else{const right=Math.max(b.x+b.w-1,x),bottom=Math.max(b.z+b.d-1,z);b.x=Math.min(b.x,x);b.z=Math.min(b.z,z);b.w=right-b.x+1;b.d=bottom-b.z+1;}
 }
 return {wanted,batches:[...groups.values()],tooWide};
}
export function decodeNativeVolume(value:unknown,batch:TerrainBatch,expectedDimension=0):Column[]{
 if(!value||typeof value!=="object")throw Error("Invalid generated block response");
 const v=value as {source?:string;version?:string;records?:unknown[]};
 if(v.source!=="bedrock-generated-blocks"||v.version!==ENGINE_VERSION||!Array.isArray(v.records)||v.records.length>batch.w*batch.d*24)throw Error("Invalid native chunk data");
 const groups=new Map<string,Column>(),unique=new Set<string>();let bytes=0;
 for(const item of v.records){
  if(!item||typeof item!=="object")throw Error("Invalid generated subchunk");
  const {x,z,y,dimension,data}=item as {x?:number;z?:number;y?:number;dimension?:number;data?:unknown};
  if(!Number.isSafeInteger(x)||!Number.isSafeInteger(z)||!Number.isSafeInteger(y)||dimension!==expectedDimension||x!<batch.x||x!>=batch.x+batch.w||z!<batch.z||z!>=batch.z+batch.d||y!<(expectedDimension===2?0:-4)||y!>(expectedDimension===2?15:19)||typeof data!=="string"||data.length>512*1024)throw Error("Generated record outside requested chunk");
  const raw=Uint8Array.from(atob(data),c=>c.charCodeAt(0));bytes+=raw.length;if(bytes>2*1024*1024)throw Error("Generated chunk payload too large");
  const k=key(x!,z!),id=k+"/"+y;if(unique.has(id))throw Error("Duplicate generated subchunk");unique.add(id);
  const record:SubchunkRecord={x:x!,z:z!,y:y!,dimension:expectedDimension,data:raw};unpackSubchunk(record);
  let column=groups.get(k);if(!column){column={x:x!,z:z!,records:[],heights:new Int16Array(0),colors:new Uint32Array(0),topMin:Infinity,topMax:-Infinity,surfaceState:"pending"};groups.set(k,column);}column.records.push(record);
 }
 if(groups.size!==batch.w*batch.d)throw Error("Incomplete generated chunk batch");
 for(const c of groups.values())c.records.sort((a,b)=>b.y-a.y);
 return [...groups.values()];
}
/** Original record columns always win. Metadata-only and unsupported chunks
 * remain missing, not replaced by a fabricated reproduction of a saved build. */
export async function fillNativeVolume(dim:WorldDimension,box:Bounds,metadata:WorldMetadata,signal:AbortSignal,progress:(message:string)=>void){
 const seed=metadata.seed!,old=caches.get(dim),cache=old?.seed===seed?old.columns:new Map<string,Column>();
 if(old?.seed!==seed)caches.set(dim,{seed,columns:cache});
 const plan=planNativeVolume(dim,box,(x,z)=>cache.has(key(x,z)));
 if(plan.tooWide)throw Error("This selection contains more than 64 unexplored chunks. Select a smaller unexplored region for native 3D generation; saved builds have no such extra limit.");
 let complete=[...plan.wanted].filter(k=>cache.has(k)).length;
 const wait=(ms:number)=>new Promise<void>((resolve,reject)=>{signal.throwIfAborted();const abort=()=>{clearTimeout(timer);reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},ms);signal.addEventListener("abort",abort,{once:true});});
 for(const batch of plan.batches){
  signal.throwIfAborted();progress("Generating native 3D terrain · "+complete+" / "+plan.wanted.size+" chunks");
  let result:unknown;
  for(let attempt=0;;attempt++){
   const response=await fetch("/api/terrain",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:"blocks",seed,version:ENGINE_VERSION,dimension:dim.id,...batch}),signal});
   if(response.status===429&&attempt<3){progress("Terrain engine busy · retrying automatically");await wait(Math.max(5000,Math.min(60000,(Number(response.headers.get("Retry-After"))||15)*1000)));continue;}
   if(!response.ok)throw Error("Native terrain generation failed ("+response.status+"). Your saved blocks remain unchanged.");
   result=await response.json();break;
  }
  for(const c of decodeNativeVolume(result,batch,dim.id)){const k=key(c.x,c.z);if(plan.wanted.has(k)&&!cache.has(k)){cache.set(k,c);complete++;}}
 }
 const added=[...plan.wanted].flatMap(k=>{const c=cache.get(k);return c?[c]:[]});
 // Keep recent generated columns bounded across selections. The returned preview
 // retains its own references until the user closes it.
 while(cache.size>128)cache.delete(cache.keys().next().value!);
 return {columns:added,dimension:generatedSelectionDimension(dim,metadata,true),approximate:terrainAvailability(metadata,dim.id).approximate};
}
