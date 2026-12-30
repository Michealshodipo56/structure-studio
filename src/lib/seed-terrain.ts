import type {WorldMetadata} from "./world-metadata";
export const ENGINE_VERSION="1.26.60.6";
export type TerrainRequest={seed:string;version:string;x:number;z:number;w:number;d:number;n:4|16};
export type SurfaceSample=[string,number];
export type TerrainTile={x:number;z:number;n:4|16;rows:SurfaceSample[][]};
export function supportedTerrain(metadata:WorldMetadata|undefined,dimension:number){
 if(!metadata?.seed||dimension!==0||metadata.generator!=="infinite"||metadata.experimentsEnabled||metadata.behaviorPacks==="present")return false;
 const v=metadata.version?.join(".")??metadata.baseGameVersion??"";
 return /^(?:1\.)?26\.60(?:\.|$)/.test(v);
}
export function validateTerrainRequest(value:unknown):TerrainRequest{
 if(!value||typeof value!=="object")throw Error("Invalid terrain request");
 const {seed,version,x,z,w,d,n}=value as TerrainRequest;
 if(typeof seed!=="string"||!/^(-?)(0|[1-9][0-9]{0,18})$/.test(seed)||BigInt(seed)<-(BigInt(2)**BigInt(63))||BigInt(seed)>=BigInt(2)**BigInt(63)||seed==="0")throw Error("Unsupported seed");
 if(version!==ENGINE_VERSION||![x,z,w,d,n].every(Number.isSafeInteger)||w<1||d<1||w>8||d>8||!(n===4||n===16)||w*d*n*n>4096||Math.abs(x)>1874990||Math.abs(z)>1874990||Math.abs(x+w)>1874990||Math.abs(z+d)>1874990)throw Error("Invalid terrain bounds or engine version");
 return {seed,version,x,z,w,d,n};
}
