"use client";

import {useEffect,useRef,useState} from "react";
import {getFolderPicker,type WorldImport} from "@/lib/world-import";

type Props={
  open:boolean; candidate:WorldImport|null; checking:boolean; importing:string; error:string;
  onClose():void; onArchive(file:File):void; onFolder():void;
  onDrop(data:DataTransfer):void; onReset():void; onImport(generateMissing:boolean):void;
};
function ImportIcon({folder=false}:{folder?:boolean}){
  return <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">{folder?<path d="M3 6h7l2 3h9v11H3zM3 6V4h7l2 3"/>:<path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/>}</svg>;
}
export default function WorldImportDialog({open,candidate,checking,importing,error,onClose,onArchive,onFolder,onDrop,onReset,onImport}:Props){
  const dialog=useRef<HTMLDialogElement>(null),archive=useRef<HTMLInputElement>(null);
  const [canBrowse,setCanBrowse]=useState(false),[drag,setDrag]=useState(false),[generateMissing,setGenerateMissing]=useState(true);
  const busy=checking||!!importing;
  useEffect(()=>setCanBrowse(!!getFolderPicker()),[]);
  useEffect(()=>{
    const el=dialog.current;
    if(open&&el&&!el.open){setGenerateMissing(true);el.showModal();}
    if(!open&&el?.open)el.close();
    if(!open)setDrag(false);
  },[open]);
  return <dialog ref={dialog} className="world-import-dialog" aria-labelledby="world-import-title" onCancel={e=>{e.preventDefault();if(!checking)onClose();}} onClick={e=>{if(e.target===e.currentTarget&&!checking&&!importing)onClose();}}>
    <div className="import-body">
      <header className="import-heading"><div className="import-mark" aria-hidden="true"><ImportIcon folder/></div><div><span className="import-eyebrow">World Explorer</span><h2 id="world-import-title">Open a world</h2></div><button className="import-close" aria-label="Close import" disabled={checking} onClick={onClose}>×</button></header>
      <p className="import-intro">Choose a Bedrock save. Your saved blocks and world files stay on this device.</p>
      <input ref={archive} type="file" hidden accept=".mcworld,.zip,application/zip" onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value="";if(file)onArchive(file);}}/>
      {candidate?<div className="import-selection"><div className="import-selected-icon"><ImportIcon folder={candidate.kind==="folder"}/></div><div><span className="import-eyebrow">Ready to open</span><strong>{candidate.name}</strong><small>{candidate.files.size.toLocaleString()} database files · {(candidate.bytes/(candidate.bytes>=1073741824?1073741824:1048576)).toFixed(2)} {candidate.bytes>=1073741824?"GiB":"MiB"}</small></div><button className="import-change" disabled={busy} onClick={onReset}>Change</button></div>:
      <div className={"import-drop"+(drag?" is-dragging":"")} onDragOver={e=>{e.preventDefault();if(!busy)setDrag(true);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDrag(false);}} onDrop={e=>{e.preventDefault();setDrag(false);if(!busy)onDrop(e.dataTransfer);}}>
        <ImportIcon folder/><b>Drop your world folder or archive</b><span>Drag the folder containing <code>db</code>, or a .mcworld / ZIP file.</span><div className="import-actions"><button className="button" disabled={busy} onClick={()=>archive.current?.click()}>Choose archive</button>{canBrowse&&<button className="outline" disabled={busy} onClick={onFolder}>Browse folder</button>}</div>
        {canBrowse&&<small>For large worlds, choose the folder. Browsing may require browser read permission.</small>}
        {!canBrowse&&<small>On mobile, use a .mcworld or ZIP archive.</small>}
      </div>}
      {candidate&&<label className="import-terrain-option"><input type="checkbox" checked={generateMissing} disabled={busy} onChange={e=>setGenerateMissing(e.target.checked)}/><span><b>Fill unexplored terrain automatically</b><small>Builds a continuous seed overview on your device. Only native block-detail requests send your seed and selected coordinates to Studio; saved blocks always take priority.</small></span></label>}
      {busy&&<p className="import-progress" role="status"><span className="import-spinner"/>{checking?"Checking world files…":importing}</p>}
      {error&&<p className="import-error" role="alert">{error}</p>}
      <div className="import-footer"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3"/></svg>Private · local processing</span><div><button className="outline" disabled={checking} onClick={onClose}>{importing?"Cancel opening":"Cancel"}</button><button className="button" disabled={!candidate||busy} onClick={()=>onImport(generateMissing)}>Open world →</button></div></div>
    </div>
  </dialog>;
}
