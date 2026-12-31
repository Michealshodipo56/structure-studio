import { loadTerrain } from "./leveldb";
import { completeSurfaceVolume, unpackSubchunk, type Column } from "./world";
import { blockColor } from "./block-appearance";
import { isAir } from "./structure";

/** Four-by-four real surface samples for distant maps; never synthesize terrain. */
export const OVERVIEW_RESOLUTION=4;
export type OverviewTile={colors:Uint32Array;unreadable:boolean;completeSurfaceVolume?:boolean};
const tiles=new WeakMap<Column,OverviewTile>();
const pending=new WeakMap<Column,Promise<OverviewTile>>();
const sample=(n:number)=>n*4+2;
const index=(x:number,z:number)=>z*4+x;
export function cachedOverview(column:Column):OverviewTile|undefined {
 const old=tiles.get(column);if(old)return old;
 if(column.surfaceState==="unreadable"){const tile={colors:new Uint32Array(16),unreadable:true};tiles.set(column,tile);return tile;}
 if(column.colors.length===256){
  const colors=new Uint32Array(16);
  for(let z=0;z<4;z++)for(let x=0;x<4;x++)colors[index(x,z)]=column.colors[sample(x)*16+sample(z)];
  const tile={colors,unreadable:false,completeSurfaceVolume:column.completeSurfaceVolume};tiles.set(column,tile);return tile;
 }
 return undefined;
}
export async function loadColumnOverview(column:Column):Promise<OverviewTile>{
 const cached=cachedOverview(column);if(cached)return cached;
 const existing=pending.get(column);if(existing)return existing;
 const job=(async()=>{
  const colors=new Uint32Array(16);let remaining=16,valid=0;const levels=new Set<number>();
  // Records are indexed highest-Y first. Stop once every sampled X/Z has a
  // real non-air surface; no full 256-cell heights/names are allocated.
  for(const record of column.records){
   if(!remaining)break;
   try {
    const layers=unpackSubchunk(await loadTerrain(record));valid++;levels.add(record.y);
    const palettes=layers.map(layer=>layer.palette.map(block=>isAir(block.name)?0:blockColor(block.name)));
    for(let z=0;z<4;z++)for(let x=0;x<4;x++){
     const output=index(x,z);if(colors[output])continue;
     const p=sample(x)*256+sample(z)*16;
     for(let y=15;y>=0;y--){
      const i=p+y,color=(layers[0]&&palettes[0][layers[0].indices[i]])||(layers[1]&&palettes[1][layers[1].indices[i]])||0;
      if(color){colors[output]=color;remaining--;break;}
     }
    }
   }catch{/* A corrupt/unsupported record does not get invented colors. */}
  }
  const tile={colors,unreadable:valid===0,completeSurfaceVolume:completeSurfaceVolume(column,levels)};tiles.set(column,tile);return tile;
 })().finally(()=>pending.delete(column));
 pending.set(column,job);return job;
}

/** A zero sample is transparent only when terrain is uncertain and an opted-in
 * seed estimate can be drawn beneath it. Explicit saved void remains void. */
export function overviewPaintColor(tile: OverviewTile|undefined,i:number,dimension:number,showEstimate:boolean):number{
 if(tile?.unreadable)return 0x825644;
 if(tile?.colors[i])return tile.colors[i];
 if(showEstimate&&(!tile||!tile.completeSurfaceVolume))return 0;
 return dimension===2?0x211c30:tile?0x364e40:0x52694b;
}
