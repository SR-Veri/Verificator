// Draft adapter for Veri: no local PIN check, no persistent browser session token.
export function createVeriApi({authBase,photoBase,fetcher=fetch}) {
  const base=(value)=>{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw new TypeError('HTTPS service URL required');
    return u.href.replace(/\/$/,'');
  };
  const auth=base(authBase),photos=base(photoBase);
  let token=null, generation=0;
  async function json(service,route,opts={}){
    const response=await fetcher(service+'/'+route,{method:opts.body?'POST':'GET',
      headers:{...(opts.body?{'content-type':'application/json'}:{}),...(opts.token?{authorization:'Bearer '+opts.token}:{})},
      body:opts.body?JSON.stringify(opts.body):undefined,cache:'no-store',credentials:'omit',redirect:'error'});
    if(!response.ok)throw Object.assign(new Error('Solicitud no validada'),{status:response.status});
    return opts.blob?response.blob():response.json();
  }
  return Object.freeze({
    enrollPin(code,pin,invite){return json(auth,'enroll',{body:{code,pin,invite}});},
    async signInPin(code,pin){
      const req=++generation;token=null;
      const session=await json(auth,'login',{body:{code,pin}});
      if(req!==generation){
        if(/^[a-f0-9]{64}$/.test(session.token||''))await json(auth,'logout',{body:{},token:session.token});
        throw new Error('El inicio de sesión se canceló');
      }
      if(typeof session.token!=='string'||!/^[a-f0-9]{64}$/.test(session.token))throw new Error('Sesión inválida');
      token=session.token;
      return json(auth,'me',{token});
    },
    info(){return json(auth,'me',{token});},
    photo(id){if(!/^[a-f0-9-]{36}$/i.test(id))throw new TypeError('Valor inválido');return json(photos,'photo?id='+id,{token,blob:true});},
    review(){return json(photos,'review',{token});},
    async logout(){++generation;const old=token;token=null;if(old)await json(auth,'logout',{body:{},token:old});}
  });
}
