import {afterEach,describe,expect,it,vi} from 'vitest';
import {OpiKey,memoryStore,postgresStore,databaseUrl,createDoorbell,doorbellExpress,makeCode,hashCode,isCode,CODE_PATTERN,OPIKEY_CODES_SQL,
 OpiRingbackSetupError,OpiRingbackRejectedError,OpiDoorbellUnreachableError,OpiStoreError,OpiCodesExhaustedError,OpiDoorbellUrlError,OpiDeviceError,OpiCodeError,OpiAuthError,type CodeStore} from '../src/index';
import {base64url} from '../src/codes';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();});

const PROJECT='20000000-0000-4000-8000-000000000002';
const DEVICE='opd_'+'d'.repeat(40);
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response|Promise<Response>){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit={})=>{calls.push({url,init});return handler(url,init);});return calls;}
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);
const err=(code:string,status:number)=>Response.json({error:{code,message:'x',fix:'server text is ignored'}},{status});

// A real Ed25519 key pair standing in for OPIKey's signing key.
async function signer(kid='k1'){
 const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']) as CryptoKeyPair;
 const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);
 const jwks={keys:[{kid,kty:'OKP',crv:'Ed25519',x:jwk.x}]};
 async function sign(body:object,t=Math.floor(Date.now()/1000),key=pair.privateKey){const raw=JSON.stringify(body);const sig=new Uint8Array(await crypto.subtle.sign({name:'Ed25519'},key,new TextEncoder().encode(`${t}.${raw}`)));return new Request('https://app.example.com/opikey-doorbell',{method:'POST',headers:{'opi-signature':`t=${t},kid=${kid},sig=${base64url(sig)}`,'content-type':'application/json'},body:raw});}
 return {jwks,sign,pair};
}
const keysFetch=(jwks:object)=>vi.fn(async()=>Response.json(jwks));

describe('codes',()=>{
 it('are opc_ plus 43 base64url characters, random every time, and only their hash is stored',async()=>{const a=makeCode(),b=makeCode();expect(a).toMatch(CODE_PATTERN);expect(isCode(a)).toBe(true);expect(a).not.toBe(b);expect(isCode('opc_short')).toBe(false);
  const h=await hashCode(a);expect(h).toMatch(/^[a-f0-9]{64}$/);expect(h).not.toContain(a.slice(4,20));});
 it('ships the opikey_codes SQL with server-only access',()=>{expect(OPIKEY_CODES_SQL).toContain('create table if not exists public.opikey_codes');expect(OPIKEY_CODES_SQL).toContain('enable row level security');expect(OPIKEY_CODES_SQL).not.toContain('create policy');});
});

describe('stores',()=>{
 it('memory: mine once, then unknown; expired stays distinguishable',async()=>{const s=memoryStore();await s.put([{hash:'a',purpose:'call',expiresAt:new Date(Date.now()+60_000)},{hash:'b',purpose:'call',expiresAt:new Date(Date.now()-1)}]);
  expect(await s.take('a')).toBe('mine');expect(await s.take('a')).toBe('unknown');expect(await s.take('b')).toBe('expired');expect(await s.take('never')).toBe('unknown');});
 it('postgres: parameterised insert and atomic delete … returning',async()=>{const q:{text:string;params:unknown[]}[]=[];const s=postgresStore({query:async(text,params)=>{q.push({text,params});return text.startsWith('delete from public.opikey_codes where code_hash')?{rows:[{expires_at:new Date(Date.now()+1000)}]}:{rows:[]};}});
  await s.put([{hash:'h1',purpose:'call',expiresAt:new Date(0)},{hash:'h2',purpose:'child',expiresAt:new Date(0)}]);expect(q[0]?.text).toBe('insert into public.opikey_codes (code_hash,purpose,expires_at) values ($1,$2,$3),($4,$5,$6)');expect(q[0]?.params).toEqual(['h1','call','1970-01-01T00:00:00.000Z','h2','child','1970-01-01T00:00:00.000Z']);
  expect(await s.take('h1')).toBe('mine');expect(q[1]).toEqual({text:'delete from public.opikey_codes where code_hash=$1 returning expires_at',params:['h1']});
  expect(()=>postgresStore({query:async()=>({rows:[]}),table:'x; drop table y'})).toThrow();});
 it('postgres: also takes a postgres.js client ({ sql }) and never mistakes a database error for "unknown"',async()=>{const seen:string[]=[];const sql={unsafe:async(text:string)=>{seen.push(text);if(text.startsWith('delete'))return [{expires_at:new Date(Date.now()+1000).toISOString()}];return [];}};
  const s=postgresStore({sql});await s.put([{hash:'h',purpose:'call',expiresAt:new Date()}]);expect(await s.take('h')).toBe('mine');expect(seen[0]).toContain('insert into public.opikey_codes');
  const down=postgresStore({query:async()=>{throw new Error('connection refused');}});await expect(down.put([{hash:'x',purpose:'call',expiresAt:new Date()}])).rejects.toBeInstanceOf(OpiStoreError);await expect(down.take('x')).rejects.toBeInstanceOf(OpiStoreError);});
 it('postgres: with no address it says to set OPIKEY_DATABASE_URL',async()=>{vi.stubEnv('OPIKEY_DATABASE_URL','');vi.stubEnv('DATABASE_URL','');expect(databaseUrl()).toBe('');const e=await postgresStore().take('x').catch(x=>x);expect(e).toBeInstanceOf(OpiStoreError);expect(e.message).toContain('OPIKEY_DATABASE_URL');
  vi.stubEnv('DATABASE_URL','postgres://u:p@db.example.com/app');expect(databaseUrl()).toBe('postgres://u:p@db.example.com/app');vi.stubEnv('OPIKEY_DATABASE_URL','postgres://u:p@codes.example.com/app');expect(databaseUrl()).toBe('postgres://u:p@codes.example.com/app');});
 it('the client uses OPIKEY_DATABASE_URL by default, but not on an approved computer or with a code pack',()=>{vi.stubEnv('OPIKEY_DATABASE_URL','postgres://u:p@db.example.com/app');expect(new OpiKey({key:'k'}).mode).toBe('store');
  expect(new OpiKey({device:DEVICE}).mode).toBe('device');expect(new OpiKey({key:'k',codes:[makeCode()]}).mode).toBe('codes');vi.stubEnv('OPIKEY_DATABASE_URL','');vi.stubEnv('DATABASE_URL','');expect(new OpiKey({key:'k'}).mode).toBe('key');});
});

describe('doorbell',()=>{
 async function setup(store:CodeStore=memoryStore(),opts:{project?:string}={}){const s=await signer();const fetch=keysFetch(s.jwks);return {...s,store,fetch,ring:createDoorbell({store,fetch:fetch as unknown as typeof globalThis.fetch,...opts})};}
 it('answers mine, expired and unknown, and crosses codes off',async()=>{const {store,sign,ring}=await setup();const mine=makeCode(),old=makeCode(),stranger=makeCode();
  await store.put([{hash:await hashCode(mine),purpose:'call',expiresAt:new Date(Date.now()+60_000)},{hash:await hashCode(old),purpose:'call',expiresAt:new Date(Date.now()-1)}]);
  const r=await ring(await sign({v:1,type:'ring',project:PROJECT,codes:[mine,old,stranger,mine],at:0}));expect(r.status).toBe(200);
  expect(await r.json()).toEqual({v:1,results:{[mine]:'mine',[old]:'expired',[stranger]:'unknown'},sdk:'0.6.0'});
  const again=await ring(await sign({v:1,type:'ring',codes:[mine]}));expect((await again.json()).results[mine]).toBe('unknown');});
 it('echoes verify and passes selftest end to end (write, read, delete in the same list)',async()=>{const {sign,ring}=await setup();
  expect(await (await ring(await sign({v:1,type:'verify',challenge:'abc123'}))).json()).toEqual({challenge:'abc123'});
  const {code}=await (await ring(await sign({v:1,type:'selftest'}))).json();expect(isCode(code)).toBe(true);
  expect((await (await ring(await sign({v:1,type:'ring',codes:[code]}))).json()).results[code]).toBe('mine');});
 it('refuses unsigned, stale, tampered or wrongly signed messages',async()=>{const {sign,ring,store}=await setup();const code=makeCode();await store.put([{hash:await hashCode(code),purpose:'call',expiresAt:new Date(Date.now()+60_000)}]);
  expect((await ring(new Request('https://a.example/',{method:'POST',body:JSON.stringify({v:1,type:'ring',codes:[code]})}))).status).toBe(401);
  expect((await ring(await sign({v:1,type:'ring',codes:[code]},Math.floor(Date.now()/1000)-301))).status).toBe(401);
  const good=await sign({v:1,type:'ring',codes:[code]});const tampered=new Request(good.url,{method:'POST',headers:good.headers,body:JSON.stringify({v:1,type:'ring',codes:[makeCode()]})});expect((await ring(tampered)).status).toBe(401);
  const other=await signer();expect((await ring(await other.sign({v:1,type:'ring',codes:[code]}))).status).toBe(401);
  // None of these used the code up.
  expect((await (await ring(await sign({v:1,type:'ring',codes:[code]}))).json()).results[code]).toBe('mine');});
 it('refreshes the signing keys once for a new key id (rotation)',async()=>{const first=await signer('old');const second=await signer('new');let jwks=first.jwks;vi.useFakeTimers({now:Date.now()});
  const fetch=vi.fn(async()=>Response.json(jwks));const ring=createDoorbell({store:memoryStore(),fetch:fetch as unknown as typeof globalThis.fetch});
  expect((await ring(await first.sign({v:1,type:'verify',challenge:'a'}))).status).toBe(200);jwks={keys:[...first.jwks.keys,...second.jwks.keys]};vi.advanceTimersByTime(2000);
  expect((await ring(await second.sign({v:1,type:'verify',challenge:'b'}))).status).toBe(200);expect(fetch).toHaveBeenCalledTimes(2);});
 it('answers 503 (never "unknown") when the code list is down, so the key is never paused for it',async()=>{const broken:CodeStore={kind:'custom',put:async()=>{throw new Error('down');},take:async()=>{throw new Error('down');}};const {sign,ring}=await setup(broken);
  const r=await ring(await sign({v:1,type:'ring',codes:[makeCode()]}));expect(r.status).toBe(503);expect(await r.json()).toEqual({error:'store_unavailable'});});
 it('treats malformed codes as unknown without touching the store, rejects other projects and non-POST',async()=>{const take=vi.fn(async()=>'mine' as const);const store:CodeStore={kind:'custom',put:async()=>undefined,take};const {sign,ring}=await setup(store,{project:PROJECT});
  expect((await (await ring(await sign({v:1,type:'ring',project:PROJECT,codes:['opc_nope']}))).json()).results).toEqual({opc_nope:'unknown'});expect(take).not.toHaveBeenCalled();
  expect((await ring(await sign({v:1,type:'ring',project:'30000000-0000-4000-8000-000000000003',codes:[makeCode()]}))).status).toBe(401);
  expect((await ring(new Request('https://a.example/'))).status).toBe(405);});
 it('works behind Express with a raw body, and explains a body that was already parsed',async()=>{const {sign,ring}=await setup();const req=await sign({v:1,type:'verify',challenge:'xyz'});const raw=await req.text();
  const headers:Record<string,string>={};req.headers.forEach((v,k)=>{headers[k]=v;});
  const out:{status?:number;body?:string;headers:Record<string,string>}={headers:{}};const res={set statusCode(v:number){out.status=v;},get statusCode(){return out.status??0;},setHeader:(k:string,v:string)=>{out.headers[k]=v;},end:(b?:string)=>{out.body=b??'';}};
  await doorbellExpress(ring)({method:'POST',headers,body:new TextEncoder().encode(raw)},res);expect(out.status).toBe(200);expect(JSON.parse(out.body!)).toEqual({challenge:'xyz'});
  await doorbellExpress(ring)({method:'POST',headers,body:{v:1,type:'verify'}},res);expect(out.status).toBe(500);expect(out.body).toContain('express.raw');});
});

describe('client Ring-back',()=>{
 it('writes the code to the store BEFORE sending, and every call gets a new code',async()=>{const store=memoryStore();const order:string[]=[];const put=store.put.bind(store);store.put=async e=>{order.push('put');await put(e);};
  const calls=server(async(_url,init)=>{order.push('fetch');const code=new Headers(init.headers).get('opi-code')!;expect(await store.take(await hashCode(code))).toBe('mine');return Response.json({ok:true});});
  const opi=new OpiKey({key:'k',store});await opi.call({api:'openai',path:'/v1/models'});await opi.call({api:'openai',path:'/v1/models'});
  expect(order).toEqual(['put','fetch','put','fetch']);expect(header(calls[0],'opi-code')).not.toBe(header(calls[1],'opi-code'));});
 it('retries "doorbell unreachable" (nothing was sent) with a NEW code, even for writes',async()=>{let n=0;const calls=server(()=>++n<3?err('doorbell_unreachable',503):Response.json({id:'re_1'}));
  const r=await new OpiKey({key:'k',store:memoryStore()}).call({api:'stripe',method:'POST',path:'/v1/refunds',body:{charge:'ch_1'}});expect(r.ok).toBe(true);expect(calls).toHaveLength(3);expect(new Set(calls.map(c=>header(c,'opi-code'))).size).toBe(3);});
 it('gives up after two retries and says what to do',async()=>{server(()=>err('doorbell_unreachable',503));const e=await new OpiKey({key:'k',store:memoryStore()}).call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiDoorbellUnreachableError);expect(e.fix).toContain('opi ringback test');});
 it('retries a network failure only for reads; a write is never sent twice',async()=>{let n=0;server(()=>{if(++n===1)throw new TypeError('network');return Response.json({});});await new OpiKey({key:'k',store:memoryStore()}).call({api:'a',path:'/x'});expect(n).toBe(2);
  n=0;const calls=server(()=>{n++;throw new TypeError('network');});await expect(new OpiKey({key:'k',store:memoryStore()}).call({api:'a',method:'POST',path:'/x',body:{}})).rejects.toThrow('network');expect(calls).toHaveLength(1);});
 it('retries an expired code once',async()=>{let n=0;const calls=server(()=>++n===1?err('code_expired',409):Response.json({}));await new OpiKey({key:'k',store:memoryStore()}).call({api:'a',method:'POST',path:'/x',body:{}});expect(calls).toHaveLength(2);
  server(()=>err('code_reused',409));await expect(new OpiKey({key:'k',store:memoryStore()}).call({api:'a',path:'/x'})).rejects.toBeInstanceOf(OpiCodeError);});
 it('sends the doorbell to OPIKey once when Ring-back is not set up, then explains the approval',async()=>{const calls=server(url=>url.endsWith('/ringback/doorbells')?Response.json({doorbell:{id:'d',url:'u',status:'pending'}},{status:202}):err('ringback_not_set_up',409));
  const opi=new OpiKey({key:'k',store:memoryStore(),doorbellUrl:'https://shop.example.com/api/opikey-doorbell'});
  const e=await opi.call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiRingbackSetupError);expect(e.message).toContain('shop.example.com');expect(e.message).toContain('approve');
  await opi.call({api:'a',path:'/x'}).catch(()=>undefined);const regs=calls.filter(c=>c.url.endsWith('/ringback/doorbells'));expect(regs).toHaveLength(1);expect(JSON.parse(String(regs[0]?.init.body))).toEqual({url:'https://shop.example.com/api/opikey-doorbell'});expect(header(regs[0],'opi-code')).toBeNull();});
 it('without a doorbell address it says to set OPIKEY_DOORBELL_URL',async()=>{server(()=>err('ringback_not_set_up',409));const e=await new OpiKey({key:'k',store:memoryStore()}).call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiRingbackSetupError);expect(e.message).toContain('OPIKEY_DOORBELL_URL');});
 it('reports a rejected code with a fix (the key is paused server-side)',async()=>{server(()=>err('ringback_rejected',403));const e=await new OpiKey({key:'k',store:memoryStore()}).call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiRingbackRejectedError);expect(e.fix).toContain('rotate');expect(e.message).not.toContain('server text');});
 it('without a code list the call goes with the key alone (Leak protection off); OPIKey says when a code is needed',async()=>{for(const n of ['OPIKEY_DATABASE_URL','DATABASE_URL','POSTGRES_URL','SUPABASE_DB_URL'])vi.stubEnv(n,'');
  let on=false;const calls=server(()=>on?err('code_missing',409):Response.json({status:200,headers:{},body:{ok:true}}));
  await new OpiKey({key:'k'}).call({api:'a',path:'/x'});expect(header(calls[0],'opi-code')).toBeNull();expect(header(calls[0],'authorization')).toBe('Bearer k');
  on=true;const e=await new OpiKey({key:'k'}).call({api:'a',path:'/x'}).catch(x=>x);expect(e.code).toBe('code_missing');expect(e.fix).toContain('turn Leak protection off');});
 it('never sends a call when the code list fails',async()=>{const calls=server(()=>Response.json({}));
  const broken:CodeStore={kind:'custom',put:async()=>{throw new Error('db down');},take:async()=>'unknown'};await expect(new OpiKey({key:'k',store:broken}).ai('hello there')).rejects.toMatchObject({code:'store_unavailable'});expect(calls).toHaveLength(0);});
 it('adds a code when an endpoint asks for one after all',async()=>{let n=0;const calls=server(()=>++n===1?err('code_missing',400):Response.json({status:'approved'}));
  expect(await new OpiKey({key:'k',store:memoryStore()}).waitForApproval('10000000-0000-4000-8000-000000000001',{timeoutMs:1000})).toBe('approved');expect(header(calls[0],'opi-code')).toBeNull();expect(header(calls[1],'opi-code')).toMatch(/^opc_/);});
 it('only accepts a public https doorbell address',()=>{for(const bad of ['http://shop.example.com/x','https://localhost/x','https://10.0.0.2/x','https://my-app.local/x','https://u:p@shop.example.com/x','not a url'])expect(()=>new OpiKey({key:'k',doorbellUrl:bad})).toThrow(OpiDoorbellUrlError);
  expect(()=>new OpiKey({key:'k',doorbellUrl:'https://abc.supabase.co/functions/v1/opikey-doorbell'})).not.toThrow();});
});

describe('approved computers',()=>{
 it('send the device session and project, no key, no code, no store needed',async()=>{const calls=server(()=>Response.json({},{headers:{'x-opi-ringback':'device'}}));
  const r=await new OpiKey({device:DEVICE,project:PROJECT}).call({api:'openai',path:'/v1/models'});expect(r.ringback).toBe('device');
  expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[0],'opi-project')).toBe(PROJECT);expect(header(calls[0],'authorization')).toBeNull();expect(header(calls[0],'opi-code')).toBeNull();});
 it('read OPI_DEVICE and OPI_PROJECT (set by opi dev) and validate them',async()=>{vi.stubEnv('OPI_KEY','');vi.stubEnv('OPI_DEVICE',DEVICE);vi.stubEnv('OPI_PROJECT',PROJECT);expect(new OpiKey().mode).toBe('device');
  expect(()=>new OpiKey({device:'opd_short'})).toThrow(OpiAuthError);expect(()=>new OpiKey({device:DEVICE,project:'not-an-id'})).toThrow();});
 it('map device errors to OpiDeviceError with a fix',async()=>{server(()=>err('device_not_approved',403));const e=await new OpiKey({device:DEVICE}).call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiDeviceError);expect(e.fix).toContain('opi login');});
});

describe('sandbox keys',()=>{
 it('creates a child key and writes its code pack to YOUR code list',async()=>{const store=memoryStore();const calls=server((url,init)=>url.endsWith('/secrets')?Response.json({secrets:[{id:'40000000-0000-4000-8000-000000000004',name:'openai'}]}):Response.json({id:'c1',key:'opk_live_child',name:'agent',deadline:JSON.parse(String(init.body)).deadline},{status:201}));
  const sb=await new OpiKey({key:'k',store}).sandboxKey({name:'agent',apis:['openai'],ttlMinutes:30,codes:5});
  const create=calls.find(c=>c.url.endsWith('/temporary-keys'))!;const sent=JSON.parse(String(create.init.body));expect(sent).toMatchObject({name:'agent',apis:['40000000-0000-4000-8000-000000000004'],sandbox:true,writes:false});expect(header(create,'opi-code')).toMatch(/^opc_/);
  expect(sb.codes).toHaveLength(5);for(const c of sb.codes)expect(await store.take(await hashCode(c))).toBe('mine');});
 it('in the sandbox, uses one code per call and stops when the pack is empty',async()=>{const codes=[makeCode(),makeCode()];const calls=server(()=>Response.json({}));const child=new OpiKey({key:'opk_live_child',codes});
  await child.call({api:'a',path:'/x'});await child.call({api:'a',path:'/x'});expect(calls.map(c=>header(c,'opi-code'))).toEqual(codes);expect(child.codesLeft).toBe(0);
  await expect(child.call({api:'a',path:'/x'})).rejects.toBeInstanceOf(OpiCodesExhaustedError);});
 it('validates limits before creating anything',async()=>{const calls=server(()=>Response.json({}));const opi=new OpiKey({key:'k',store:memoryStore()});
  await expect(opi.sandboxKey({name:'a',apis:['x'],ttlMinutes:1441})).rejects.toMatchObject({code:'invalid_request'});await expect(opi.sandboxKey({name:'a',apis:['x'],codes:2001})).rejects.toMatchObject({code:'invalid_request'});
  vi.stubEnv('OPIKEY_DATABASE_URL','');vi.stubEnv('DATABASE_URL','');await expect(new OpiKey({key:'k'}).sandboxKey({name:'a',apis:['x']})).rejects.toMatchObject({code:'store_missing'});expect(calls).toHaveLength(0);});
});

describe('end to end with a real doorbell',()=>{
 /** A tiny stand-in for OPIKey: rings the app's doorbell with a signed message before answering. */
 async function opikey(doorbell:(r:Request)=>Promise<Response>,sign:(b:object)=>Promise<Request>){
  return server(async(_url,init)=>{const code=new Headers(init.headers).get('opi-code');if(!code)return err('code_missing',400);
   const ring=await doorbell(await sign({v:1,type:'ring',project:PROJECT,codes:[code],at:0}));if(ring.status!==200)return err('doorbell_unreachable',503);
   const result=(await ring.json()).results[code];return result==='mine'?Response.json({balance:42},{headers:{'x-opi-ringback':'confirmed'}}):err(result==='expired'?'code_expired':'ringback_rejected',result==='expired'?409:403);});}
 it('your app gets answers; a thief with your key and their own code list gets nothing',async()=>{const appStore=memoryStore();const {jwks,sign}=await signer();
  const doorbell=createDoorbell({store:appStore,fetch:keysFetch(jwks) as unknown as typeof fetch});await opikey(doorbell,sign);
  const app=new OpiKey({key:'opk_live_stolen',store:appStore});const r=await app.call({api:'stripe',path:'/v1/balance'});expect(r.ok).toBe(true);expect(r.ringback).toBe('confirmed');expect(await r.response.json()).toEqual({balance:42});
  const thief=new OpiKey({key:'opk_live_stolen',store:memoryStore()});await expect(thief.call({api:'stripe',path:'/v1/balance'})).rejects.toBeInstanceOf(OpiRingbackRejectedError);});
});

describe('doctor',()=>{
 it('checks the code list round trip, the doorbell address, the signing keys and the status',async()=>{server(url=>url.includes('ring-keys')?Response.json({keys:[{kid:'k',kty:'OKP',crv:'Ed25519',x:'x'}]}):Response.json({status:'waiting',doorbells:[]}));
  const r=await new OpiKey({key:'k',store:memoryStore(),doorbellUrl:'https://shop.example.com/d'}).doctor();
  expect(r.checks.find(c=>c.name==='save, find and cross off a code')).toMatchObject({ok:true,detail:'mine then unknown'});expect(r.checks.find(c=>c.name==='doorbell address')?.ok).toBe(true);
  expect(r.checks.find(c=>c.name==='ring-back status')).toMatchObject({ok:false,detail:'waiting'});expect(r.ok).toBe(false);expect(JSON.stringify(r)).not.toContain('opc_');});
 it('flags a missing store and doorbell address with fixes',async()=>{vi.stubEnv('OPIKEY_DATABASE_URL','');vi.stubEnv('DATABASE_URL','');server(()=>Response.json({status:'not_set_up',doorbells:[]}));const r=await new OpiKey({key:'k'}).doctor();
  expect(r.checks.find(c=>c.name==='code store')?.fix).toContain('OPIKEY_DATABASE_URL');expect(r.checks.find(c=>c.name==='doorbell address')?.fix).toContain('OPIKEY_DOORBELL_URL');});
});

describe('database address',()=>{
 it('is found under the names hosting platforms use, OPIKEY_DATABASE_URL first',()=>{
  for(const n of ['OPIKEY_DATABASE_URL','DATABASE_URL','POSTGRES_URL','SUPABASE_DB_URL'])vi.stubEnv(n,'');expect(databaseUrl()).toBe('');
  vi.stubEnv('SUPABASE_DB_URL','postgres://a@db.example.com/x');expect(databaseUrl()).toBe('postgres://a@db.example.com/x');
  vi.stubEnv('POSTGRES_URL','postgres://b@db.example.com/x');expect(databaseUrl()).toBe('postgres://b@db.example.com/x');
  vi.stubEnv('DATABASE_URL','postgres://c@db.example.com/x');expect(databaseUrl()).toBe('postgres://c@db.example.com/x');
  vi.stubEnv('OPIKEY_DATABASE_URL','postgres://d@db.example.com/x');expect(databaseUrl()).toBe('postgres://d@db.example.com/x');
 });
});
