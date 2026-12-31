import { NbtReader, tag, type NbtCompound } from "./nbt";
import { readTerrainDb, loadTerrain, clearTerrainCache, terrainIsDeferred, type SubchunkRecord, type TerrainSubchunk, type TerrainEntity, type ChunkEvidence } from "./leveldb";
import type { LocalWorldFiles } from "./world-files";
import {readWorldMetadata,type WorldMetadata} from "./world-metadata";
import {canPreviewEnd,emptyEnd} from "./world-dimensions";
import { indexOf, isAir, type BlockState, type Structure } from "./structure";
export type Bounds = { minX:number; maxX:number; minZ:number; maxZ:number; minY:number; maxY:number };
export type PaletteBlock = { name:string; states:BlockState; raw:NbtCompound };
type Storage = { indices:Uint16Array; palette:PaletteBlock[] };
export type Column = {x:number; z:number; records: TerrainSubchunk[]; heights:Int16Array; colors:Uint32Array; topMin:number; topMax:number; surfaceState?:"pending"|"ready"|"unreadable"; names?:string[];completeSurfaceVolume?:boolean};
export type WorldDimension = { id:number; bounds:Bounds; columns:Column[]; rejected:number; blockEntities:TerrainEntity[]; evidence?:ChunkEvidence[] };
export type World = { dimensions:WorldDimension[]; warnings:string[];metadata?:WorldMetadata };
const NO_SURFACE = -32768;
export const MAX_SELECTION = 524_288;
const slots = 4096;
/** A missing vertical record is not proof of air. End/Nether are non-negative;
 * the modern Overworld includes four negative-Y subchunks. */
export function completeSurfaceVolume(column: Pick<Column,"records">, levels: ReadonlySet<number>) {
  const dimension=column.records[0]?.dimension;
  const [minY,maxY]=dimension===1?[0,7]:dimension===2?[0,15]:[-4,19];
  for(let y=minY;y<=maxY;y++)if(!levels.has(y))return false;
  return true;
}
// Every unloaded column shares immutable zero-length arrays. Large world indexes
// must not allocate two separate typed-array backing stores per chunk.
const EMPTY_HEIGHTS=new Int16Array(0),EMPTY_COLORS=new Uint32Array(0);
export function unpackSubchunk(chunk: SubchunkRecord): Storage[] {
  const r = new NbtReader(chunk.data);
  const version = r.u8();
  if (version !== 1 && version !== 8 && version !== 9) throw new Error("Unsupported terrain subchunk version " + version);
  const layers = version === 1 ? 1 : r.u8();
  if (layers > 2) throw new Error("Unsupported terrain layer count: " + layers);
  if (version === 9) {
    const y = r.u8();
    if ((y > 127 ? y - 256 : y) !== chunk.y) throw new Error("Subchunk height does not match its database key");
  }
  const out: Storage[] = [];
  for (let layer = 0; layer < layers; layer++) {
    const header = r.u8(), bits = header >>> 1;
    if ((header & 1) || ![0,1,2,3,4,5,6,8,16].includes(bits)) throw new Error("Unsupported disk palette data");
    const indices = new Uint16Array(slots);
    if (bits) {
      const perWord = Math.floor(32 / bits), mask = 2 ** bits - 1;
      let i = 0;
      while (i < slots) {
        const word = r.read(3) as number;
        for (let j = 0; j < perWord && i < slots; j++, i++) indices[i] = (word >>> (j * bits)) & mask;
      }
    }
    const count = bits ? r.read(3) as number : 1;
    if (!count || count < 0 || count > Math.min(slots,2 ** bits)) throw new Error("Invalid terrain palette size");
    const palette: PaletteBlock[] = [];
    for (let i = 0; i < count; i++) {
      const raw = r.root().value, name = raw.name?.type === 8 ? String(raw.name.value) : "";
      if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/i.test(name)) throw new Error("Invalid terrain block identifier");
      const states: BlockState = Object.create(null);
      if (raw.states?.type === 10)
        for (const [key,state] of Object.entries(raw.states.value as NbtCompound)) {
          if ([1,2,3,8].includes(state.type)) states[key] = state.value as string | number;
        }
      palette.push({name,states,raw});
    }
    if (indices.some(i => i >= palette.length)) throw new Error("Terrain palette index is out of range");
    out.push({indices,palette});
  }
  if (r.at !== chunk.data.length) throw new Error("Unexpected trailing terrain data");
  return out;
}
export {blockColor as mapColor} from "./block-appearance";
import {blockColor as mapColor} from "./block-appearance";
const min = Math.min, max = Math.max;
// Surface decoding is independent of the database index. Arrays are allocated only
// when a column actually enters the visible tile queue, not for the entire save.
const surfaceJobs=new WeakMap<Column,Promise<void>>();
export function loadColumnSurface(column:Column):Promise<void>{
  if(column.surfaceState==="ready"||column.surfaceState==="unreadable")return Promise.resolve();
  const current=surfaceJobs.get(column);if(current)return current;
  const job=(async()=>{
    const heights=new Int16Array(256).fill(NO_SURFACE),colors=new Uint32Array(256),names=new Array<string>(256);
    let remaining=256,valid=0,topMin=Infinity,topMax=-Infinity;const levels=new Set<number>();
    for(const r of column.records){
      if(!remaining)break;
      try{
        const layers=unpackSubchunk(await loadTerrain(r));valid++;levels.add(r.y);
        const palettes=layers.map(l=>l.palette.map(state=>isAir(state.name)?0:mapColor(state.name)));
        for(let p=0;p<256;p++){
          if(heights[p]!==NO_SURFACE)continue;
          for(let y=15;y>=0;y--){
            const i=p*16+y,l=palettes[0]?.[layers[0].indices[i]]?0:1;
            const color=layers[l]&&palettes[l][layers[l].indices[i]];
            if(!color)continue;
            const h=r.y*16+y;colors[p]=color;heights[p]=h;names[p]=layers[l].palette[layers[l].indices[i]].name;
            topMin=min(topMin,h);topMax=max(topMax,h);remaining--;break;
          }
        }
      }catch{/* Keep unreadable records indexed; checkout reports missing data. */}
    }
    Object.assign(column,{heights,colors,names,topMin,topMax,surfaceState:valid?"ready":"unreadable",completeSurfaceVolume:completeSurfaceVolume(column,levels)});
  })().finally(()=>surfaceJobs.delete(column));
  surfaceJobs.set(column,job);return job;
}
export function releaseColumnSurface(column:Column){
  if(surfaceJobs.has(column)||column.surfaceState!=="ready")return;
  Object.assign(column,{heights:EMPTY_HEIGHTS,colors:EMPTY_COLORS,names:undefined,topMin:Infinity,topMax:-Infinity,surfaceState:"pending"});
}
export async function readWorld(files: LocalWorldFiles, progress?: (message:string)=>void,lazy=false,signal?:AbortSignal,progressive=false): Promise<World> {
  const info=await readWorldMetadata(files);signal?.throwIfAborted();
  let terrain:Awaited<ReturnType<typeof readTerrainDb>>;
  try{terrain=await readTerrainDb(files,progress,lazy,signal);}catch(error){
    const metadata=info.metadata;
    if(error instanceof Error&&error.message==="No saved Bedrock terrain subchunks found in this world."&&canPreviewEnd(metadata)){
      const x=Math.floor((metadata.spawn?.[0]??0)/16)*16,z=Math.floor((metadata.spawn?.[2]??0)/16)*16;
      return {dimensions:[{id:0,columns:[],bounds:{minX:x,maxX:x+15,minZ:z,maxZ:z+15,minY:-64,maxY:319},rejected:0,blockEntities:[],evidence:[]},emptyEnd()],warnings:["No stored terrain yet. The local seed map can still explore this world."],metadata};
    }
    throw error;
  }
  const {subchunks:records,blockEntities,evidence}=terrain, groups = new Map<number,Map<string,TerrainSubchunk[]>>();
  let columnCount=0;
  for (const record of records) {
    let columns = groups.get(record.dimension);
    if (!columns) { columns = new Map(); groups.set(record.dimension,columns); }
    const id = record.x + "/" + record.z;
    const items = columns.get(id);
    if (items) items.push(record); else {if(++columnCount>200_000)throw new Error("This world exceeds the 200,000 mapped chunk-column limit.");columns.set(id,[record]);}
  }
  records.length=0; // Column lists now own the record references.
  const dimensions: WorldDimension[] = [], warnings: string[] = [];
  for (const [id,group] of groups) {
    const dim: WorldDimension = {id,columns:[],rejected:0,blockEntities:blockEntities.filter(b=>b.dimension===id),evidence:evidence.filter(e=>e.dimension===id),bounds:{minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity,minY:Infinity,maxY:-Infinity}};
    let visited=0;
    for (const items of group.values()) {
      signal?.throwIfAborted();
      // Only the old eager path decodes all surfaces. Interactive imports return the index.
      if(++visited%(progressive?4096:20)===0){progress?.((progressive?"Indexing chunk locations ":"Mapping terrain ")+visited+" / "+group.size);await new Promise(resolve=>setTimeout(resolve,0));}
      items.sort((a,b)=>b.y-a.y);
      const {x,z}=items[0],b=dim.bounds;
      const column:Column={x,z,records:items,heights:EMPTY_HEIGHTS,colors:EMPTY_COLORS,topMin:Infinity,topMax:-Infinity,surfaceState:"pending"};
      if(!progressive){
        // Preserve eager validation on the legacy/test path.
        const readable:TerrainSubchunk[]=[];
        for(const r of items){try{if(!lazy)unpackSubchunk(await loadTerrain(r));readable.push(r);}catch{dim.rejected++;}}
        column.records=readable;if(!readable.length)continue;
        await loadColumnSurface(column);
        if(column.surfaceState==="unreadable"){dim.rejected++;continue;}
      }
      for(const r of column.records){b.minY=min(b.minY,r.y*16);b.maxY=max(b.maxY,r.y*16+15);}
      b.minX=min(b.minX,x*16);b.maxX=max(b.maxX,x*16+15);b.minZ=min(b.minZ,z*16);b.maxZ=max(b.maxZ,z*16+15);
      dim.columns.push(column);
    }
    if (dim.rejected) warnings.push("Dimension "+id+" contains unreadable terrain; exports do not fill missing positions.");
    if(dim.columns.length)dimensions.push(dim);
  }
  signal?.throwIfAborted();
  if(lazy){if(!progressive)clearTerrainCache((function*(){for(const d of dimensions)for(const c of d.columns)yield* c.records;})());warnings.push("Terrain is read locally on demand. Dark areas have no stored terrain records; Bedrock may omit untouched chunks even after visiting. Missing terrain can be previewed separately from the world seed when supported. Keep the original save unchanged while working.");}
  if(!dimensions.length)throw new Error("Terrain was found, but it uses unsupported subchunk encodings or is corrupt.");
  if(canPreviewEnd(info.metadata)&&!dimensions.some(d=>d.id===2))dimensions.push(emptyEnd(evidence.filter(e=>e.dimension===2)));
  if(info.warning)warnings.push(info.warning);
  return {dimensions:dimensions.sort((a,b)=>a.id-b.id),warnings,metadata:info.metadata};
}
/** Bounds are inclusive in world coordinates; absent data is never silently turned into air. */
export function selectStructure(dim: WorldDimension, box:Bounds): Structure {
  const {minX,maxX,minY,maxY,minZ,maxZ}=box, b=dim.bounds;
  const size = [maxX-minX+1,maxY-minY+1,maxZ-minZ+1] as const;
  if (!Object.values(box).every(Number.isSafeInteger) || size.some(n=>n<1) ||
      minX<b.minX || maxX>b.maxX || minZ<b.minZ || maxZ>b.maxZ || minY<b.minY || maxY>b.maxY)
    throw new Error("Select ordered integer coordinates inside the mapped world.");
  if (size[0] > 64 || size[1] > 256 || size[2] > 64 || size[0]*size[1]*size[2]>MAX_SELECTION)
    throw new Error("Select up to 64×256×64 blocks, at most 524,288 positions. Export larger builds in sections.");
  const blocks: Structure["blocks"] = [];
  const positionData:NbtCompound=Object.create(null);
  let covered = 0, droppedEntities=0;
  for (const col of dim.columns) {
    const sx=col.x*16, sz=col.z*16;
    if (sx>maxX || sx+15<minX || sz>maxZ || sz+15<minZ) continue;
    const x0=max(0,minX-sx), x1=min(15,maxX-sx), z0=max(0,minZ-sz), z1=min(15,maxZ-sz);
    for (const rec of col.records) {
      const y0=max(0,minY-rec.y*16), y1=min(15,maxY-rec.y*16);
      if (y0>y1) continue;
      if(!(rec.data instanceof Uint8Array))throw new Error("This indexed selection must be opened asynchronously.");
      const layers = unpackSubchunk({...rec,data:rec.data});
      covered += (x1-x0+1)*(y1-y0+1)*(z1-z0+1);
      for (let l=0;l<Math.max(1,layers.length);l++) {
        const layer = layers[l];
        for (let x=x0;x<=x1;x++) for (let z=z0;z<=z1;z++) for (let y=y0;y<=y1;y++) {
          const state=layer?.palette[layer.indices[x*256+z*16+y]];
          if (l===1 && (!state || isAir(state.name))) continue;
          blocks.push({x:sx+x-minX,y:rec.y*16+y-minY,z:sz+z-minZ,layer:l,name:state?.name??"minecraft:air",
            states:state?.states??{},rawPalette:state?.raw});
        }
      }
    }
  }
  if (!covered) throw new Error("This selection does not overlap saved terrain. Choose a colored area on the map.");
  const occupied=new Set(blocks.filter(b=>b.layer===0&&!isAir(b.name)).map(b=>indexOf(b.x,b.y,b.z,size)));
  for(const record of dim.blockEntities){
    const sx=record.x*16,sz=record.z*16;
    if(sx>maxX||sx+15<minX||sz>maxZ||sz+15<minZ)continue;
    if(!(record.data instanceof Uint8Array))throw new Error("This indexed selection must be opened asynchronously.");
    const reader=new NbtReader(record.data);
    try{
      while(reader.at<record.data.length){
        const data=reader.root().value;
        if(data.x?.type!==3||data.y?.type!==3||data.z?.type!==3){droppedEntities++;continue;}
        const x=Number(data.x.value),y=Number(data.y.value),z=Number(data.z.value);
        if(x<minX||x>maxX||y<minY||y>maxY||z<minZ||z>maxZ)continue;
        if(Math.floor(x/16)!==record.x||Math.floor(z/16)!==record.z){droppedEntities++;continue;}
        const i=indexOf(x-minX,y-minY,z-minZ,size);
        if(!occupied.has(i)||Object.hasOwn(positionData,i)){droppedEntities++;continue;}
        positionData[i]=tag(10,{block_entity_data:tag(10,data)});
      }
    }catch{droppedEntities++;}
  }
  const warnings = ["World extraction preserves terrain, the secondary block layer and readable block entities within the selection. It does not include mobs, players, biome data or scheduled ticks."];
  if(Object.keys(positionData).length)warnings.push("Some block entities depend on neighboring blocks. Include both halves of paired containers and test the result in Minecraft.");
  if(droppedEntities)warnings.push("Some block-entity data was unavailable or invalid and could not be included.");
  if (covered < size[0]*size[1]*size[2])
    warnings.push("Some positions have no readable saved terrain. Those positions are set to leave the destination unchanged, not replace it with air.");
  return {format:"mcstructure",size,blocks,warnings,origin:[minX,minY,minZ],positionData};
}

/** Load only the selected chunk columns and Y range from a large indexed save. */
export async function selectWorldStructure(dim:WorldDimension,box:Bounds,signal?:AbortSignal):Promise<Structure>{
  // Enforce the same bounds and export budget before doing any local I/O.
  const size=[box.maxX-box.minX+1,box.maxY-box.minY+1,box.maxZ-box.minZ+1];
  if(!Object.values(box).every(Number.isSafeInteger)||size.some(n=>n<1)||box.minX<dim.bounds.minX||box.maxX>dim.bounds.maxX||box.minY<dim.bounds.minY||box.maxY>dim.bounds.maxY||box.minZ<dim.bounds.minZ||box.maxZ>dim.bounds.maxZ)throw new Error("Select ordered integer coordinates inside the mapped world.");
  if(size[0]>64||size[1]>256||size[2]>64||size[0]*size[1]*size[2]>MAX_SELECTION)throw new Error("Selection exceeds the supported export size.");
  const overlaps=(r:{x:number;z:number})=>r.x*16<=box.maxX&&r.x*16+15>=box.minX&&r.z*16<=box.maxZ&&r.z*16+15>=box.minZ;
  const columns:Column[]=[],blockEntities:TerrainEntity[]=[];
  let rejected=0,processed=0;
  for(const column of dim.columns){
    signal?.throwIfAborted();
    if(!overlaps(column))continue;
    const records:SubchunkRecord[]=[];
    for(const record of column.records){
      if(record.y*16>box.maxY||record.y*16+15<box.minY)continue;
      signal?.throwIfAborted();
      try{const loaded=await loadTerrain(record);unpackSubchunk(loaded);records.push(loaded);}
      catch{rejected++;}
      if(++processed%64===0)await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    columns.push({...column,records});
  }
  for(const e of dim.blockEntities){
    signal?.throwIfAborted();
    if(!overlaps(e))continue;
    try{blockEntities.push(await loadTerrain(e));}catch{rejected++;}
  }
  signal?.throwIfAborted();
  const result=selectStructure({...dim,columns,blockEntities},box);
  if(rejected)result.warnings.push(rejected+" selected records could not be read; missing positions are not replaced with air.");
  return result;
}
