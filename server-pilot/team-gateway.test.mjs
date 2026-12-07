import {test} from 'node:test';import assert from 'node:assert/strict';import {makeTeamGateway} from './team-gateway.mjs';
const env={VERI_TEAM_DB:'https://fake.supabase.co',VERI_TEAM_GATEWAY_TOKEN:'1'.repeat(64),VERI_TEAM_RATE_KEY:'e'.repeat(64)};
const req=(path,extra={})=>new Request('https://stub.invalid'+path,{method:'POST',body:'{}',headers:{origin:'https://sr-veri.github.io','content-type':'application/json','cf-connecting-ip':'192.0.2.1',...extra}});
test('permitted path injects server token, ignores spoofed browser headers',async()=>{
 const gateway=makeTeamGateway({fetcher:async(url,opts)=>{
   assert.equal(url,'https://fake.supabase.co/functions/v1/veri-team-access-v3/activate');assert.equal(opts.headers['X-Veri-Gateway-Token'],env.VERI_TEAM_GATEWAY_TOKEN);
   assert.match(opts.headers['X-Veri-Network-Slot'],/^[0-9a-f]{64}$/);assert.notEqual(opts.headers['X-Veri-Network-Slot'],'forged');
   assert.equal(opts.redirect,'manual');return Response.json({ok:true});}});
 const r=await gateway(req('/activate',{'x-veri-network-slot':'forged','x-veri-gateway-token':'forged'}),env);
 assert.equal(r.status,200);assert.equal(r.headers.has('X-Veri-Gateway-Token'),false);
});
test('foreign origin and arbitrary path blocked before upstream',async()=>{
 const gateway=makeTeamGateway({fetcher:async()=>{throw Error('unexpected call');}});
 assert.equal((await gateway(req('/activate',{origin:'https://evil.invalid'}),env)).status,403);
 assert.equal((await gateway(req('/anything'),env)).status,404);
 assert.equal((await gateway(req('/activate'),{})).status,503);
});
