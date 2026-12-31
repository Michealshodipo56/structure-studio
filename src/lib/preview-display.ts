import type {PreviewGrid} from "./preview-grid";
import type {PreviewMesh} from "./preview-mesh";

/** A geometry snapshot carries the source and vertical placement that were used
 * to build it. A height change must never move an already-built mesh to the
 * new height or substitute an extent wireframe for real terrain. */
export type PreviewDisplay={
 source:object;
 grid:PreviewGrid;
 mesh:PreviewMesh;
 offset:number;
 partial:boolean;
};
export type PreviewStatus={
 source:object;
 scope:object;
 message:string;
 display?:PreviewDisplay;
 error?:string;
};
export function beginPreview(previous:PreviewStatus|undefined,source:object,scope:object):PreviewStatus{
 return {source,scope,message:previous?.scope===scope&&previous.display?"Updating height preview…":"Preparing saved voxels…",display:previous?.scope===scope?previous.display:undefined};
}
/** Resolve synchronously on render, before React runs the new loading effect. */
export function visiblePreview(status:PreviewStatus,source:object,scope:object):PreviewStatus{
 return status.source===source&&status.scope===scope?status:beginPreview(status,source,scope);
}
export function publishPreview(status:PreviewStatus,source:object,patch:Partial<Omit<PreviewStatus,"source"|"scope">>):PreviewStatus{
 return status.source===source?{...status,...patch}:status;
}
