import { decompress, MiB } from "./binary";
import { parseMcstructure, readBedrockCompound, writeMcstructure, MAX_STRUCT_FILE, MAX_STRUCT_POSITIONS } from "./bedrock";
import { compound, list, NbtReader, NbtWriter, tag, type NbtCompound } from "./nbt";
import { indexOf, isAir, volume, type Structure } from "./structure";
export type OutputFormat = "bedrock" | "portable" | "java";
const marker="structure-studio/bedrock-nbt-v1";
const direct=new Set("air stone cobblestone granite polished_granite diorite polished_diorite andesite polished_andesite deepslate cobbled_deepslate tuff calcite dirt coarse_dirt rooted_dirt sand red_sand gravel bedrock glass obsidian crying_obsidian netherrack end_stone sandstone red_sandstone bricks stone_bricks mossy_stone_bricks smooth_stone oak_planks spruce_planks birch_planks jungle_planks acacia_planks dark_oak_planks mangrove_planks cherry_planks white_wool black_wool diamond_block emerald_block gold_block iron_block redstone_block lapis_block coal_block".split(" ").map(s=>"minecraft:"+s));
const toJava=new Map([["minecraft:grass","minecraft:grass_block"],["minecraft:grass_block","minecraft:grass_block"]]);
const toBedrock=new Map([["minecraft:grass_block","minecraft:grass_block"]]);
const values=(size: readonly number[])=>tag(9,{elementType:3,items:[...size]});
function encode64(bytes:Uint8Array) {
  const parts:string[]=[];
  for(let at=0;at<bytes.length;at+=0x6000) parts.push(btoa(String.fromCharCode(...bytes.subarray(at,at+0x6000))));
  return parts.join("");
}
function decode64(value:string){
  if(value.length>4*Math.ceil(MAX_STRUCT_FILE/3)||value.length%4) throw new Error("Portable archive exceeds import limits");
  const raw=atob(value); return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function unsupportedDetail(structure:Structure) {
  if(structure.positionData&&Object.keys(structure.positionData).length)return true;
  if (!structure.originalBedrock) return false;
  const root=new NbtReader(structure.originalBedrock).root().value;
  const s=await readBedrockCompound(root), palettes=compound(s.palette,"palette");
  const d=compound(palettes.default,"default palette");
  return Object.keys(palettes).length!==1 || (s.entities && list(s.entities,10,"entities").length>0) ||
    (d.block_position_data && Object.keys(compound(d.block_position_data,"position data")).length>0);
}
function checkBlock(name:string,states:number,map:Map<string,string>) {
  if (states || (!map.has(name) && !direct.has(name)))
    throw new Error("Java conversion is limited to verified basic block mappings. Unsupported block or states: " + name);
  return map.get(name) ?? name;
}
function parseJava(raw:Uint8Array):Structure {
  // Each valid Java block contains its compound, position list, three coordinates
  // and palette index (six tags). A full allowed 524,288-position file therefore
  // needs over three million tags. Keep the tighter default for Bedrock and all
  // other NBT readers; retain the separate bounded input-size and volume checks.
  const r=new NbtReader(raw,false,0,4_000_000), root=r.root().value;
  if(r.at!==raw.length || root.DataVersion?.type!==3 || root.palettes || root.entities && list(root.entities,10,"Java entities").length)
    throw new Error("Only single-palette Java structures without entities are supported.");
  const size=list(root.size,3,"Java size").map(Number) as [number,number,number];
  if (size.length!==3 || volume(size)>MAX_STRUCT_POSITIONS) throw new Error("Invalid or oversized Java structure");
  const palette=(list(root.palette,10,"Java palette") as NbtCompound[]).map(p=>{
    if (p.Name?.type!==8) throw new Error("Invalid Java block palette name");
    return checkBlock(String(p.Name.value),p.Properties ? Object.keys(compound(p.Properties,"Java properties")).length:0,toBedrock);
  });
  const occupied=new Set<number>();
  const blocks=(list(root.blocks,10,"Java blocks") as NbtCompound[]).map(b=>{
    if(b.nbt || b.state?.type!==3) throw new Error("Java structures with block entities or invalid indices cannot be converted safely.");
    const pos=list(b.pos,3,"Java position").map(Number);
    if(pos.length!==3) throw new Error("Invalid Java block coordinates");
    const [x,y,z]=pos, offset=indexOf(x,y,z,size), name=palette[Number(b.state.value)];
    if(!name || occupied.has(offset)) throw new Error("Invalid or duplicate Java block position");
    occupied.add(offset);return {name,x,y,z,layer:0,states:{}};
  });
  return {format:"mcstructure",size,blocks,warnings:["Java template converted with the basic block mapping. Entity and complex block formats are rejected rather than silently changed."]};
}
async function writeJava(structure:Structure):Promise<Uint8Array<ArrayBuffer>> {
  if(await unsupportedDetail(structure)||structure.blocks.some(b=>b.layer!==0 && !isAir(b.name)))
    throw new Error("Java conversion would drop entity data, alternate palettes or the secondary block layer. Choose Bedrock or portable JSON instead.");
  const indexes=new Map<string,number>(), palette:NbtCompound[]=[], blocks:NbtCompound[]=[];
  for(const b of structure.blocks){
    if(b.layer!==0) continue;
    const name=checkBlock(b.name,Object.keys(b.states).length,toJava);
    let id=indexes.get(name);
    if(id===undefined){id=palette.length;indexes.set(name,id);palette.push({Name:tag(8,name)});}
    blocks.push({pos:values([b.x,b.y,b.z]),state:tag(3,id)});
  }
  const raw=new NbtWriter(false).root({DataVersion:tag(3,3465),size:values(structure.size),palette:tag(9,{elementType:10,items:palette}),
    blocks:tag(9,{elementType:10,items:blocks}),entities:tag(9,{elementType:10,items:[]})});
  if(typeof CompressionStream==="undefined") throw new Error("Update your browser to export gzip Java structure files");
  const buffer=await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  return new Uint8Array(buffer);
}
export async function openTemplate(file:Pick<File,"name"|"size"|"arrayBuffer">):Promise<Structure> {
  const name=file.name.toLowerCase();
  if(!file.size || file.size>(name.endsWith(".json")?44*MiB:MAX_STRUCT_FILE)) throw new Error("Structure file is empty or too large");
  const buffer=await file.arrayBuffer(),raw=new Uint8Array(buffer);
  if(name.endsWith(".mcstructure")) return parseMcstructure(buffer);
  if(name.endsWith(".nbt")) return parseJava(raw[0]===31&&raw[1]===139 ? await decompress(raw,"gzip",MAX_STRUCT_FILE) : raw);
  if(name.endsWith(".json")){
    const obj=JSON.parse(new TextDecoder().decode(raw)) as {format?:unknown; data?:unknown};
    if(!obj || obj.format!==marker || typeof obj.data!=="string") throw new Error("Choose a Structure Studio portable JSON archive");
    return parseMcstructure(decode64(obj.data).buffer);
  }
  throw new Error("Choose .mcstructure, a basic Java structure .nbt, or a Structure Studio JSON archive");
}
export async function convertTemplate(structure:Structure,target:OutputFormat) {
  if(target==="java") return {data:await writeJava(structure),extension:"nbt",mime:"application/octet-stream"};
  const native=writeMcstructure(structure);
  if(target==="portable") {
    if(native.length>MAX_STRUCT_FILE) throw new Error("Portable JSON exceeds its 32 MiB source limit");
    return {data:JSON.stringify({format:marker,data:encode64(native)})+"\n",extension:"json",mime:"application/json"};
  }
  return {data:native,extension:"mcstructure",mime:"application/octet-stream"};
}
