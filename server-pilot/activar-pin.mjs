// Activation link secrets must arrive in the fragment, never in URL query parameters.
export function inviteFrom(fragment) {
  const p=new URLSearchParams(fragment.startsWith('#')?fragment.slice(1):fragment);
  if(p.getAll('code').length!==1||p.getAll('invite').length!==1)return null;
  const code=p.get('code'),invite=p.get('invite');
  return /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(code)&&/^[a-f0-9]{64}$/.test(invite)?{code,invite}:null;
}
export function pinUsable(a,b){
  return typeof a==='string'&&/^\d{6}$/.test(a)&&a===b&&!/^([0-9])\1{5}$/.test(a)&&!['123456','654321','123123','121212'].includes(a);
}
if(typeof document!=='undefined'){
  let ticket=inviteFrom(location.hash);
  if(location.hash)history.replaceState(null,'',location.pathname);
  const form=document.getElementById('pin'),controls=form.querySelector('fieldset');
  const status=document.getElementById('status'),one=document.getElementById('one'),two=document.getElementById('two');
  const route=document.querySelector('meta[name="veri-activation-route"]')?.content;
  // Release configuration pins the exact URL and CSP. This branch deliberately has no destination.
  const safeRoute=typeof route==='string'&&route==='https://veri-team-gateway.ssalgadoroa.workers.dev/activate';
  if(ticket&&safeRoute&&window.top===window.self){
    controls.disabled=false;status.textContent='';
    form.onsubmit=async event=>{
      event.preventDefault();const pin=one.value,confirm=two.value;form.reset();
      if(!pinUsable(pin,confirm)){status.textContent='Usa el mismo PIN de seis números en ambos campos. Evita secuencias fáciles.';return;}
      controls.disabled=true;status.textContent='Guardando tu PIN…';
      try{
        const res=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...ticket,pin}),cache:'no-store',credentials:'omit',redirect:'error'});
        if(!res.ok || (await res.json()).ok!==true)throw new Error('No confirmado');
        ticket=null;status.textContent='PIN guardado. Ya puedes volver a Veri e iniciar sesión con tu PIN nuevo.';
      }catch{status.textContent='No se pudo confirmar el cambio. Si el enlace venció, pide uno nuevo.';controls.disabled=false;}
    };
  }
}
