const ORIGIN='https://sr-veri.github.io';
const root='https://vgnpwlwkpxcumiqfmbti.supabase.co';
const CAP=30*1024*1024;
const MIME=new Map([['image/png','png'],['image/jpeg','jpg'],['image/webp','webp'],['image/heic','heic'],['image/heif','heif']]);
const GUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Access-Control-Allow-Headers':'authorization,content-type','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
const json=(status,obj)=>Response.json(obj,{status,headers});
const never=()=>json(503,{error:'Cambio a R2 no habilitado'});
const calc=async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
const userCode=c=>typeof c==='string'&&/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(c);
const pathFrom = value => {
 if(typeof value!=='string')return null;
 const key=value.startsWith('r2:')?value.slice(3):value;
 if(key.length>1024||key.includes(':')||key.includes('\\')||/[\x00-\x1f]/.test(key)||key.split('/').some(s=>!s||s==='.'||s==='..'))return null;
 return key;
};
const okMagic=(bytes,mime)=>{
 const t=(i,n)=>String.fromCharCode(...bytes.slice(i,i+n));
 if(mime==='image/jpeg')return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(mime==='image/png')return bytes[0]===137&&t(1,3)==='PNG';
 if(mime==='image/webp')return t(0,4)==='RIFF'&&t(8,4)==='WEBP';
 return t(4,4)==='ftyp'&&/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(t(8,4));
};
export const buildWorker=({fetcher=fetch}={})=>({async fetch(req,env){
 if(req.headers.get('origin')!==ORIGIN)return new Response(null,{status:403});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(env.VERI_PHOTO_RELEASE!=='enabled' || !env.PHOTOS || !env.SUPABASE_SERVICE_ROLE_KEY)return never();
 const key=env.SUPABASE_SERVICE_ROLE_KEY;
 const requestDb=async (service,opts={})=>{
   const a=await fetcher(root+'/rest/v1/'+service,{...opts,redirect:'manual',headers:{Authorization:'Bearer '+key,apikey:key,'Content-Type':'application/json',...opts.headers}});
   if(!a.ok)throw Error('Database unavailable');
   return a.json();
 };
 const rpc=(n,v={})=>requestDb('rpc/'+n,{method:'POST',body:JSON.stringify(v)});
 const route=new URL(req.url);
 try{
  if(await rpc('veri_photo_release_ready_v3')!==true)return never();
  const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token)return json(401,{error:'Inicia sesión'});
  const p_digest=await calc(new TextEncoder().encode(token));
  const actor=(await rpc('veri_team_actor_v3',{p_digest}))?.[0];
  if(!userCode(actor?.code))return json(401,{error:'Inicia sesión'});
  const role=actor.role, canReview=role==='admin'||role==='coadmin';
  const match=route.pathname.match(/^\/photo\/([a-f0-9-]{36})$/i);
  if(req.method==='GET'&&match&&GUID.test(match[1])){
   const f=(await rpc('veri_find_photo_for_session_v3',{p_digest,p_photo:match[1]}))?.[0];
   const objectKey=pathFrom(f?.object_key);
   if(!objectKey)return json(404,{error:'Foto no encontrada'});
   const object=await env.PHOTOS.get(objectKey);
   const type=object?.httpMetadata?.contentType;
   if(!object||!MIME.has(type))return json(404,{error:'Foto no encontrada'});
   return new Response(object.body,{status:200,headers:{...headers,'Content-Type':type}});
  }
  if(route.pathname==='/review' && req.method==='GET'){
   if(!canReview)return json(403,{error:'Sin permiso de revisión'});
   const p=new URLSearchParams({select:'id,repeticion_id,nombre_archivo,estado_revision,motivo_devolucion',estado_revision:'eq.pendiente',order:'fecha_subida.asc,id.asc',limit:'50'});
   return json(200,{photos:await requestDb('repeticion_fotos?'+p)});
  }
  if(route.pathname==='/review' && req.method==='POST'){
   if(!canReview)return json(403,{error:'Sin permiso de revisión'});
   const text=await req.text();if(text.length>2400)return json(413,{error:'Solicitud no válida'});
   const b=JSON.parse(text);
   if(typeof b.id!=='string'||!GUID.test(b.id))return json(400,{error:'Solicitud no válida'});
   const outcome=await rpc('veri_review_photo_v3',{p_digest,p_photo:b.id,p_decision:b.decision??null,p_reason:b.reason??null});
   return json(({saved:200,forbidden:403,not_pending:409,invalid:400})[outcome]||503,{ok:outcome==='saved'});
  }
  if(req.method==='POST'&&['/claim','/submit'].includes(route.pathname)){
   const text=await req.text();if(text.length>24000)return json(413,{error:'Solicitud no válida'});
   const b=JSON.parse(text);if(typeof b.id!=='string'||!GUID.test(b.id))return json(400,{error:'Solicitud no válida'});
   if(route.pathname==='/claim')return json(200,await rpc('veri_r2_claim',{p_id:b.id,p_code:actor.code}));
   if(!Array.isArray(b.paths)||b.paths.length<1||b.paths.length>50||b.paths.some(x=>typeof x!=='string'||!x.startsWith('r2:'+actor.code+'/'+b.id+'/')||!pathFrom(x)))return json(400,{error:'Solicitud no válida'});
   if(b.replaces!=null&&(!Array.isArray(b.replaces)||b.replaces.length!==b.paths.length||b.replaces.some(x=>x!==null&&(typeof x!=='string'||!GUID.test(x)))))return json(400,{error:'Solicitud no válida'});
   return json(200,await rpc('veri_r2_submit',{p_id:b.id,p_code:actor.code,p_paths:b.paths,p_replaces:b.replaces??null}));
  }
  if(req.method==='PUT'&&route.pathname==='/upload'){
   const repetition=route.searchParams.get('repetition')||'',op=route.searchParams.get('operation')||'';
   const mime=req.headers.get('Content-Type')||'', bytes=Number(req.headers.get('Content-Length'));
   if(!GUID.test(repetition)||!GUID.test(op)||!MIME.has(mime)||!Number.isInteger(bytes)||bytes<1||bytes>CAP)return json(400,{error:'Foto inválida'});
   const objectKey=actor.code+'/'+repetition+'/'+op+'.'+MIME.get(mime);
   const data=new Uint8Array(bytes);let pos=0;const reader=req.body?.getReader();if(!reader)return json(400,{error:'Foto inválida'});
   while(true){const item=await reader.read();if(item.done)break;if(pos+item.value.length>bytes){await reader.cancel();return json(413,{error:'Foto inválida'});}data.set(item.value,pos);pos+=item.value.length;}
   if(pos!==bytes||!okMagic(data,mime))return json(400,{error:'Foto inválida'});
   const hash=await calc(data);
   const found=async()=>{const path=new URLSearchParams({select:'owner_code,repeticion_id,status,mime,bytes',object_key:'eq.'+objectKey,limit:'1'});return (await requestDb('veri_r2_uploads?'+path))?.[0];};
   let upload=await found();
   if(!upload){
    try{await rpc('veri_r2_reserve',{p_id:repetition,p_code:actor.code,p_key:objectKey,p_name:(route.searchParams.get('name')||'foto').slice(0,100),p_mime:mime,p_bytes:bytes});}
    catch{if(!await found())return json(409,{error:'No se pudo reservar la foto'});}
    upload=await found();
   }
   if(!upload||upload.owner_code!==actor.code||upload.repeticion_id!==repetition||upload.mime!==mime||Number(upload.bytes)!==bytes||!['uploading','ready','submitted'].includes(upload.status))return json(409,{error:'Operación no válida'});
   let object=await env.PHOTOS.head(objectKey);
   if(!object&&upload.status==='uploading')object=await env.PHOTOS.put(objectKey,data,{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:mime},customMetadata:{sha256:hash}});
   if(!object)object=await env.PHOTOS.head(objectKey);
   if(!object||object.size!==bytes||object.customMetadata?.sha256!==hash)return json(409,{error:'La operación ya tiene otro archivo'});
   if(upload.status==='uploading'){
    const done=await rpc('veri_r2_finish',{p_key:objectKey,p_code:actor.code});
    if(!done?.ok){upload=await found();if(!['ready','submitted'].includes(upload?.status))return json(409,{error:'No se pudo cerrar la subida'});}
   }
   return json(200,{ok:true,path:'r2:'+objectKey});
  }
  return json(404,{error:'Ruta no encontrada'});
 }catch{return json(503,{error:'Acción no disponible'});}
}});
export default buildWorker();
