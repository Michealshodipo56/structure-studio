import { checksum, dataView, decompress, MiB } from "./binary";
export const MAX_ZIP = 2 * 1024 * MiB;
export const MAX_WORLD_DB = 4 * 1024 * MiB;
const MAX_FILE = 128 * MiB;
const MAX_ENTRIES = 15_000;
const decode = new TextDecoder();
export type WorldFile = { size: number; read(): Promise<Uint8Array>; readRange?(offset:number,length:number):Promise<Uint8Array> };
export type LocalWorldFiles = Map<string, WorldFile> & {metadata?:{level?:WorldFile;behaviorPacks?:WorldFile}};
const MAX_METADATA=2*MiB;
function metadataPath(path:string){const parts=path.replaceAll("\\","/").split("/");if(parts.includes("..")||parts[0]===""||parts.some(p=>p.includes("\0")))return null;const name=parts.at(-1)?.toLowerCase();if(name!=="level.dat"&&name!=="world_behavior_packs.json")return null;return {name:name==="level.dat"?"level" as const:"behaviorPacks" as const,root:parts.slice(0,-1).join("/")};}
function attachMetadata(files:LocalWorldFiles,roots:Set<string>,sources:Map<string,{name:"level"|"behaviorPacks";root:string;source:WorldFile}>){const root=[...roots][0];if(root===undefined)return;for(const entry of sources.values())if(entry.root===root&&entry.source.size<=MAX_METADATA){files.metadata??={};files.metadata[entry.name]=entry.source;}}
function relevant(path: string) {
  const parts = path.replaceAll("\\", "/").split("/");
  if (parts.includes("..") || parts[0] === "" || parts.some(p => p.includes("\0"))) return null;
  if (parts.at(-2)?.toLowerCase() !== "db") return null;
  const name = parts.at(-1)!;
  if (!/^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|sst|log))$/.test(name)) return null;
  return { name, root: parts.slice(0, -2).join("/") };
}
function add(files: LocalWorldFiles, name: string, source: WorldFile) {
  if (files.has(name)) throw new Error("Multiple databases or duplicate database files found. Select one world.");
  if (source.size > MAX_FILE) throw new Error("An individual database file is larger than 128 MiB.");
  files.set(name, source);
}
function validate(files: LocalWorldFiles, roots: Set<string>) {
  if (roots.size !== 1 || !files.has("CURRENT")) throw new Error("No single Bedrock world database found. Choose the original world folder or .mcworld export, not a Java world.");
  if ([...files.values()].reduce((n,file) => n + file.size,0) > MAX_WORLD_DB)
    throw new Error("This world’s database exceeds the 4 GiB local indexing limit.");
  return files;
}
export type WorldPathFile = { path: string; file: File };
export function folderFiles(entries: File[]): LocalWorldFiles {
  return pathFiles(entries.map(file => ({file, path:file.webkitRelativePath || ""})));
}
export function pathFiles(entries: WorldPathFile[]): LocalWorldFiles {
  if (entries.length > MAX_ENTRIES) throw new Error("Folder contains too many files.");
  const files: LocalWorldFiles = new Map(), roots = new Set<string>(), metadata=new Map<string,{name:"level"|"behaviorPacks";root:string;source:WorldFile}>();
  for (const {file,path} of entries) {
    const entry = relevant(path);
    if (!entry) {const meta=metadataPath(path);if(meta&&file.size<=MAX_METADATA){const key=meta.root+"/"+meta.name;if(metadata.has(key))throw new Error("Duplicate world metadata file");metadata.set(key,{...meta,source:{size:file.size,read:async()=>new Uint8Array(await file.arrayBuffer())}});}continue;}
    roots.add(entry.root);
    add(files, entry.name, {size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()),readRange: async (offset,length)=>new Uint8Array(await file.slice(offset,offset+length).arrayBuffer())});
  }
  validate(files,roots);attachMetadata(files,roots,metadata);return files;
}
export async function archiveFiles(file: Blob): Promise<LocalWorldFiles> {
  if (file.size > MAX_ZIP || file.size < 22) throw new Error("Choose a .mcworld/.zip between 22 bytes and 2 GiB.");
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = new Uint8Array(await file.slice(tailAt).arrayBuffer()), view = dataView(tail);
  let at = tail.length - 22;
  for (; at >= 0; at--) if (view.getUint32(at,true) === 0x06054b50 && at + 22 + view.getUint16(at + 20,true) === tail.length) break;
  if (at < 0 || view.getUint16(at + 4,true) || view.getUint16(at + 6,true)) throw new Error("Not a single-part Bedrock ZIP archive");
  const count = view.getUint16(at + 10,true), cdSize = view.getUint32(at + 12,true), cdAt = view.getUint32(at + 16,true);
  if (count > MAX_ENTRIES || view.getUint16(at + 8,true) !== count || cdSize > 8 * MiB || cdAt + cdSize > tailAt + at)
    throw new Error("ZIP directory exceeds safety limits or uses ZIP64");
  const cd = new Uint8Array(await file.slice(cdAt, cdAt + cdSize).arrayBuffer()), d = dataView(cd);
  const files: LocalWorldFiles = new Map(), roots = new Set<string>(), metadata=new Map<string,{name:"level"|"behaviorPacks";root:string;source:WorldFile}>(); let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || d.getUint32(p,true) !== 0x02014b50) throw new Error("Invalid ZIP directory");
    const flags = d.getUint16(p + 8,true), method = d.getUint16(p + 10,true), crc = d.getUint32(p + 16,true),
      encoded = d.getUint32(p + 20,true), size = d.getUint32(p + 24,true),
      len = d.getUint16(p + 28,true), header = d.getUint32(p + 42,true);
    const end = p + 46 + len + d.getUint16(p + 30,true) + d.getUint16(p + 32,true);
    if (end > cd.length) throw new Error("Truncated ZIP directory");
    const path=decode.decode(cd.subarray(p + 46,p + 46 + len)),entry=relevant(path),meta=metadataPath(path);p=end;
    if(!entry&&!meta)continue;
    if(meta&&size>MAX_METADATA)continue;
    if ((flags & 1) || (method !== 0 && method !== 8) || header + 30 > cdAt) {if(meta&&!entry)continue;throw new Error("Unsupported or encrypted database ZIP entry");}
    // The ZIP local header is immutable within this File. Resolve its payload
    // location once and use it for both initial indexing and deferred reads.
    let payloadStart:Promise<number>|undefined;
    function offsetOfEntry(){
      return payloadStart??=(async()=>{
        const h = new DataView(await file.slice(header,header + 30).arrayBuffer());
        if (h.getUint32(0,true) !== 0x04034b50 || h.getUint16(8,true) !== method) throw new Error("Corrupt ZIP entry header");
        const start = header + 30 + h.getUint16(26,true) + h.getUint16(28,true);
        if (start + encoded > cdAt || (method === 0 && encoded !== size)) throw new Error("Truncated or inconsistent ZIP database file");
        return start;
      })();
    }
    const source:WorldFile={size,read:async () => {
      const start=await offsetOfEntry();
      const bytes = new Uint8Array(await file.slice(start,start + encoded).arrayBuffer());
      const decoded = method === 0 ? bytes : await decompress(bytes,"deflate-raw",size);
      if (decoded.length !== size || checksum(decoded,0xedb88320) !== crc) throw new Error("ZIP entry failed integrity check");
      return decoded;
    }};
    // Stored entries support direct file slices like an unarchived folder.
    // Indexing still validates the complete ZIP checksum, and deferred
    // LevelDB reads independently validate their block CRC.
    if(method===0&&entry)source.readRange=async(offset,length)=>{
      if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset>size||length>size-offset)throw new Error("Invalid ZIP entry read range");
      const start=await offsetOfEntry()+offset;
      return new Uint8Array(await file.slice(start,start+length).arrayBuffer());
    };
    if(entry){roots.add(entry.root);add(files,entry.name,source);}
    else if(meta){const key=meta.root+"/"+meta.name;if(metadata.has(key))throw new Error("Duplicate world metadata file");metadata.set(key,{...meta,source});}
  }
  validate(files,roots);attachMetadata(files,roots,metadata);return files;
}
