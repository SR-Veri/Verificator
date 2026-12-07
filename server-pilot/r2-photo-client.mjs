// Draft. The production app must not instantiate it until the authenticated gateway is ready.
// The gateway is responsible for validating the session, role and record, deriving the
// object key, and atomically claiming the uploaded object in the database.
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const imageTypes=new Set(['image/jpeg','image/png','image/webp','image/heic','image/heif']);
export function createR2PhotoClient({gateway,getSession,fetcher=fetch}) {
  const target=new URL(gateway);
  if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)throw new TypeError('Invalid gateway');
  const base=target.href.replace(/\/$/,'');
  const id=(s)=>{if(typeof s!=='string'||!uuid.test(s))throw new TypeError('Invalid identifier');return s;};
  async function request(path,{method='GET',body=null,type}={}) {
    const token=await getSession();
    if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Object.assign(new Error('Vuelve a iniciar sesión'),{status:401});
    const res=await fetcher(base+path,{method,body,headers:{Authorization:'Bearer '+token,...(type?{'Content-Type':type}:{})},cache:'no-store',credentials:'omit',redirect:'error'});
    if(!res.ok)throw Object.assign(new Error(res.status===401?'Vuelve a iniciar sesión':'No se pudo completar la operación de fotos'),{status:res.status});
    return res;
  }
  return Object.freeze({
    async upload(repetitionId,operationId,file){
      id(repetitionId);id(operationId);
      if(!(file instanceof Blob)||!imageTypes.has(file.type)||file.size<1||file.size>30*1024*1024)throw new TypeError('Archivo no admitido');
      const p=new URLSearchParams({operation:operationId,repetition:repetitionId,name:String(file.name||'foto').slice(0,128)});
      const response=await request('/photos?'+p,{method:'POST',body:file,type:file.type});
      const out=await response.json(); id(out.photoId);
      if(out.status!=='pendiente'||out.storage!=='r2')throw new Error('La foto no se confirmó en R2');
      return out;
    },
    async read(photoId){
      const res=await request('/photos/'+id(photoId));
      const f=await res.blob();if(!imageTypes.has(f.type))throw new Error('Tipo no admitido');
      return f;
    },
    async listReview(){return (await request('/review')).json();},
    async reviewDecision(photoId,decision,version,reason=''){
      id(photoId);
      if(!['aprobada','repetir'].includes(decision)||typeof version!=='string'||!version||version.length>128||typeof reason!=='string'||reason.length>800)throw new TypeError('Decisión inválida');
      return (await request('/review/'+photoId,{method:'POST',type:'application/json',body:JSON.stringify({decision,version,reason})})).json();
    }
  });
}
