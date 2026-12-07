import test from 'node:test';import assert from 'node:assert/strict';import {makeForwardPhoto} from './forward-photo-worker.mjs';
const id='7d0fb3f7-d9dd-4ac7-98f2-894af46c879e', op='aa65e7de-6a38-41ef-8e28-d5e0f75fbb97', path='forward-v3/PHOTO/'+id+'/'+op+'.jpg';
const bytes=Uint8Array.of(255,216,255,224,34);
let objects=new Map(),written=0,ready=false;
const env={VERI_FORWARD_UPLOAD:'enabled',SUPABASE_SERVICE_ROLE_KEY:'private-fake',PHOTOS:{
 head:k=>objects.get(k),
 put:(k,body,opts)=>{assert.equal(opts.onlyIf.get('If-None-Match'),'*');if(objects.has(k))return null;written++;const o={size:body.length,body,customMetadata:opts.customMetadata,httpMetadata:opts.httpMetadata};objects.set(k,o);return o;},
 get:k=>objects.get(k)
}};
const worker=makeForwardPhoto({fetcher:async (u,o)=>{
 const method=u.split('/').at(-1),params=JSON.parse(o.body);
 assert.notEqual(params.p_digest,'a'.repeat(64));
 if(method==='veri_team_actor_v3')return Response.json([{code:'PHOTO',role:'photographer'}]);
 if(method==='veri_forward_reserve_v3')return Response.json([{object_key:path,ready}]);
 if(method==='veri_forward_finish_v3'){ready=true;return Response.json([{object_key:path}]);}
 if(method==='veri_forward_read_v3')return Response.json(ready&&params.p_key===path);
 throw Error(method);
}});
const request=(url,method='GET',body)=>new Request('https://demo.invalid'+url,{method,body,headers:{origin:'https://sr-veri.github.io',authorization:'Bearer '+'a'.repeat(64),...(body?{'content-type':'image/jpeg','content-length':String(body.length)}:{})}});
test('save goes only to R2; deterministic retry never overwrites',async()=>{
 const u='/forward-upload?rep='+id+'&op='+op;
 const r=await worker.fetch(request(u,'PUT',bytes),env);
 assert.equal(r.status,200);assert.equal((await r.json()).path,'r2:'+path);
 assert.equal((await worker.fetch(request(u,'PUT',bytes),env)).status,200);assert.equal(written,1);
 assert.equal((await worker.fetch(request(u,'PUT',Uint8Array.of(255,216,255,225,23)),env)).status,409);
});
test('read is limited to the ready forward prefix and requires session',async()=>{
 const p='/forward-read?key='+encodeURIComponent(path);
 const r=await worker.fetch(request(p),env);assert.equal(r.status,200);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),bytes);
 assert.equal((await worker.fetch(request('/forward-read?key=old/sensitive.jpg'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://demo.invalid'+p,{headers:{origin:'https://sr-veri.github.io'}}),env)).status,401);
});
test('flag off never writes',async()=>{
 assert.equal((await worker.fetch(request('/forward-upload?rep='+id+'&op='+op,'PUT',bytes),{...env,VERI_FORWARD_UPLOAD:'off'})).status,503);
 assert.equal(written,1);
});
