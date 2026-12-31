import type {World, WorldDimension} from "./world";
import type {WorldMetadata} from "./world-metadata";

export function canPreviewEnd(metadata:WorldMetadata|undefined):metadata is WorldMetadata & {seed:string} {
 return metadata?.seed!==undefined&&metadata.generator!=="legacy"&&metadata.generator!=="flat";
}
export function emptyEnd(evidence:WorldDimension["evidence"]=[]):WorldDimension{
 return {id:2,columns:[],bounds:{minX:-16,maxX:15,minZ:-16,maxZ:15,minY:0,maxY:255},rejected:0,blockEntities:[],evidence};
}
/** Expose the End even when a DB-only import had no saved End records and
 * level.dat was supplied later. Unknown generator metadata is allowed for
 * the explicitly estimated seed overview; no synthetic saved data is added. */
export function withWorldMetadata(world:World,metadata:WorldMetadata):World {
 const canShowEnd=canPreviewEnd(metadata);
 const dimensions=canShowEnd&&!world.dimensions.some(d=>d.id===2)?[...world.dimensions,emptyEnd()].sort((a,b)=>a.id-b.id):world.dimensions;
 return {...world,dimensions,metadata};
}
