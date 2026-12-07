// Server-only release candidate. Never import this module in the HTML or store legacy PIN hashes here.
import {createHmac, randomBytes, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';
const stretch=promisify(scrypt);
const CODE=/^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const PIN=/^[0-9]{6}$/;
const fmt=s=>typeof s==='string'?s.trim().toUpperCase():'';
const hex=(s,len)=>typeof s==='string'&&s.length===len&&/^[a-f0-9]+$/.test(s);
const failure=()=>({ok:false});
const duration=30*60*1000;
const dummy='0'.repeat(128);
const rejectPins=new Set(['000000','111111','222222','333333','444444','555555','666666','777777','888888','999999','123456','654321','123123','121212']);
const kdf=(pin,actor,pepper,salt)=>stretch(createHmac('sha384',pepper).update('veri-pin-v3\0'+actor+'\0'+pin).digest(),Buffer.from(salt,'hex'),64,{N:32768,r:8,p:3,maxmem:48*1024*1024});
const digest=token=>createHash('sha256').update(token).digest('hex');
export function createPinServer({pepper,rate,registry,sessions,now=Date.now}) {
  if(!Buffer.isBuffer(pepper)||pepper.length<32)throw new Error('A server-only key of at least 32 bytes is required');
  if(!rate?.ip||!rate?.account||!registry?.get||!registry?.enroll||!sessions?.mintIfCurrent||!sessions?.revoke)throw new Error('Adapters required');
  return {
    // This adapter consumes a one-time activation, or a recent independently verified passkey session.
    // It MUST atomically store the new verifier, consume enrollment proof and revoke prior PIN sessions.
    async enroll({code,pin,proof}){
      code=fmt(code);
      if(!CODE.test(code)||typeof pin!=='string'||!PIN.test(pin)||rejectPins.has(pin)||!hex(proof,64))return failure();
      const salt=randomBytes(16).toString('hex');
      const verifier=(await kdf(pin,code,pepper,salt)).toString('hex');
      return {ok:(await registry.enroll({code,salt,verifier,proofDigest:digest(proof),expected:'verified_passkey_or_activation',at:now()}))===true};
    },
    async login({code,pin,serverIp}){
      code=fmt(code);
      if(typeof serverIp!=='string'||serverIp.length<1||serverIp.length>80)return failure();
      // serverIp MUST be set by a trusted edge adapter, not a value taken directly from the browser.
      if(!await rate.ip({key:digest(serverIp),at:now()}))return failure();
      if(!CODE.test(code)||typeof pin!=='string'||!PIN.test(pin))return failure();
      if(!await rate.account({key:digest(code),at:now()}))return failure();
      const row=await registry.get(code);
      const good=!!row&&row.active===true&&row.version===3&&hex(row.salt,32)&&hex(row.verifier,128);
      const actual=await kdf(pin,code,pepper,good?row.salt:'0'.repeat(32));
      const same=timingSafeEqual(actual,Buffer.from(good?row.verifier:dummy,'hex'));
      if(!good||!same)return failure();
      const token=randomBytes(32).toString('hex'),expiresAt=now()+duration;
      const written=await sessions.mintIfCurrent({code,credentialVersion:row.revision,digest:digest(token),method:'verified_pin',expiresAt});
      return written===true?{ok:true,token,expiresAt}:failure();
    },
    async logout(token){
      if(hex(token,64))await sessions.revoke(digest(token));
      return {ok:true};
    }
  };
}
