import test from 'node:test';import assert from 'node:assert/strict';import {buildWorker} from './photo-worker.mjs';
const id='dfb7c881-3657-44e0-b4b6-3dedcbd7826f';
const req=(path,method='GET',body,token=true)=>new Request('https://photos.invalid'+path,{method,body,headers:{origin:'https://sr-veri.github.io',...(token?{authorization:'Bearer '+'9'.repeat(64)}:{}),...(body?{'content-type':'application/json'}:{})}});
const base={VERI_PHOTO_RELEASE:'enabled',SUPABASE_SERVICE_ROLE_KEY:'synthetic',PHOTOS:{}};
test('closed deployment does not contact DB or storage',async()=>{
 const w=buildWorker({fetcher:()=>{throw Error('unexpected');}});
 assert.equal((await w.fetch(req('/photo/'+id),{...base,VERI_PHOTO_RELEASE:'off'})).status,503);
});
test('no sessions accepted when the database gate fails',async()=>{
 let calls=0;
 const w=buildWorker({fetcher:async()=>{calls++;return Response.json(false);}});
 assert.equal((await w.fetch(req('/review'),base)).status,503);assert.equal(calls,1);
});
test('photographer reads but cannot open the review queue or send decisions',async()=>{
 let got;
 const w=buildWorker({fetcher:async u=>{
  const fn=u.split('/').at(-1);
  if(fn==='veri_photo_release_ready_v3')return Response.json(true);
  if(fn==='veri_team_actor_v3')return Response.json([{code:'FOTO01',role:'photographer'}]);
  if(fn==='veri_find_photo_for_session_v3')return Response.json([{id,object_key:'r2:OTRO/a.jpg'}]);
  throw Error('unexpected '+fn);
 }});
 const env={...base,PHOTOS:{get:k=>{got=k;return{body:'image',httpMetadata:{contentType:'image/jpeg'}};}}};
 assert.equal((await w.fetch(req('/photo/'+id),env)).status,200);assert.equal(got,'OTRO/a.jpg');
 assert.equal((await w.fetch(req('/review'),env)).status,403);
 assert.equal((await w.fetch(req('/review','POST',JSON.stringify({id,decision:'aprobada'})),env)).status,403);
 assert.equal((await w.fetch(req('/photo/'+id,'GET',undefined,false),env)).status,401);
});
test('review delegates role, reviewer and decision verification to the database',async()=>{
 let passed;
 const w=buildWorker({fetcher:async (u,opts)=>{
  const fn=u.split('/').at(-1);
  if(fn==='veri_photo_release_ready_v3')return Response.json(true);
  if(fn==='veri_team_actor_v3')return Response.json([{code:'REV01',role:'coadmin'}]);
  if(fn==='veri_review_photo_v3'){passed=JSON.parse(opts.body);return Response.json('saved');}
  throw Error('unexpected '+fn);
 }});
 const body=JSON.stringify({id,decision:'aprobada',reviewer:'fake'});
 assert.equal((await w.fetch(req('/review','POST',body),base)).status,200);
 assert.deepEqual(Object.keys(passed),['p_digest','p_photo','p_decision','p_reason']);
});
