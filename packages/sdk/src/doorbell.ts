/**
 * The doorbell: the route in your app that OPIKey rings before answering a call.
 * It checks OPIKey's signature, then looks up each code in your code list, crosses it off and answers "mine", "expired" or "unknown".
 * Works anywhere that speaks fetch's Request/Response: Next.js route handlers, Deno edge functions, Cloudflare Workers, Bun.
 */
import {CODE_PATTERN,CODE_TTL_MS,fromBase64url,hashCode,makeCode} from './codes.js';
import {postgresStore,type CodeStore,type TakeResult} from './stores.js';
import {SDK_VERSION} from './version.js';

export const RING_KEYS_URL='https://opikey.ai/.well-known/opikey-ring-keys.json';
/** Signed messages older or newer than this are refused. */
export const SIGNATURE_WINDOW_S=300;
const MAX_BODY=65_536;const MAX_CODES=100;const KEYS_TTL_MS=5*60_000;

export type DoorbellOptions={
 /** The same code store your app writes to. Defaults to postgresStore(): the opikey_codes table at OPIKEY_DATABASE_URL. */
 store?:CodeStore;
 /** Where OPIKey publishes its public signing keys (JWKS). */
 keysUrl?:string;
 /** If set, rings for any other project are refused. */
 project?:string;
 fetch?:typeof fetch;
 now?:()=>number;
};
type Jwk={kid?:unknown;kty?:unknown;crv?:unknown;x?:unknown};

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
export function parseSignature(header:string|null){
 if(!header||header.length>1024)return null;const parts=new Map<string,string>();
 for(const piece of header.split(',')){const i=piece.indexOf('=');if(i<1)return null;parts.set(piece.slice(0,i).trim(),piece.slice(i+1).trim());}
 const t=Number(parts.get('t'));const kid=parts.get('kid');const sig=parts.get('sig');
 if(!Number.isInteger(t)||!kid||!/^[A-Za-z0-9_.-]{1,100}$/.test(kid)||!sig||!/^[A-Za-z0-9_-]{40,200}$/.test(sig))return null;
 return {t,kid,sig};
}

/** Build the doorbell handler. With no options it uses the opikey_codes table at OPIKEY_DATABASE_URL. */
export function createDoorbell(options:DoorbellOptions={}):(request:Request)=>Promise<Response>{
 const store=options.store??postgresStore();
 const keysUrl=new URL(options.keysUrl??RING_KEYS_URL);
 if(!(keysUrl.protocol==='https:'||(keysUrl.protocol==='http:'&&keysUrl.hostname==='localhost')))throw new Error('keysUrl must be https.');
 const now=options.now??Date.now;const send=options.fetch??((...a:Parameters<typeof fetch>)=>globalThis.fetch(...a));
 let keys=new Map<string,CryptoKey>();let fetchedAt=0;
 async function loadKeys(){
  const r=await send(keysUrl.href,{headers:{accept:'application/json'},redirect:'error'});if(!r.ok)throw new Error('keys unavailable');
  const data=await r.json() as {keys?:Jwk[]};const next=new Map<string,CryptoKey>();
  for(const k of Array.isArray(data.keys)?data.keys:[]){if(k.kty!=='OKP'||k.crv!=='Ed25519'||typeof k.x!=='string'||typeof k.kid!=='string')continue;
   next.set(k.kid,await crypto.subtle.importKey('jwk',{kty:'OKP',crv:'Ed25519',x:k.x},{name:'Ed25519'},false,['verify']));}
  keys=next;fetchedAt=now();
 }
 async function keyFor(kid:string){
  if(!fetchedAt||now()-fetchedAt>KEYS_TTL_MS)await loadKeys();
  if(!keys.has(kid)&&now()-fetchedAt>1000)await loadKeys(); // An unknown kid can mean a rotation: refresh once.
  return keys.get(kid)??null;
 }
 return async function doorbell(request:Request){
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const length=Number(request.headers.get('content-length')??0);if(length>MAX_BODY)return json({error:'too_large'},413);
  const raw=await request.text();if(raw.length>MAX_BODY)return json({error:'too_large'},413);
  const signature=parseSignature(request.headers.get('opi-signature'));
  if(!signature||Math.abs(Math.floor(now()/1000)-signature.t)>SIGNATURE_WINDOW_S)return json({error:'bad_signature'},401);
  let key:CryptoKey|null;try{key=await keyFor(signature.kid);}catch{return json({error:'keys_unavailable'},503);}
  if(!key)return json({error:'bad_signature'},401);
  let valid=false;try{valid=await crypto.subtle.verify({name:'Ed25519'},key,fromBase64url(signature.sig),new TextEncoder().encode(`${signature.t}.${raw}`));}catch{valid=false;}
  if(!valid)return json({error:'bad_signature'},401);
  let body:{v?:unknown;type?:unknown;project?:unknown;codes?:unknown;challenge?:unknown};
  try{body=JSON.parse(raw);}catch{return json({error:'bad_request'},400);}
  if(!body||typeof body!=='object'||body.v!==1)return json({error:'bad_request'},400);
  if(options.project&&body.project!==undefined&&body.project!==options.project)return json({error:'wrong_project'},401);
  try{
   if(body.type==='verify'){if(typeof body.challenge!=='string'||!body.challenge||body.challenge.length>200)return json({error:'bad_request'},400);return json({challenge:body.challenge});}
   if(body.type==='selftest'){const code=makeCode();await store.put([{hash:await hashCode(code),purpose:'test',expiresAt:new Date(now()+CODE_TTL_MS)}]);return json({code});}
   if(body.type==='ring'){
    if(!Array.isArray(body.codes)||!body.codes.length||body.codes.length>MAX_CODES)return json({error:'bad_request'},400);
    const results:Record<string,TakeResult>={};
    if(body.codes.some(code=>typeof code!=='string'))return json({error:'bad_request'},400);
    for(const code of body.codes as string[]){if(results[code]!==undefined)continue; // A repeated code is answered once.
     results[code]=CODE_PATTERN.test(code)?await store.take(await hashCode(code)):'unknown';}
    return json({v:1,results,sdk:SDK_VERSION});
   }
  }catch{return json({error:'store_unavailable'},503);} // OPIKey treats this as "doorbell unreachable": nothing is sent and the key is never paused.
  return json({error:'unknown_type'},400);
 };
}

type NodeRequest={method?:string;headers:Record<string,string|string[]|undefined>;body?:unknown;[Symbol.asyncIterator]?:()=>AsyncIterator<Uint8Array|string>};
type NodeResponse={statusCode:number;setHeader(name:string,value:string):unknown;end(body?:string):unknown};
/**
 * Express / Node adapter. Mount it BEFORE express.json(), or with express.raw({ type: '*\/*' }), so the signed body reaches it unchanged:
 * `app.post('/opikey-doorbell', express.raw({ type: '*\/*' }), doorbellExpress(doorbell))`
 */
export function doorbellExpress(handler:(request:Request)=>Promise<Response>){
 return async(req:NodeRequest,res:NodeResponse)=>{
  let raw:string|null=null;
  if(typeof req.body==='string')raw=req.body;else if(req.body instanceof Uint8Array)raw=new TextDecoder().decode(req.body);
  else if(req.body!==undefined&&req.body!==null&&!(typeof req.body==='object'&&Object.keys(req.body).length===0)){res.statusCode=500;res.setHeader('content-type','application/json');res.end(JSON.stringify({error:'body_already_parsed',fix:'Mount the doorbell before express.json(), or use express.raw({ type: "*/*" }).'}));return;}
  if(raw===null&&req[Symbol.asyncIterator]){const chunks:string[]=[];let size=0;for await(const c of req as AsyncIterable<Uint8Array|string>){const s=typeof c==='string'?c:new TextDecoder().decode(c);size+=s.length;if(size>MAX_BODY)break;chunks.push(s);}raw=chunks.join('');}
  const headers=new Headers();for(const [k,v]of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);else if(Array.isArray(v))headers.set(k,v.join(', '));
  const response=await handler(new Request('https://doorbell.invalid/',{method:req.method??'POST',headers,...(req.method==='GET'||req.method==='HEAD'?{}:{body:raw??''})}));
  res.statusCode=response.status;response.headers.forEach((v,k)=>res.setHeader(k,v));res.end(await response.text());
 };
}
