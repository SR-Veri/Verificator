import test from 'node:test';import assert from 'node:assert/strict';import {createR2PhotoClient} from './r2-photo-client.mjs';
const r='7d0fb3f7-d9dd-4ac7-98f2-894af46c879e', f='46b5194c-74c9-43a2-abef-984403d2b4e3', op='61897d0a-604c-44ca-afac-01798f260784';
test('without a valid session no network or fallback',async()=>{
 let sends=0;
 const c=createR2PhotoClient({gateway:'https://photo.invalid',getSession:()=>null,fetcher:async()=>{sends++;}});
 await assert.rejects(c.read(f),e=>e.status===401);assert.equal(sends,0);
});
test('the upload stays idempotent by client operation ID and never writes a duplicate legacy row',async()=>{
 const calls=[];const c=createR2PhotoClient({gateway:'https://photo.invalid',getSession:()=> 'f'.repeat(64),fetcher:async(url,opts)=>{calls.push([url,opts]);return Response.json({photoId:f,status:'pendiente',storage:'r2'});}});
 const src=new Blob(['file'],{type:'image/png'});await c.upload(r,op,src);await c.upload(r,op,src);
 assert.equal(calls.length,2);assert.equal(calls[0][0],calls[1][0]);assert.match(calls[0][0],new RegExp(op));assert.equal(calls[0][1].body,src);assert.equal(calls[0][1].headers.Authorization,'Bearer '+'f'.repeat(64));
});
test('denied review stays denied and request never supplies role or reviewer',async()=>{
 const c=createR2PhotoClient({gateway:'https://photo.invalid',getSession:()=> 'f'.repeat(64),fetcher:async(url,opts)=>{const body=JSON.parse(opts.body);assert.deepEqual(Object.keys(body),['decision','version','reason']);return new Response(null,{status:403});}});
 await assert.rejects(c.reviewDecision(f,'aprobada','v1'),e=>e.status===403);
});
