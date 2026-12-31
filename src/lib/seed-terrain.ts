import type {WorldMetadata} from "./world-metadata";
export const ENGINE_VERSION="1.26.60.6";
export type TerrainRequest={seed:string;version:string;dimension?:0|2;x:number;z:number;w:number;d:number;n:4|16};
export type SurfaceSample=[string,number];
export type TerrainTile={x:number;z:number;n:4|16;rows:SurfaceSample[][]};
export function supportedTerrain(metadata:WorldMetadata|undefined,dimension:number){
 if(!metadata?.seed||(dimension!==0&&dimension!==2)||metadata.generator!=="infinite"||metadata.experimentsEnabled||metadata.behaviorPacks==="present")return false;
 const v=metadata.version?.join(".")??metadata.baseGameVersion??"";
 return /^(?:1\.)?26\.60(?:\.|$)/.test(v);
}
export function validateTerrainRequest(value:unknown):TerrainRequest{
 if(!value||typeof value!=="object")throw Error("Invalid terrain request");
 const {seed,version,dimension,x,z,w,d,n}=value as TerrainRequest;
 if(typeof seed!=="string"||!/^(-?)(0|[1-9][0-9]{0,18})$/.test(seed)||BigInt(seed)<-(BigInt(2)**BigInt(63))||BigInt(seed)>=BigInt(2)**BigInt(63)||seed==="0")throw Error("Unsupported seed");
 if((dimension!==undefined&&dimension!==0&&dimension!==2)||version!==ENGINE_VERSION||![x,z,w,d,n].every(Number.isSafeInteger)||w<1||d<1||w>8||d>8||!(n===4||n===16)||w*d*n*n>4096||Math.abs(x)>1874990||Math.abs(z)>1874990||Math.abs(x+w)>1874990||Math.abs(z+d)>1874990)throw Error("Invalid terrain bounds or engine version");
 return {seed,version,...(dimension===undefined?{}:{dimension}),x,z,w,d,n};
}

/** Exact engine match is preferred. Older/custom worlds can explicitly show
 * vanilla seed terrain as a preview, without replacing any saved block. */
export function terrainAvailability(metadata:WorldMetadata|undefined,dimension:number):{available:boolean;approximate:boolean;reason:string}{
 if(dimension!==0&&dimension!==2)return {available:false,approximate:false,reason:"Seed generation currently supports the Overworld and the End."};
 if(!metadata?.seed)return {available:false,approximate:false,reason:"Seed is missing. Choose level.dat from this same world."};
 if(metadata.seed==="0")return {available:false,approximate:false,reason:"Seed 0 cannot yet be reproduced reliably by this engine."};
 if(metadata.generator==="flat"||metadata.generator==="legacy")return {available:false,approximate:false,reason:"This world uses a flat or legacy generator, not infinite terrain."};
 const exact=supportedTerrain(metadata,dimension);
 return {available:true,approximate:!exact,reason:exact?"Real Bedrock 26.60 terrain from the world seed.":"Vanilla 26.60 preview. Older versions, experiments or packs may produce different terrain."};
}

export type ChunkViewport={x:number;z:number;scale:number;width:number;height:number};
export type TerrainBatch={x:number;z:number;w:number;d:number;n:4|16};
export const MAX_VISIBLE_GENERATION_CHUNKS=30_000;
/** Plan only actual missing columns. Never generate a whole infinite map or
 * expand a single sample into invented neighboring terrain. */
export function planTerrainBatches(view:ChunkViewport,hasSaved:(x:number,z:number)=>boolean,hasGenerated:(x:number,z:number,n:number)=>boolean,resolution?:4|16){
 const {x,z,scale,width,height}=view;
 if(!Number.isFinite(scale)||scale<=0||width<=0||height<=0)return {tooWide:true,remaining:0,batches:[] as TerrainBatch[]};
 const n=resolution??(scale>=2?16:4),group=n===16?4:8;
 const lx=Math.floor((x-width/(2*scale))/16),rx=Math.floor((x+width/(2*scale))/16),lz=Math.floor((z-height/(2*scale))/16),rz=Math.floor((z+height/(2*scale))/16);
 if((rx-lx+1)*(rz-lz+1)>MAX_VISIBLE_GENERATION_CHUNKS||Math.max(Math.abs(lx),Math.abs(rx),Math.abs(lz),Math.abs(rz))>=1874980)return {tooWide:true,remaining:0,batches:[] as TerrainBatch[]};
 let remaining=0;const batches:TerrainBatch[]=[];
 for(let gz=Math.floor(lz/group)*group;gz<=rz;gz+=group)for(let gx=Math.floor(lx/group)*group;gx<=rx;gx+=group){
  let count=0,minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;for(let cz=Math.max(gz,lz);cz<=Math.min(gz+group-1,rz);cz++)for(let cx=Math.max(gx,lx);cx<=Math.min(gx+group-1,rx);cx++){
   if(!hasSaved(cx,cz)&&!hasGenerated(cx,cz,n)){count++;minX=Math.min(minX,cx);maxX=Math.max(maxX,cx);minZ=Math.min(minZ,cz);maxZ=Math.max(maxZ,cz);}
  }
  if(count){remaining+=count;batches.push({x:minX,z:minZ,w:maxX-minX+1,d:maxZ-minZ+1,n});}
 }
 batches.sort((a,b)=>(a.x*16+a.w*8-x)**2+(a.z*16+a.d*8-z)**2-((b.x*16+b.w*8-x)**2+(b.z*16+b.d*8-z)**2));
 return {tooWide:false,remaining,batches};
}

/** Fill all visible holes at actual coarse resolution before spending time on
 * extra samples in already visible generated terrain. */
export function planProgressiveTerrain(view:ChunkViewport,hasSaved:(x:number,z:number)=>boolean,hasGenerated:(x:number,z:number,n:number)=>boolean){
 const coarse=planTerrainBatches(view,hasSaved,hasGenerated,4);
 if(coarse.tooWide||coarse.remaining||view.scale<2)return {...coarse,refining:false};
 return {...planTerrainBatches(view,hasSaved,hasGenerated,16),refining:true};
}

/** Same-origin browser requests may omit Origin. Require same-origin fetch
 * metadata and same-host Referer in that case. Never accept a mismatched Origin. */
export function terrainRequestOriginAllowed(requestURL:string,headers:Headers){
 const origin=headers.get("origin"),site=headers.get("sec-fetch-site"),host=headers.get("host");
 try{
  const supplied=new URL(origin??(site==="same-origin"?headers.get("referer")??"":""));
  return (supplied.origin===new URL(requestURL).origin||supplied.host===host)&&
    (supplied.protocol==="https:"||(supplied.protocol==="http:"&&["localhost","127.0.0.1"].includes(supplied.hostname)))&&(!site||site==="same-origin");
 }catch{return false;}
}
