import {test} from 'node:test';import assert from 'node:assert/strict';import {createPinServer} from './pin-server.mjs';
const rows=new Map(), sess=new Map(), limits=new Map(), ip=new Map(), validProof='a'.repeat(64);
let allowedEnroll=true,now=Date.now();
const limit=(map,max)=>async({key})=>{const n=(map.get(key)||0)+1;map.set(key,n);return n<=max;};
let server=createPinServer({pepper:Buffer.alloc(32,8),rate:{account:limit(limits,5),ip:limit(ip,25)},registry:{get:c=>rows.get(c),enroll:x=>{if(!allowedEnroll||x.code!=='TEST')return false;allowedEnroll=false;rows.set(x.code,{version:3,active:true,salt:x.salt,verifier:x.verifier,revision:1});return true;}},sessions:{mintIfCurrent:x=>{if(x.credentialVersion!==rows.get(x.code)?.revision)return false;sess.set(x.digest,x);return true;},revoke:x=>sess.delete(x)},now:()=>now});
const login=(pin,code='TEST',serverIp='test-ip')=>server.login({code,pin,serverIp});
test('PIN cannot be enrolled with common value, insecure proof or account mismatch',async()=>{
 assert.deepEqual(await server.enroll({code:'test',pin:'123456',proof:validProof}),{ok:false});
 assert.deepEqual(await server.enroll({code:'test',pin:'804273',proof:'bad proof'}),{ok:false});
 assert.deepEqual(await server.enroll({code:'other',pin:'804273',proof:validProof}),{ok:false});
});
test('PIN without passkey can log in only after one-time activation',async()=>{
 assert.deepEqual(await login('804273'),{ok:false});
 assert.deepEqual(await server.enroll({code:'test',pin:'804273',proof:validProof}),{ok:true});
 assert.deepEqual(await server.enroll({code:'test',pin:'804274',proof:validProof}),{ok:false});
 assert.equal(rows.get('TEST').verifier.includes('804273'),false);
 const x=await login('804273');assert.equal(x.ok,true);
 assert.match(x.token,/^[a-f0-9]{64}$/);assert.equal(sess.has(x.token),false);
 assert.equal([...sess.values()][0].method,'verified_pin');
 await server.logout(x.token);assert.equal(sess.size,0);
});
test('invalid credentials generic and account throttled across networks',async()=>{
 assert.deepEqual(await login('804270','MISSING'),{ok:false});
 for(let i=0;i<3;i++)assert.deepEqual(await login('804270','TEST','test-ip-'+i),{ok:false});
 assert.deepEqual(await login('804273','TEST','other-ip'),{ok:false});
});
test('trusted gateway address required and source-wide quota applies',async()=>{
 assert.deepEqual(await login('804273','TEST',''),{ok:false});
 for(let i=0;i<26;i++)assert.deepEqual(await login('bad','Y','one-ip'),{ok:false});
 assert.ok([...ip.values()].includes(26));
});
