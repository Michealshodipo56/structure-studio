import {dataView,MiB} from "./binary";
import {NbtReader,type NbtList,type NbtCompound} from "./nbt";
import type {LocalWorldFiles} from "./world-files";

export type WorldMetadata={
  name?:string;seed?:string;generator?:"legacy"|"infinite"|"flat"|"unknown";
  version?:readonly number[];baseGameVersion?:string;spawn?:readonly [number,number,number];
  storageVersion:number;flatLayers?:string;experimentsEnabled:boolean;
  behaviorPacks:"none"|"present"|"unknown";
};
export const MAX_METADATA_SIZE=2*MiB;
/** Bedrock uses an eight-byte little-endian header followed by file NBT.
 * Never convert RandomSeed (a signed Long) through a JavaScript number. */
export function parseLevelDat(bytes:Uint8Array):WorldMetadata {
 if(bytes.length<12||bytes.length>MAX_METADATA_SIZE)throw new Error("Invalid level.dat size");
 const view=dataView(bytes),storageVersion=view.getInt32(0,true),payload=view.getUint32(4,true);
 if(storageVersion<=0||payload!==bytes.length-8)throw new Error("Invalid level.dat header");
 const reader=new NbtReader(bytes,true,8),{value:root}=reader.root();
 if(reader.at!==bytes.length)throw new Error("Trailing level.dat data");
 const str=(key:string)=>root[key]?.type===8?String(root[key].value):undefined;
 const int=(key:string)=>root[key]?.type===3?Number(root[key].value):undefined;
 const rawSeed=root.RandomSeed;
 const seed=rawSeed?.type===4?(rawSeed.value as bigint).toString():rawSeed?.type===3?String(rawSeed.value):undefined;
 const rawVersion=root.lastOpenedWithVersion??root.LastOpenedWithVersion;
 let version:readonly number[]|undefined;
 if(rawVersion?.type===9){const list=rawVersion.value as NbtList;if(list.elementType===3&&list.items.length>=3&&list.items.length<=8&&list.items.every(n=>typeof n==="number"&&Number.isInteger(n)&&n>=0))version=list.items as number[];}
 const g=int("Generator"),generator=g===0?"legacy":g===1?"infinite":g===2?"flat":g===undefined?undefined:"unknown";
 const x=int("SpawnX"),y=int("SpawnY"),z=int("SpawnZ");
 const experiments=root.experiments?.type===10?root.experiments.value as NbtCompound:null;
 const experimentsEnabled=!!experiments&&Object.entries(experiments).some(([k,v])=>k!=="experiments_ever_used"&&k!=="saved_with_toggled_experiments"&&v.type===1&&v.value!==0);
 return {name:str("LevelName")?.trim().slice(0,160)||undefined,seed,generator,version,baseGameVersion:str("baseGameVersion"),spawn:x===undefined||y===undefined||z===undefined?undefined:[x,y,z],storageVersion,flatLayers:str("FlatWorldLayers"),experimentsEnabled,behaviorPacks:"unknown"};
}
/** Only the selected world's own level.dat and pack listing may be used. */
export async function readWorldMetadata(files:LocalWorldFiles):Promise<{metadata?:WorldMetadata;warning?:string}>{
 const source=files.metadata?.level;
 if(!source)return {warning:"level.dat was not present in the selected world. Seed and generation settings are unavailable."};
 try{
  const metadata=parseLevelDat(await source.read()),packs=files.metadata?.behaviorPacks;
  if(packs){try{const data=JSON.parse(new TextDecoder().decode(await packs.read()));if(Array.isArray(data))metadata.behaviorPacks=data.length?"present":"none";}catch{/* Keep unknown; do not assume vanilla generation. */}}
  return {metadata};
 }catch{return {warning:"level.dat could not be read. Saved terrain remains available, but seed and generation settings are unavailable."};}
}
