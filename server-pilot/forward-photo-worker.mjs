const ORIGIN='https://sr-veri.github.io',DB='https://vgnpwlwkpxcumiqfmbti.supabase.co/rest/v1/rpc/';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, max=30*1024*1024;
const mimeSet=new Set(['image/jpeg','image/png','image/webp','image/heic','image/heif']);
const C={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'authorization,content-type','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff',Vary:'Origin'};
const out=(status,obj)=>Response.json(obj,{status,headers:C});
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
function kind(b,m) {
 const p=(i,n)=>String.fromCharCode(...b.slice(i,i+n));
 if(m==='image/jpeg')return b[0]===255&&b[1]===216&&b[2]===255;
 if(m==='image/png')return b[0]===137&&p(1,3)==='PNG';
 if(m==='image/webp')return p(0,4)==='RIFF'&&p(8,4)==='WEBP';
 return p(4,4)==='ftyp'&&/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(p(8,4));
}
export const makeForwardPhoto=({fetcher=fetch}={})=>({async fetch(req,env){
 const u=new URL(req.url);
 if(!['/forward-upload','/forward-read'].includes(u.pathname)||req.headers.get('origin')!==ORIGIN)return out(503,{error:'Servicio anterior no disponible'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:C});
 if(env.VERI_FORWARD_UPLOAD!=='enabled'||!env.SUPABASE_SERVICE_ROLE_KEY||!env.PHOTOS)return out(503,{error:'Subidas a R2 no activadas'});
 const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 if(!token)return out(401,{error:'Inicia sesión para usar R2'});
 const service=env.SUPABASE_SERVICE_ROLE_KEY;
 async function rpc(name,params){
   const r=await fetcher(DB+name,{method:'POST',headers:{authorization:'Bearer '+service,apikey:service,'Content-Type':'application/json'},body:JSON.stringify(params),redirect:'manual'});
   if(!r.ok)throw Error('DB');return r.json();
 }
 try{
  const p_digest=await sha(new TextEncoder().encode(token));
  if(req.method==='GET'&&u.pathname==='/forward-read'){
   const p_key=u.searchParams.get('key')||'';
   if(!/^forward-v3\/[A-Z0-9_-]{1,32}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp|heic|heif)$/i.test(p_key))return out(404,{error:'Foto no encontrada'});
   if((await rpc('veri_forward_read_v3',{p_digest,p_key}))!==true)return out(403,{error:'Foto no disponible'});
   const result=await env.PHOTOS.get(p_key), mime=result?.httpMetadata?.contentType;
   if(!result||!mimeSet.has(mime))return out(404,{error:'Foto no encontrada'});
   return new Response(result.body,{headers:{...C,'Content-Type':mime}});
  }
  if(req.method!=='PUT'||u.pathname!=='/forward-upload')return out(405,{error:'Acción no disponible'});
  if(!(await rpc('veri_team_actor_v3',{p_digest}))?.[0]?.code)return out(401,{error:'Inicia sesión para usar R2'});
  const p_rep=u.searchParams.get('rep')||'',p_op=u.searchParams.get('op')||'';
  const p_mime=req.headers.get('content-type')||'', size=Number(req.headers.get('content-length'));
  if(!uuid.test(p_rep)||!uuid.test(p_op)||!mimeSet.has(p_mime)||!Number.isInteger(size)||size<1||size>max)return out(400,{error:'Foto inválida'});
  const bytes=new Uint8Array(size);let got=0;
  const rd=req.body?.getReader();if(!rd)return out(400,{error:'Foto inválida'});
  while(true){const n=await rd.read();if(n.done)break;if(got+n.value.length>size){await rd.cancel();return out(413,{error:'Foto inválida'});}bytes.set(n.value,got);got+=n.value.length;}
  if(got!==size||!kind(bytes,p_mime))return out(400,{error:'Foto inválida'});
  const p_sha=await sha(bytes);const v=(await rpc('veri_forward_reserve_v3',{p_digest,p_rep,p_op,p_mime,p_bytes:size,p_sha}))?.[0];
  if(!v?.object_key)return out(409,{error:'La repetición no está asignada a tu cuenta o la foto cambió'});
  const k=v.object_key;
  let existing=await env.PHOTOS.head(k);
  if(!existing&&!v.ready)existing=await env.PHOTOS.put(k,bytes,{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:p_mime},customMetadata:{sha256:p_sha}});
  if(!existing)existing=await env.PHOTOS.head(k);
  if(!existing||existing.size!==size||existing.customMetadata?.sha256!==p_sha)return out(409,{error:'No se confirmó el archivo'});
  const finished=(await rpc('veri_forward_finish_v3',{p_digest,p_op,p_sha}))?.[0];
  if(finished?.object_key!==k)return out(503,{error:'Foto sin confirmar; vuelve a intentar'});
  return out(200,{path:'r2:'+k});
 }catch{return out(503,{error:'No se pudo guardar en R2; conserva la foto y vuelve a intentar'});}
}});
export default makeForwardPhoto();
