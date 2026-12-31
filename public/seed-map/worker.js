/* Studio's own shaded biome overview. No saved world data, external calls or
   exact block geometry is represented by this worker. MIT Cubiomes engine. */
const palettes={
  0:0x437cb8,1:0x7ca457,2:0xcfb77e,3:0x879875,4:0x638c4d,5:0x527f5c,6:0x667e4e,7:0x437cb8,
  10:0x90bed5,11:0x92bed2,12:0xd4e9ed,13:0xc7d9df,14:0x9b8c9e,15:0x9b8c9e,16:0xcfb77e,
  17:0xcfb77e,18:0x638c4d,19:0x527f5c,20:0x879875,21:0x4f803b,22:0x4f803b,23:0x68954b,
  24:0x3869a4,25:0x9a9389,26:0xe1ddd0,27:0x779858,28:0x779858,29:0x456d3d,
  30:0x9ab7af,31:0xa7c2bc,32:0x567d52,33:0x567d52,34:0x6f8c64,35:0xa3ac60,36:0xa3ac60,
  37:0xbc7950,38:0xb48b60,39:0xbb8658,44:0x4f94c1,45:0x4c88bd,46:0x4779b0,47:0x3f7bac,
  48:0x366aa1,49:0x356197,50:0x6c94b8,129:0x8cac61,130:0xcfb77e,131:0x8c9685,132:0x77a466,
  133:0x557e58,134:0x667e4e,140:0xd4e9ed,149:0x4f803b,151:0x68954b,155:0x769760,156:0x769760,
  157:0x456d3d,158:0x9ab7af,160:0x526e51,161:0x526e51,162:0x8c9685,163:0x9fa65c,164:0x9fa65c,
  165:0xbb7952,166:0xb48b60,167:0xbb8658,168:0x5e934a,169:0x5e934a,174:0x989080,175:0x5b8650,
  177:0x8caf64,178:0xb0c8bc,179:0xd4e9ed,180:0xc4d4dd,181:0xcbdde6,182:0x989991,
  183:0x64766c,184:0x607b49,185:0xb1a184,186:0x9ba69d,187:0xb9af84,188:0x709055
};
const sea=new Set([0,7,10,11,24,44,45,46,47,48,49,50]);
let currentSeed='',enginePromise;
async function init(){
 const res=await fetch('/seed-map/bedrock-biomes.wasm.gz?v=2',{cache:'force-cache'});
 if(!res.ok)throw Error('Seed overview engine could not load.');
 let bytes=new Uint8Array(await res.arrayBuffer());
 if(bytes[0]===31&&bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
 const unsupported=()=>8;
 const {instance}=await WebAssembly.instantiate(bytes,{wasi_snapshot_preview1:{fd_close:unsupported,fd_fdstat_get:unsupported,fd_seek:unsupported,fd_write:unsupported,proc_exit:()=>{throw Error('Seed overview engine stopped.')}}});
 instance.exports._initialize();return instance.exports;
}
self.onmessage=async ({data:m})=>{
 try{
  const e=await (enginePromise??=init());
  const seedKey=m.seed+'/'+m.version+'/'+m.dimension;
  if(seedKey!==currentSeed){const seed=BigInt.asUintN(64,BigInt(m.seed));if(!e.studio_seed(Number(seed&0xffffffffn),Number(seed>>32n),m.version,m.dimension))throw Error('Unsupported seed-map version');currentSeed=seedKey;}
  const {w,h,step,x,z}=m.frame;
  const count=e.studio_sample(x/4,z/4,w,h,step/4);
  if(count!==w*h)throw Error('Seed overview bounds unavailable');
  const ids=new Uint8Array(e.memory.buffer,e.studio_biomes(),count),heights=new Int16Array(e.memory.buffer,e.studio_heights(),count);
  const pixels=new Uint8ClampedArray(count*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x,biome=ids[i],color=m.dimension===2?(biome===255?0x211c30:0xd6cf9a):(palettes[biome]??0x7c916e),water=m.dimension!==2&&sea.has(biome);
   const west=heights[y*w+Math.max(0,x-1)],north=heights[Math.max(0,y-1)*w+x],alt=heights[i];
   const shade=m.dimension===2&&biome===255?1:water?Math.max(.8,Math.min(1.06,1+(alt-63)*.005)):Math.max(.68,Math.min(1.25,1+(alt-(west+north)/2)*.012+(alt-64)*.0007));
   const at=i*4;pixels[at]=(color>>16&255)*shade;pixels[at+1]=(color>>8&255)*shade;pixels[at+2]=(color&255)*shade;pixels[at+3]=255;
  }
  self.postMessage({id:m.id,frame:m.frame,pixels:pixels.buffer},[pixels.buffer]);
 }catch(e){self.postMessage({id:m.id,error:e instanceof Error?e.message:'Seed overview unavailable.'});}
};
