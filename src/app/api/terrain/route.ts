import {ENGINE_VERSION,validateTerrainRequest,type TerrainTile} from "@/lib/seed-terrain";
import {generateTerrain} from "@/lib/server/bedrock-runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=240;
let busy=false;
const cache=new Map<string,TerrainTile[]>();
const recent:number[]=[];
function enabled(){return process.env.STUDIO_NATIVE_GENERATION==="1"||process.env.VERCEL_ENV==="preview"||!!process.env.STUDIO_BDS_DIR;}
export function GET(){return Response.json({enabled:enabled(),version:ENGINE_VERSION});}
export async function POST(req:Request){
 if(!enabled())return Response.json({error:"Seed generation is not enabled on this deployment."},{status:503});
 const origin=req.headers.get("origin"),site=req.headers.get("sec-fetch-site"),host=req.headers.get("host");
 let sameOrigin=false;try{const supplied=new URL(origin??"");sameOrigin=(origin===new URL(req.url).origin||supplied.host===host)&&(supplied.protocol==="https:"||(supplied.protocol==="http:"&&["localhost","127.0.0.1"].includes(supplied.hostname)))&&(!site||site==="same-origin");}catch{}
 if(!sameOrigin)return Response.json({error:"Request must come from Studio."},{status:403});
 let data;try{const reader=req.body?.getReader();if(!reader)throw Error();let raw="",bytes=0;const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>2048){await reader.cancel();throw Error();}raw+=decoder.decode(value,{stream:true});}data=validateTerrainRequest(JSON.parse(raw+decoder.decode()));}catch{return Response.json({error:"Invalid terrain request."},{status:400});}
 const key=JSON.stringify(data),cached=cache.get(key);if(cached)return Response.json({source:"bedrock-seed",version:ENGINE_VERSION,tiles:cached});
 while(recent.length&&recent[0]<Date.now()-60000)recent.shift();
 if(busy||recent.length>=4)return Response.json({error:"Generator is busy. Try again in a minute."},{status:429,headers:{"Retry-After":"60"}});
 busy=true;recent.push(Date.now());
 try{const tiles=await generateTerrain(data);if(cache.size>=32)cache.delete(cache.keys().next().value!);cache.set(key,tiles);return Response.json({source:"bedrock-seed",version:ENGINE_VERSION,tiles});}catch(e){console.error("Seed terrain unavailable:",e instanceof Error?e.message:"unknown");return Response.json({error:"The Bedrock terrain engine is unavailable. Saved terrain is unaffected."},{status:503});}finally{busy=false;}
}
