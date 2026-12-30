import {strict as assert} from "node:assert";
import {test} from "node:test";
import {prepareDrop,prepareDroppedDirectory,preparePickedDirectory,prepareFolder,prepareArchive,type ReadFolder} from "./world-import";

const contents=(name:string)=>new File([name==="CURRENT"?"MANIFEST-000001\n":"fixture"],name);
function fileEntry(name:string){
  return {name,isDirectory:false,isFile:true,file:(success:(f:File)=>void)=>success(contents(name))};
}
function dirEntry(name:string,batches:(ReturnType<typeof fileEntry>|ReturnType<typeof fileDir>)[][]){
  return {name,isFile:false,isDirectory:true,createReader:()=>{let i=0;return {readEntries:(success:(v:unknown[])=>void)=>success(batches[i++]??[])}}};
}
function fileDir(name:string,children:ReturnType<typeof fileEntry>[]){
  return {name,isFile:false,isDirectory:true,createReader:()=>{let i=0;return {readEntries:(success:(v:ReturnType<typeof fileEntry>[])=>void)=>success(i++?[]:children)}}};
}
test("dropped directory reads all batches and validates a single database",async()=>{
  const root=dirEntry("My world",[[fileEntry("level.dat")],[fileDir("db",[fileEntry("CURRENT"),fileEntry("MANIFEST-000001")])]]);
  const candidate=await prepareDroppedDirectory(root as Parameters<typeof prepareDroppedDirectory>[0]);
  assert.equal(candidate.name,"My world");
  assert.equal(candidate.kind,"folder");
  assert.deepEqual([...candidate.files.keys()],["CURRENT","MANIFEST-000001"]);
  assert.equal(new TextDecoder().decode(await candidate.files.get("CURRENT")!.read()),"MANIFEST-000001\n");
});
test("read-only directory handles use explicit paths rather than file upload relative paths",async()=>{
  const touched:string[]=[];
  const child=(name:string)=>({kind:"file" as const,name,getFile:async()=>{touched.push(name);return contents(name)}});
  function directory(name:string,items:(ReadFolder|ReturnType<typeof child>)[]):ReadFolder{return {name,kind:"directory",async *values(){yield* items}};}
  const root=directory("Example",[child("level.dat"),directory("db",[child("CURRENT"),child("MANIFEST-000001")])]);
  const candidate=await preparePickedDirectory(root);
  assert.deepEqual(touched,["level.dat","CURRENT","MANIFEST-000001"]);
  assert(candidate.files.metadata?.level);
  assert.equal(candidate.files.size,2);
  assert.equal(candidate.bytes,contents("CURRENT").size+contents("MANIFEST-000001").size);
});
test("mixed, invalid, and duplicate worlds are rejected before review",async()=>{
  assert.throws(()=>prepareFolder("Mixed",[{path:"A/db/CURRENT",file:contents("CURRENT")},{path:"B/db/MANIFEST-000001",file:contents("MANIFEST-000001")}]),/single Bedrock/);
  assert.throws(()=>prepareFolder("Java",[{path:"world/level.dat",file:contents("level.dat")}]),/single Bedrock/);
  assert.throws(()=>prepareFolder("Duplicate",[{path:"A/db/CURRENT",file:contents("CURRENT")},{path:"A/db/CURRENT",file:contents("CURRENT")}]),/duplicate/);
  await assert.rejects(()=>prepareArchive(contents("invalid.txt")),/Bedrock/);
  await assert.rejects(()=>prepareDrop({items:[{kind:"file"},{kind:"file"}],files:[]} as unknown as DataTransfer),/one world/);
});
