import { decompress, MiB } from "./binary";
import { compound, list, NbtReader, NbtWriter, tag, type NbtCompound, type NbtTag } from "./nbt";
import { indexOf, position, volume, type BlockState, type Structure } from "./structure";
export const MAX_STRUCT_FILE = 32 * MiB;
export const MAX_STRUCT_POSITIONS = 524_288;
const numericList = (v:NbtTag | undefined,name:string) => v?.type === 11 ? v.value as Int32Array : list(v,3,name) as number[];
function checkSize(v:NbtTag | undefined) {
  const d=numericList(v,"size");
  if(d.length!==3) throw new Error("Invalid structure dimensions");
  const size=[d[0],d[1],d[2]] as const;
  if(volume(size)>MAX_STRUCT_POSITIONS) throw new Error("Preview limit is 524,288 positions. Split the structure into smaller files.");
  return size;
}
export async function parseMcstructure(buffer: ArrayBuffer): Promise<Structure> {
  if (!buffer.byteLength || buffer.byteLength > MAX_STRUCT_FILE) throw new Error("Choose a nonempty structure file under 32 MiB");
  let bytes = new Uint8Array(buffer);
  if (bytes[0]===31 && bytes[1]===139) bytes=await decompress(bytes,"gzip",MAX_STRUCT_FILE);
  const r = new NbtReader(bytes);
  const {value: root} = r.root();
  if (r.at!==bytes.length) throw new Error("Unexpected trailing bytes in Bedrock structure");
  const size=checkSize(root.size), count=volume(size);
  const structure=await readBedrockCompound(root), palettes=compound(structure.palette,"structure palette");
  const palette=compound(palettes.default,"default palette"), blocksRaw=list(palette.block_palette,10,"block palette") as NbtCompound[];
  if (blocksRaw.length>65536) throw new Error("Block palette exceeds safety limit");
  const outer=structure.block_indices;
  if (outer?.type!==9) throw new Error("Missing block index layers");
  const kind=(outer.value as {elementType:number}).elementType;
  if (kind!==9 && kind!==11) throw new Error("Invalid block index layer data");
  const rawLayers=list(outer,kind,"block layers");
  if (!rawLayers.length || rawLayers.length>2) throw new Error("Expected one or two block index layers");
  const typed=blocksRaw.map(raw=>{
    const name=raw.name?.type===8 ? String(raw.name.value) : "";
    if (!name.trim()) throw new Error("Invalid block palette name");
    const states:BlockState=Object.create(null);
    if(raw.states?.type===10) for(const [k,v] of Object.entries(raw.states.value as NbtCompound)) {
      if([1,2,3,8].includes(v.type)) states[k]=v.value as number|string;
    }
    return {name,states,rawPalette:raw};
  });
  const blocks:Structure["blocks"]=[];
  for(let layer=0;layer<rawLayers.length;layer++){
    const indices=numericList(tag(kind,rawLayers[layer]),"indices");
    if(indices.length!==count) throw new Error("Block index array length does not match dimensions");
    for(let i=0;i<count;i++){
      const id=indices[i]; if(id===-1) continue;
      if(id<0||id>=typed.length) throw new Error("Invalid block palette index "+id);
      const [x,y,z]=position(i,size);
      blocks.push({x,y,z,layer,...typed[id]});
    }
  }
  const orig=root.structure_world_origin ? numericList(root.structure_world_origin,"origin") : null;
  const origin=orig?.length===3 ? [orig[0],orig[1],orig[2]] as const : undefined;
  return {format:"mcstructure",size,blocks,origin,originalBedrock:bytes,
    warnings:["Original Bedrock entity data, block-position data, and palette tag types are preserved when downloading this original or converting it to portable JSON. They are not visualized."]};
}
export async function readBedrockCompound(root:NbtCompound):Promise<NbtCompound>{
  const version=root.format_version?.value, compression=root.compression?.value??0;
  if(version!==1&&version!==2)throw new Error("Unsupported Bedrock structure format");
  if(compression===0)return compound(root.structure,"structure");
  if(version!==2||compression!==1||root.structure?.type!==7)throw new Error("Unsupported Bedrock structure compression");
  const bytes=await decompress(root.structure.value as Uint8Array,"deflate",MAX_STRUCT_FILE);
  const reader=new NbtReader(bytes);
  const inner=reader.root().value;
  if(reader.at!==bytes.length)throw new Error("Unexpected data after compressed structure");
  return inner;
}
const defaultVersion=18168865;
function generatePalette(block:Structure["blocks"][number]):NbtCompound {
  if(block.rawPalette) return block.rawPalette;
  const states:NbtCompound=Object.create(null);
  for(const [key,value] of Object.entries(block.states)) {
    states[key]=typeof value==="string"?tag(8,value):typeof value==="boolean"?tag(1,Number(value)):tag(3,value);
  }
  return {name:tag(8,block.name),states:tag(10,states),version:tag(3,defaultVersion)};
}
const nbtList=(elementType:number,items: Parameters<typeof tag>[1][])=>tag(9,{elementType,items});
function paletteKey(p:NbtCompound) {
  // Serialization retains byte-versus-int distinctions and preserves raw palette tags.
  return JSON.stringify(p,(_k,v)=>typeof v==="bigint" ? {"@long":v.toString()} : v);
}
export function writeMcstructure(structure:Structure): Uint8Array<ArrayBuffer> {
  if(structure.originalBedrock) return structure.originalBedrock;
  const count=volume(structure.size);
  if(count>MAX_STRUCT_POSITIONS) throw new Error("Structure exceeds export limit");
  const first=new Int32Array(count).fill(-1),second=new Int32Array(count).fill(-1);
  const palette:NbtCompound[]=[]; const byValue=new Map<string,number>();
  const memo=new Map<NbtCompound,number>();
  for(const block of structure.blocks) {
    if(block.layer!==0 && block.layer!==1) throw new Error("Only 2 Bedrock storage layers are supported");
    let id=block.rawPalette ? memo.get(block.rawPalette):undefined;
    if(id===undefined) {
      const raw=generatePalette(block), key=paletteKey(raw);
      id=byValue.get(key);
      if(id===undefined) {id=palette.length; if(id>=65536) throw new Error("Palette too large"); palette.push(raw);byValue.set(key,id);}
      if(block.rawPalette) memo.set(block.rawPalette,id);
    }
    const target=block.layer===0?first:second;
    const offset=indexOf(block.x,block.y,block.z,structure.size);
    if(target[offset]!==-1) throw new Error("Duplicate block position within a layer");
    target[offset]=id;
  }
  return new NbtWriter().root({
    format_version:tag(3,1),
    size:nbtList(3,[...structure.size]),
    structure_world_origin:nbtList(3,[...(structure.origin??[0,0,0])]),
    structure:tag(10,{
      block_indices:nbtList(9,[{elementType:3,items:Array.from(first)},{elementType:3,items:Array.from(second)}]),
      entities:nbtList(10,[]),
      palette:tag(10,{default:tag(10,{block_palette:nbtList(10,palette),block_position_data:tag(10,structure.positionData??{})})})
    })
  });
}
