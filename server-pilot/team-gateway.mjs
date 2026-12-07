// Cloudflare Worker draft; deploy with separate secrets and trusted edge headers.
const ORIGIN='https://sr-veri.github.io';
const ROUTES=new Map([['/activate','POST'],['/login','POST'],['/logout','POST'],['/me','GET']]);
const strong=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const upstreamName='veri-team-access-v3';
const CORS={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'content-type,authorization','Vary':'Origin','Cache-Control':'no-store'};
export function makeTeamGateway({fetcher=fetch,sessionOrigin=ORIGIN}={}){
return async (req,env)=>{
  const url=new URL(req.url);
  const json=(data,status)=>Response.json(data,{status,headers:CORS});
  const allowed=ROUTES.get(url.pathname);
  if(req.headers.get('origin')!==sessionOrigin)return new Response(null,{status:403});
  if(!allowed||url.search)return json({error:'No encontrado.'},404);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});
  if(req.method!==allowed)return json({error:'Método no permitido.'},405);
  if(!strong(env.VERI_TEAM_GATEWAY_TOKEN)||!strong(env.VERI_TEAM_RATE_KEY)||env.VERI_TEAM_RATE_KEY===env.VERI_TEAM_GATEWAY_TOKEN)return json({error:'Acceso nuevo no habilitado.'},503);
  const ip=req.headers.get('CF-Connecting-IP')||'';
  if(!/^[\da-f.:]{3,64}$/i.test(ip))return json({error:'Acceso no válido.'},401);
  const upstream=new URL(env.VERI_TEAM_DB);
  if(upstream.protocol!=='https:'||!/^([a-z0-9]+)\.supabase\.co$/.test(upstream.hostname)||upstream.port||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash)return json({error:'Servicio no disponible.'},503);
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(env.VERI_TEAM_RATE_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const slot=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('veri-team\0'+ip))),v=>v.toString(16).padStart(2,'0')).join('');
  const headers={'X-Veri-Gateway-Token':env.VERI_TEAM_GATEWAY_TOKEN,'X-Veri-Network-Slot':slot};
  const token=req.headers.get('authorization');
  if(token){
    if(!/^Bearer [a-f0-9]{64}$/.test(token))return json({error:'Acceso no válido.'},401);
    headers.Authorization=token;
  }
  let body;
  if(req.method==='POST'){
    if(req.headers.get('content-type')?.split(';')[0]!=='application/json')return json({error:'Solicitud no válida.'},415);
    const r=req.body?.getReader();
    if(!r)return json({error:'Solicitud no válida.'},400);
    const data=new Uint8Array(2048);let n=0;
    for(;;){const part=await r.read();if(part.done)break;if(n+part.value.byteLength>2048){await r.cancel();return json({error:'Solicitud no válida.'},413);}data.set(part.value,n);n+=part.value.byteLength;}
    body=data.slice(0,n);
    headers['Content-Type']='application/json';
  }
  try{
    const res=await fetcher(upstream.origin+'/functions/v1/'+upstreamName+url.pathname,{headers,body,method:req.method,redirect:'manual'});
    if([301,302,303,307,308].includes(res.status)||res.status>=500)return json({error:'Servicio no disponible.'},503);
    return new Response(res.body,{status:res.status,headers:{...CORS,'Content-Type':'application/json','X-Content-Type-Options':'nosniff'}});
  }catch{return json({error:'Servicio no disponible.'},503);}
};
}
export default {fetch:makeTeamGateway()};
