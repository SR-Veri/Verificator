import test from 'node:test';import assert from 'node:assert/strict';import {createVeriApi} from './session-client.mjs';
test('PIN goes once to authentication service, session goes to protected photos, logout clears it',async()=>{
 const calls=[];
 const f=async(u,opt)=>{calls.push([u,opt]);return new Response(u.includes('/login')?JSON.stringify({token:'a'.repeat(64)}):'{}');};
 const client=createVeriApi({authBase:'https://auth.invalid',photoBase:'https://photos.invalid',fetcher:f});
 await client.signInPin('FAKE','406951');
 await client.photo('7d0fb3f7-d9dd-4ac7-98f2-894af46c879e');
 await client.logout();await client.info();
 assert.equal(calls[0][0],'https://auth.invalid/login');
 assert.ok(calls[0][1].body.includes('406951'));
 assert.equal(calls.slice(1).some(([,o])=>(o.body||'').includes('406951')),false);
 assert.equal(calls[2][1].headers.authorization,'Bearer '+'a'.repeat(64));
 assert.equal(calls.at(-1)[1].headers.authorization,undefined);
});
