import {createHash} from "node:crypto";
import {inflateRawSync} from "node:zlib";
import {promises as fs} from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {readTerrainDb,type SubchunkRecord} from "../leveldb";
import {unpackSubchunk} from "../world";
import {ENGINE_VERSION,type TerrainRequest,type TerrainTile,type SurfaceSample} from "../seed-terrain";
const PIN="cbbd5414fa6a310353ed1fc76a0ba691c3fd1ea852fd04bb76764ee4c1afdb98";
const URL="https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-"+ENGINE_VERSION+".zip";
const MAX_ZIP=110*1024*1024,MAX_EXPANDED=420*1024*1024;
let runtimePromise:Promise<string>|undefined;
// Only the pinned vendor archive is accepted; no user-supplied zip or URL.
async function installRuntime(){
 if(process.env.STUDIO_BDS_DIR)return process.env.STUDIO_BDS_DIR;
 const root=path.join(os.tmpdir(),"studio-bedrock-"+ENGINE_VERSION);
 try{if(await fs.readFile(path.join(root,".verified"),"utf8")===PIN)return root;}catch{}
 const response=await fetch(URL,{headers:{"User-Agent":"Mozilla/5.0"},signal:AbortSignal.timeout(70000),cache:"no-store"});
 if(!response.ok||Number(response.headers.get("content-length"))>MAX_ZIP||!response.body)throw Error("Engine download unavailable");
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>MAX_ZIP)throw Error("Engine archive too large");parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
 const zip=Buffer.concat(parts,length);
 if(createHash("sha256").update(zip).digest("hex")!==PIN)throw Error("Engine checksum mismatch");
 let end=zip.length-22;while(end>=Math.max(0,zip.length-65557)&&zip.readUInt32LE(end)!==0x06054b50)end--;
 if(end<Math.max(0,zip.length-65557))throw Error("Invalid engine archive");
 const count=zip.readUInt16LE(end+10);let pos=zip.readUInt32LE(end+16),expanded=0;
 if(count>20000)throw Error("Too many archive entries");
 await fs.mkdir(root,{recursive:true});
 try{for(let i=0;i<count;i++){
  if(pos+46>zip.length||zip.readUInt32LE(pos)!==0x02014b50)throw Error("Invalid archive index");
  const method=zip.readUInt16LE(pos+10),compressed=zip.readUInt32LE(pos+20),size=zip.readUInt32LE(pos+24),nameLen=zip.readUInt16LE(pos+28),extra=zip.readUInt16LE(pos+30),comment=zip.readUInt16LE(pos+32),local=zip.readUInt32LE(pos+42),mode=zip.readUInt32LE(pos+38)>>>16,name=zip.toString("utf8",pos+46,pos+46+nameLen);
  pos+=46+nameLen+extra+comment;expanded+=size;
  if(expanded>MAX_EXPANDED||!name||name.startsWith("/")||name.includes("\\")||name.includes(":")||name.split("/").includes("..")||(mode&0xf000)===0xa000)throw Error("Unsafe engine archive");
  const target=path.join(root,name);
  if(name.endsWith("/")){await fs.mkdir(target,{recursive:true});continue;}
  if(local+30>zip.length||zip.readUInt32LE(local)!==0x04034b50)throw Error("Invalid archive entry");
  const from=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28);
  if(from+compressed>zip.length||![0,8].includes(method))throw Error("Invalid archive compression");
  const bytes=method===0?zip.subarray(from,from+compressed):inflateRawSync(zip.subarray(from,from+compressed),{maxOutputLength:size+1});
  if(bytes.length!==size)throw Error("Invalid archive size");
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes,{mode:name==="bedrock_server"?0o755:0o644});
 }
 await fs.writeFile(path.join(root,".verified"),PIN);return root;
 }catch(error){await fs.rm(root,{recursive:true,force:true});throw error;}
}
function runtime(){return runtimePromise??=(installRuntime().catch(e=>{runtimePromise=undefined;throw e;}));}
const packId="eb87b8af-175c-4efb-99d4-1d1d95b8782f";
const manifest={format_version:2,header:{name:"Studio surface sampler",description:"Internal disposable seed sampler",uuid:packId,version:[1,0,0],min_engine_version:[1,26,60]},modules:[{type:"script",language:"javascript",uuid:"e089a764-d8fd-48df-b5e8-de5bafd0ef30",version:[1,0,0],entry:"scripts/main.js"}],dependencies:[{module_name:"@minecraft/server",version:"2.8.0"}]};
const script=`import {world,system} from "@minecraft/server";
let busy=false;
system.runTimeout(()=>console.warn("STUDIO_READY "+world.seed),20);
system.afterEvents.scriptEventReceive.subscribe(async event=>{
 if(event.id!=="studio:surface"||busy)return;
 busy=true;
 try{
  const {x,z,w,d,n,capture,dimension}=JSON.parse(event.message),dim=world.getDimension(dimension===2?"the_end":"overworld");
  await world.tickingAreaManager.createTickingArea("studio",{dimension:dim,from:{x:x*16,y:0,z:z*16},to:{x:(x+w)*16-1,y:0,z:(z+d)*16-1}});
  let sampled=0;
  for(let cz=z;cz<z+d;cz++)for(let cx=x;cx<x+w;cx++){
   if(capture){
    // The engine does not persist untouched chunks by design. Dirty and restore
    // an ordinary bottom block in this DISPOSABLE seed world, never a user save.
    const bottom=dim.getBlock({x:cx*16,y:dimension===2?0:-64,z:cz*16});
    if(!bottom)throw Error("Missing loaded chunk");
    const original=bottom.permutation;bottom.setType(original.type.id==="minecraft:stone"?"minecraft:bedrock":"minecraft:stone");bottom.setPermutation(original);
   }
   // End void chunks may not be present in LevelDB at all. Only classify a
   // generated column as empty after the engine has checked every X/Z.
   if(capture&&dimension===2){
    let empty=true;
    for(let j=0;j<16&&empty;j++)for(let i=0;i<16;i++){
     const block=dim.getTopmostBlock({x:cx*16+i,z:cz*16+j});
     if(block&&block.typeId!=="minecraft:air"){empty=false;break;}
    }
    if(empty)console.warn("STUDIO_VOID "+JSON.stringify({x:cx,z:cz}));
   }
   for(let i=0;i<n;i++){const row=[];for(let j=0;j<n;j++){const top=dim.getTopmostBlock({x:cx*16+Math.floor((j+.5)*16/n),z:cz*16+Math.floor((i+.5)*16/n)});row.push(top?[top.typeId,top.y]:["minecraft:air",-32768]);}console.warn("STUDIO_ROW "+JSON.stringify({x:cx,z:cz,i,row}));}
   if(++sampled%(n===4?8:1)===0)await system.waitTicks(1);
  }
  console.warn("STUDIO_DONE");
 }catch(e){console.warn("STUDIO_ERROR "+String(e));}
 finally{try{world.tickingAreaManager.removeTickingArea("studio");}catch{}busy=false;}
});`;
async function runTerrain(request:TerrainRequest,capture:boolean):Promise<{tiles:TerrainTile[];records:SubchunkRecord[]}>{
 const root=await runtime(),session=await fs.mkdtemp(path.join(os.tmpdir(),"studio-seed-"));
 try{
 const writable=new Set(["worlds","behavior_packs","server.properties","allowlist.json","permissions.json","premium_cache","minecraftpe"]);
 for(const name of await fs.readdir(root))if(!writable.has(name)&&!name.startsWith("."))await fs.symlink(path.join(root,name),path.join(session,name));
 const packs=path.join(session,"behavior_packs"),pack=path.join(packs,"studio_sampler"),world=path.join(session,"worlds","studio_seed");
 await fs.mkdir(path.join(pack,"scripts"),{recursive:true});await fs.mkdir(world,{recursive:true});
 for(const name of await fs.readdir(path.join(root,"behavior_packs")))if(name!=="studio_generator"&&name!=="studio_sampler")await fs.symlink(path.join(root,"behavior_packs",name),path.join(packs,name));
 await fs.writeFile(path.join(pack,"manifest.json"),JSON.stringify(manifest));await fs.writeFile(path.join(pack,"scripts","main.js"),script);
 await fs.writeFile(path.join(world,"world_behavior_packs.json"),JSON.stringify([{pack_id:packId,version:[1,0,0]}]));
 await fs.writeFile(path.join(session,"allowlist.json"),"[]");await fs.writeFile(path.join(session,"permissions.json"),"[]");
 const properties:Record<string,string|number|boolean>={"level-name":"studio_seed","level-seed":request.seed,"allow-cheats":true,"online-mode":true,"allow-list":true,"max-players":1,"view-distance":5,"tick-distance":4,"enable-lan-visibility":false,"server-ip":"127.0.0.1","server-port":24132,"server-portv6":24133,"server-udp-ports":24132,"transport":"raknet","max-threads":2,"content-log-console-output-enabled":true,"content-log-level":"info","emit-server-telemetry":false};
 const defaults=await fs.readFile(path.join(root,"server.properties"),"utf8");
 await fs.writeFile(path.join(session,"server.properties"),defaults.split(/\r?\n/).filter(line=>!(line.split("=")[0] in properties)).join("\n")+"\n"+Object.entries(properties).map(([k,v])=>k+"="+v).join("\n")+"\n");
 const proc=spawn(path.join(root,"bedrock_server"),[],{cwd:session,env:{...process.env,LD_LIBRARY_PATH:root},stdio:["pipe","pipe","pipe"]});
 const exit=new Promise<void>(resolve=>{proc.once("close",()=>resolve());proc.once("error",()=>resolve());});
 proc.stderr.resume();proc.stdin.on("error",()=>{});
 let tiles:TerrainTile[];const verifiedVoid=new Set<string>();
 try{tiles=await new Promise<TerrainTile[]>((resolve,reject)=>{
  const tiles=new Map<string,TerrainTile>();let started=false;
  const timer=setTimeout(()=>fail("Engine generation timed out"),115000);
  const lines=createInterface({input:proc.stdout});
  const fail=(message:string)=>{clearTimeout(timer);lines.close();reject(Error(message));};
  proc.once("error",()=>fail("Engine could not start"));proc.once("close",()=>fail("Engine stopped before generation completed"));
  lines.on("line",line=>{
   const ready=line.indexOf("STUDIO_READY ");
   if(ready>=0&&!started){if(line.slice(ready+13).trim()!==request.seed){fail("Engine seed mismatch");return;}started=true;proc.stdin.write("scriptevent studio:surface "+JSON.stringify({x:request.x,z:request.z,w:request.w,d:request.d,n:request.n,capture,dimension:request.dimension??0})+"\n");}
   const emptyAt=line.indexOf("STUDIO_VOID ");
   if(emptyAt>=0){try{
    const {x,z}=JSON.parse(line.slice(emptyAt+12));
    if(!capture||request.dimension!==2||!Number.isInteger(x)||!Number.isInteger(z)||x<request.x||x>=request.x+request.w||z<request.z||z>=request.z+request.d)throw Error();
    verifiedVoid.add(x+"/"+z);
   }catch{fail("Engine produced invalid void proof");}}
   const at=line.indexOf("STUDIO_ROW ");
   if(at>=0){try{
    const {x,z,i,row}=JSON.parse(line.slice(at+11)) as {x:number;z:number;i:number;row:SurfaceSample[]};
    if(!Number.isInteger(x)||!Number.isInteger(z)||!Number.isInteger(i)||x<request.x||x>=request.x+request.w||z<request.z||z>=request.z+request.d||i<0||i>=request.n||!Array.isArray(row)||row.length!==request.n||!row.every(s=>Array.isArray(s)&&s.length===2&&typeof s[0]==="string"&&/^minecraft:[a-z0-9_]+$/.test(s[0])&&Number.isInteger(s[1])&&s[1]>=-32768&&s[1]<=320))throw Error();
    const key=x+"/"+z,t=tiles.get(key)??{x,z,n:request.n,rows:[]};if(t.rows[i])throw Error();t.rows[i]=row;tiles.set(key,t);
   }catch{fail("Engine produced invalid sample data");}}
   if(line.includes("STUDIO_ERROR"))fail("Engine could not sample terrain");
   if(line.includes("STUDIO_DONE")){
    if(tiles.size!==request.w*request.d||[...tiles.values()].some(t=>Array.from({length:request.n},(_,i)=>!t.rows[i]).some(Boolean))){fail("Engine returned incomplete terrain");return;}
    clearTimeout(timer);lines.close();resolve([...tiles.values()]);
   }
  });
 });}finally{if(proc.exitCode===null){proc.stdin.write("stop\n");let timer:ReturnType<typeof setTimeout>|undefined;await Promise.race([exit,new Promise<void>(resolve=>{timer=setTimeout(()=>{proc.kill("SIGKILL");resolve();},5000);})]);clearTimeout(timer);await exit;}}
  let records:SubchunkRecord[]=[];
 if(capture){
  if(proc.exitCode!==0)throw Error("Engine did not complete its world save");
  const db=path.join(world,"db"),files=new Map();
  for(const name of await fs.readdir(db)){
   const file=path.join(db,name),info=await fs.stat(file);if(info.isFile())files.set(name,{size:info.size,read:async()=>new Uint8Array(await fs.readFile(file))});
  }
  let saved:{subchunks:SubchunkRecord[];blockEntities:unknown[];evidence:unknown[]};
  try{saved=await readTerrainDb(files);}catch(e){
   if(request.dimension!==2||verifiedVoid.size!==request.w*request.d||!(e instanceof Error)||e.message!=="No saved Bedrock terrain subchunks found in this world.")throw e;
   saved={subchunks:[],blockEntities:[],evidence:[]};
  }
  records=saved.subchunks.filter(r=>r.dimension===(request.dimension??0)&&r.x>=request.x&&r.x<request.x+request.w&&r.z>=request.z&&r.z<request.z+request.d);
  const columns=new Set<string>();let bytes=0;
  for(const r of records){unpackSubchunk(r);columns.add(r.x+"/"+r.z);bytes+=r.data.length;}
  // A validated all-air column is encoded as empty storage layers. This is
  // confirmed native void, not a guess from missing records in the user's save.
  for(const k of verifiedVoid)if(!columns.has(k)){
   const [x,z]=k.split("/").map(Number);for(let y=0;y<16;y++)records.push({x,z,y,dimension:2,data:Uint8Array.of(9,0,y)});
   columns.add(k);bytes+=48;
  }
  if(columns.size!==request.w*request.d||bytes>2*1024*1024)throw Error("Engine returned incomplete or excess native chunk data");
 }
 return {tiles,records};
 }finally{await fs.rm(session,{recursive:true,force:true});}
}

export async function generateTerrain(request:TerrainRequest):Promise<TerrainTile[]>{return (await runTerrain(request,false)).tiles;}
export async function generateTerrainBlocks(request:TerrainRequest):Promise<SubchunkRecord[]>{if(request.w>4||request.d>4||request.n!==4)throw Error("Native chunk batch is too large");return (await runTerrain(request,true)).records;}
