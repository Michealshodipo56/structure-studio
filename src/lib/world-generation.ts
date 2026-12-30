import type {Bounds} from "./world";
/** Amulet's command uses exclusive maximum X/Z; Studio selections are inclusive. */
export function chunkGenerationCommand(box:Bounds):string {
 if(![box.minX,box.maxX,box.minZ,box.maxZ].every(Number.isSafeInteger)||box.minX>box.maxX||box.minZ>box.maxZ||!Number.isSafeInteger(box.maxX+1)||!Number.isSafeInteger(box.maxZ+1))throw new Error("Select ordered integer coordinates.");
 return `/chunk_generator:generate ${box.minX} ${box.minZ} ${box.maxX+1} ${box.maxZ+1}`;
}
