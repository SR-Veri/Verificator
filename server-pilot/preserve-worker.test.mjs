import test from 'node:test';import assert from 'node:assert/strict';import {preserveWorker} from './preserve-worker.mjs';
test('feature off preserves all old behavior including would-be new routes',async()=>{
 let called=0;const w=preserveWorker({fetch:()=>new Response('legacy',{status:503})},{fetch:()=>{called++;return new Response('new');}});
 for(const k of ['/','/status','/sign','/forward-read','/forward-upload'])assert.equal((await w.fetch(new Request('https://x.invalid'+k),{})).status,503);
 assert.equal(called,0);
});
test('feature on still routes every previous path and leaves requests untouched',async()=>{
 const w=preserveWorker({fetch:(r,e,c)=>Response.json([r.url,e.marker,c.marker])},{fetch:()=>new Response('new')});
 const conf={VERI_FORWARD_UPLOAD:'enabled',marker:'env'};
 assert.deepEqual(await (await w.fetch(new Request('https://x.invalid/file?x=y'),conf,{marker:'context'})).json(),['https://x.invalid/file?x=y','env','context']);
 assert.equal(await (await w.fetch(new Request('https://x.invalid/forward-upload'),conf,{})).text(),'new');
});
