"use client";

import {Component,useEffect,useState,type ReactNode} from "react";

export function previewFailureKind(error:unknown):"chunk"|"graphics"|"other"{
 const message=error instanceof Error?error.name+" "+error.message:String(error);
 return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message)?"chunk":
 /WebGL|context lost|GPU|renderer/i.test(message)?"graphics":"other";
}
class PreviewBoundary extends Component<{children:ReactNode;fallback:(error:unknown)=>ReactNode;onError:(error:unknown)=>void},{failed:boolean;error?:unknown}>{
 state:{failed:boolean;error?:unknown}={failed:false};
 static getDerivedStateFromError(error:unknown){return {failed:true,error};}
 componentDidCatch(error:unknown){this.props.onError(error);}
 render(){return this.state.failed?this.props.fallback(this.state.error):this.props.children;}
}
/** The viewer is isolated from the imported world, selection and export panel.
 * A browser renderer or lazy chunk failure never tears down the whole editor. */
export default function PreviewRecovery({children,onBack,resetKey}:{children:(safe:boolean)=>ReactNode;onBack:()=>void;resetKey:number}){
 const [attempt,setAttempt]=useState(0),[safe,setSafe]=useState(false);
 useEffect(()=>{setAttempt(0);setSafe(false);},[resetKey]);
 return <PreviewBoundary key={resetKey+":"+attempt} onError={error=>{if(!safe&&previewFailureKind(error)==="graphics"){setSafe(true);setAttempt(n=>n+1);}}} fallback={error=>{
  const kind=previewFailureKind(error);
  return <section className="preview-recovery" role="alert" aria-label="3D preview recovery">
   <strong>{kind==="chunk"?"3D viewer couldn’t load":kind==="graphics"?"Graphics renderer stopped":"3D preview couldn’t open"}</strong>
   <p>{kind==="chunk"?"The site may have updated while your world was open. Your selection and export controls are still available.":"Your imported world and exact export are still available. Try the lighter renderer or return to the map."}</p>
   <div><button type="button" onClick={()=>{setSafe(true);setAttempt(n=>n+1);}}>Retry 3D in safe mode</button><button type="button" onClick={onBack}>Back to workspace</button></div>
   {kind==="chunk"&&<small>If retry fails, export or note your selection before refreshing and reopening the world.</small>}
  </section>;
 }}>{children(safe)}</PreviewBoundary>;
}

/** Keep the imported world in the parent when a map asset/canvas fails. */
export function MapRecovery({children,onBack}:{children:(lightweight:boolean)=>ReactNode;onBack:()=>void}){
 const [attempt,setAttempt]=useState(0),[lightweight,setLightweight]=useState(false);
 return <PreviewBoundary key={attempt} onError={()=>{}} fallback={error=><section className="preview-recovery" role="alert" aria-label="Map recovery">
  <strong>World map couldn’t open</strong>
  <p>{previewFailureKind(error)==="chunk"?"A map asset could not load.":"The browser could not finish drawing this world."} Your original save remains unchanged and the indexed world is still open.</p>
  <div><button type="button" onClick={()=>{setLightweight(true);setAttempt(n=>n+1);}}>Retry map in lightweight mode</button><button type="button" onClick={onBack}>Back to workspace</button></div>
  <small>If the browser cannot recover, refresh and reopen the world.</small>
 </section>}>{children(lightweight)}</PreviewBoundary>;
}
