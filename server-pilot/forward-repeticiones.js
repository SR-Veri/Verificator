(() => {
 const gate='https://veri-team-gateway.ssalgadoroa.workers.dev';
 const worker='https://veri-photos-api.ssalgadoroa.workers.dev';
 const isPath=p=>typeof p==='string'&&p.startsWith('r2:forward-v3/');
 let current=null,prompting=null;
 const urls=new Map(), ids=new WeakMap();
 const auth=(method,body,token)=>fetch(gate+'/'+method,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',redirect:'error'});
 function ask(code){
  const d=document.createElement('dialog'),form=document.createElement('form');
  const title=document.createElement('h2');title.textContent='Fotos de Veri';
  const note=document.createElement('p');note.textContent='Ingresa el PIN nuevo de Veri para guardar o ver fotos de R2.';
  const pin=document.createElement('input');pin.type='password';pin.inputMode='numeric';pin.autocomplete='current-password';pin.required=true;pin.pattern='[0-9]{6}';pin.maxLength=6;pin.setAttribute('aria-label','PIN nuevo de Veri');
  const error=document.createElement('p');error.setAttribute('role','status');
  const accept=document.createElement('button');accept.type='submit';accept.textContent='Conectar fotos';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar';
  form.append(title,note,pin,error,accept,cancel);d.append(form);document.body.append(d);
  return new Promise((resolve,reject)=>{
   let finished=false;d.addEventListener('close',()=>{pin.value='';d.remove();if(!finished)reject(new Error('No se conectó R2; vuelve a iniciar sesión para guardar la foto'));});
   cancel.onclick=()=>d.close();
   form.onsubmit=async ev=>{
    ev.preventDefault();accept.disabled=true;
    const secret=pin.value;pin.value='';
    try{
     const r=await auth('login',{code,pin:secret});if(!r.ok)throw Error('El PIN no se pudo verificar');
     const s=await r.json();if(!/^[a-f0-9]{64}$/.test(s.token||''))throw Error('Sesión no válida');
     const check=await auth('me',undefined,s.token);
     if(!check.ok||(await check.json()).code!==code)throw Error('La cuenta no coincide');
     if(!d.open){await auth('logout',{},s.token);return;}
     finished=true;resolve({code,token:s.token,expires:Date.now()+27*60*1000});d.close();
    }catch(e){if(d.open)error.textContent=e.message||'No se pudo conectar el ingreso seguro';}
    finally{accept.disabled=false;}
   };
   d.showModal();
  });
 }
 const codeOf=s=>String(s||'').trim().toUpperCase();
 async function clear(){
  const old=current;current=null;
  for(const u of urls.values())URL.revokeObjectURL(u);urls.clear();
  if(old)await auth('logout',{},old.token).catch(()=>{});
 }
 async function session(code,prompt){
  code=codeOf(code);if(!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(code))throw Error('Inicia sesión en Veri');
  if(current&&current.code===code&&current.expires>Date.now())return current.token;
  if(!prompt)return null;
  if(current&&current.code!==code)await clear();
  if(!prompting)prompting=ask(code).finally(()=>{prompting=null;});
  const s=await prompting;if(s.code!==code)throw Error('La cuenta cambió; vuelve a intentar');
  current=s;return current.token;
 }
 async function request(route,code,prompt,options){
  for(let i=0;i<2;i++){
   const s=await session(code,prompt);if(!s)return null;
   const r=await fetch(worker+route,{...options,headers:{...options.headers,Authorization:'Bearer '+s},credentials:'omit',cache:'no-store',redirect:'error'});
   if(r.ok)return r;
   if(r.status===401){await clear();if(!prompt)return null;continue;}
   const msg=await r.json().catch(()=>null);
   throw Error(msg?.error||'No se pudo guardar en R2. Conserva la foto y vuelve a intentar.');
  }throw Error('No se pudo iniciar la sesión para R2');
 }
 function operation(file,rep,provided){
  if(provided)return provided;
  let v=ids.get(file);if(!v){v=new Map();ids.set(file,v);}if(!v.has(rep))v.set(rep,crypto.randomUUID());return v.get(rep);
 }
 window.veriR2Forward=Object.freeze({isPath,clear,connect:code=>session(code,true),
  async write(file,rep,code,op){
   const p=new URLSearchParams({rep:String(rep),op:operation(file,String(rep),op)});
   const r=await request('/forward-upload?'+p,code,true,{method:'PUT',body:file,headers:{'Content-Type':file.type}});
   const v=await r.json();if(!isPath(v.path))throw Error('R2 no confirmó la ruta de la foto');
   return v.path;
  },
  async read(path,code,prompt=false){
   if(!isPath(path))return '';
   const normalized=codeOf(code);
   if((current?.code!==normalized||current.expires<=Date.now())&&urls.size)await clear();
   const k=normalized+'|'+path;if(urls.has(k))return urls.get(k);
   const r=await request('/forward-read?'+new URLSearchParams({key:path.slice(3)}),normalized,prompt,{method:'GET'});if(!r)return '';
   const blob=await r.blob();if(!blob.type.startsWith('image/'))throw Error('Archivo de R2 no válido');
   const value=URL.createObjectURL(blob);urls.set(k,value);
   if(urls.size>48){const first=urls.keys().next().value;URL.revokeObjectURL(urls.get(first));urls.delete(first);}
   return value;
  }
 });
})();
