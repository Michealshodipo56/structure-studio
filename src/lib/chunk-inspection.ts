import {loadTerrain,type ChunkEvidence} from "./leveldb";
import {unpackSubchunk,type Column} from "./world";
import {isAir} from "./structure";

const tags:Record<number,string>={43:"Data3D",44:"Version",45:"Data2D",46:"Data2DLegacy",48:"LegacyTerrain",54:"FinalizedState",118:"VersionLegacy"};
export type ChunkInspection={
 dimension:number;chunkX:number;chunkZ:number;status:"readable"|"partially-readable"|"unreadable"|"legacy-terrain"|"metadata-only"|"not-stored";metadata:string[];chunkVersion?:number;deletedSubchunks:number;
 subchunks:{y:number;version:number|null;bytes:number|null;state:"readable"|"unreadable";nonAir?:boolean;error?:string}[];
};
/** Read only a clicked column, independently of the map tile cache. Never read
 * or report seed, inventory, block entities, raw payloads or world name. */
export async function inspectChunk(dimension:number,x:number,z:number,column?:Column,evidence?:ChunkEvidence):Promise<ChunkInspection>{
 const subchunks:ChunkInspection["subchunks"]=[];
 for(const record of column?.records??[]){
  let data:Uint8Array|undefined;
  try{
   const loaded=await loadTerrain(record);data=loaded.data;
   const layers=unpackSubchunk(loaded);
   const nonAir=layers.some(layer=>layer.indices.some(i=>!isAir(layer.palette[i].name)));
   subchunks.push({y:record.y,version:data[0]??null,bytes:data.length,state:"readable",nonAir});
  }catch(error){
   subchunks.push({y:record.y,version:data?.[0]??null,bytes:data?.length??null,state:"unreadable",error:error instanceof Error?error.message:"Unknown decoding failure"});
  }
 }
 const readable=subchunks.filter(s=>s.state==="readable").length;
 const status=subchunks.length?readable===subchunks.length?"readable":readable?"partially-readable":"unreadable":evidence?.tags.includes(48)?"legacy-terrain":evidence?.tags.length||evidence?.deletedSubchunks?"metadata-only":"not-stored";
 return {dimension,chunkX:x,chunkZ:z,status,metadata:(evidence?.tags??[]).map(t=>tags[t]??t.toString(16)),chunkVersion:evidence?.chunkVersion,deletedSubchunks:evidence?.deletedSubchunks??0,subchunks};
}
export const inspectionMessages:Record<ChunkInspection["status"],string>={
 "readable":"Saved blocks decoded successfully. If the map still has gaps here, investigate rendering or the selected height.",
 "partially-readable":"Some saved subchunks cannot be decoded. A structure may be incomplete.",
 "unreadable":"Saved subchunks exist but cannot be decoded. This is not an unexplored chunk.",
 "legacy-terrain":"Older full-column terrain exists; this encoding is not supported by the current importer.",
 "metadata-only":"Chunk information exists, but there are no active modern block records. Metadata alone cannot restore building blocks.",
 "not-stored":"No active terrain or recognized chunk metadata was found in this imported database. Seed generation cannot reconstruct player-built structures."
};
