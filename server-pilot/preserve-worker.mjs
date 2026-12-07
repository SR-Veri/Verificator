// A deployment adapter. All existing requests are handed back unchanged while off.
// If explicitly enabled, only the two new paths are handled by the new implementation.
export function preserveWorker(legacy,forward){
  return {fetch(req,env,ctx){
    if(env.VERI_FORWARD_UPLOAD!=='enabled')return legacy.fetch(req,env,ctx);
    const path=new URL(req.url).pathname;
    if(path!=='/forward-read'&&path!=='/forward-upload')return legacy.fetch(req,env,ctx);
    return forward.fetch(req,env,ctx);
  }};
}
