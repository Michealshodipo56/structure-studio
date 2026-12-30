import { archiveFiles, pathFiles, type LocalWorldFiles, type WorldPathFile } from "./world-files";

export type WorldImport = { name: string; kind: "archive" | "folder"; files: LocalWorldFiles; bytes: number };
const maxEntries = 15_000;
const maxDepth = 64;

type Entry = {name:string; isFile:boolean; isDirectory:boolean; file?: (ok:(file:File)=>void, fail:(error:unknown)=>void)=>void; createReader?:()=>{readEntries(ok:(entries:Entry[])=>void,fail:(error:unknown)=>void):void}};
type ReadFile = {kind:"file"; name:string; getFile():Promise<File>};
export type ReadFolder = {kind:"directory"; name:string; values():AsyncIterable<ReadFolder|ReadFile>};
export type FolderPicker = (options:{mode:"read"})=>Promise<ReadFolder>;

export function getFolderPicker():FolderPicker|undefined {
  if(typeof window==="undefined")return undefined;
  const picker=(window as unknown as {showDirectoryPicker?:FolderPicker}).showDirectoryPicker;
  return typeof picker==="function"?picker.bind(window):undefined;
}

function summarize(name:string,kind:WorldImport["kind"],files:LocalWorldFiles):WorldImport {
  return {name,kind,files,bytes:[...files.values()].reduce((sum,f)=>sum+f.size,0)};
}
export async function prepareArchive(file:File):Promise<WorldImport> {
  if(!/\.(mcworld|zip)$/i.test(file.name))throw new Error("Choose a Bedrock .mcworld or ZIP archive, or drop a world folder.");
  return summarize(file.name,"archive",await archiveFiles(file));
}
export function prepareFolder(name:string,files:WorldPathFile[]):WorldImport {
  return summarize(name,"folder",pathFiles(files));
}

function counter(){
  let n=0;
  return (depth:number)=>{if(++n>maxEntries||depth>maxDepth)throw new Error("This folder has too many files or nested directories. Choose a smaller world.");};
}

export async function prepareDroppedDirectory(root:Entry):Promise<WorldImport>{
  if(!root.isDirectory)throw new Error("Drop a Bedrock world folder.");
  const files:WorldPathFile[]=[], count=counter();
  async function visit(entry:Entry,parent:string,depth:number){
    count(depth);
    const path=parent?parent+"/"+entry.name:entry.name;
    if(entry.isFile&&entry.file){
      // Only obtain database and world-generation metadata File objects.
      if(path.split("/").at(-2)?.toLowerCase()==="db"||["level.dat","world_behavior_packs.json"].includes(entry.name.toLowerCase())){
        const file=await new Promise<File>((ok,fail)=>entry.file!(ok,fail));
        files.push({path,file});
      }
    }else if(entry.isDirectory&&entry.createReader){
      const reader=entry.createReader();
      // Chromium batches entries; keep reading until the empty batch.
      for(;;){
        const batch=await new Promise<Entry[]>((ok,fail)=>reader.readEntries(ok,fail));
        if(!batch.length)break;
        for(const child of batch)await visit(child,path,depth+1);
      }
    }else throw new Error("A dropped item could not be read.");
  }
  await visit(root,"",0);
  return prepareFolder(root.name,files);
}

export async function preparePickedDirectory(root:ReadFolder):Promise<WorldImport>{
  const files:WorldPathFile[]=[], count=counter();
  async function visit(entry:ReadFolder|ReadFile,parent:string,depth:number){
    count(depth);
    const path=parent?parent+"/"+entry.name:entry.name;
    if(entry.kind==="directory"){
      for await(const child of entry.values())await visit(child,path,depth+1);
    }else if(path.split("/").at(-2)?.toLowerCase()==="db"||["level.dat","world_behavior_packs.json"].includes(entry.name.toLowerCase())){
      files.push({path,file:await entry.getFile()});
    }
  }
  await visit(root,"",0);
  return prepareFolder(root.name,files);
}

// Call directly in the drop event; browsers revoke DataTransfer access after it returns.
export function prepareDrop(data:DataTransfer):Promise<WorldImport>{
  const items=Array.from(data.items).filter(item=>item.kind==="file");
  const files=Array.from(data.files);
  if(items.length>1||files.length>1)return Promise.reject(new Error("Drop one world folder or archive at a time."));
  const entry=items[0]?.webkitGetAsEntry?.() as Entry|null|undefined;
  if(entry?.isDirectory)return prepareDroppedDirectory(entry);
  const file=items[0]?.getAsFile()??files[0];
  return file?prepareArchive(file):Promise.reject(new Error("No readable world was dropped. Try a .mcworld archive."));
}
