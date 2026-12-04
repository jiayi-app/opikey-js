/**
 * @opikey/sdk: one OPIKey for every key, with Leak protection.
 * Every call carries a fresh one-time code that your app writes to its own code list first. Before OPIKey answers,
 * it rings your app's doorbell to confirm the code, so a stolen OPI Key does nothing.
 */
import {OpiError,OpiAuthError,OpiTimeoutError,OpiDoorbellUrlError,OpiStoreError,OpiCodesExhaustedError,OpiRingbackSetupError,typedError,safeMessages,OPIKEY_CODES,type Details} from './errors.js';
import {CODE_PATTERN,CODE_TTL_MS,SWEEP_AFTER_MS,hashCode,makeCode} from './codes.js';
import {postgresStore,databaseUrl,type CodeStore} from './stores.js';
import {RING_KEYS_URL} from './doorbell.js';
import {SDK_VERSION} from './version.js';

export * from './errors.js';
export {CODE_PATTERN,CODE_TTL_MS,makeCode,hashCode,isCode} from './codes.js';
export {memoryStore,postgresStore,databaseUrl,DATABASE_URL_NAMES,OPIKEY_CODES_SQL,type CodeStore,type CodeEntry,type CodePurpose,type TakeResult} from './stores.js';
export {createDoorbell,doorbellExpress,parseSignature,RING_KEYS_URL,SIGNATURE_WINDOW_S,type DoorbellOptions} from './doorbell.js';
export {SDK_VERSION} from './version.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export type SecretMetadata={id:string;name:string;service:string;description:string|null;environment:string;expired:boolean;gateway_ready:boolean};
/** The result of OPIKey's checks on a request: built-in rules on exact calls, plus AI mode's safety check on AI mode runs. */
export type Check={verdict:'allowed'|'held'|'blocked'|string;reason?:string;safety?:'checked'|'skipped'|'unchecked';[field:string]:unknown};
/** What a request used: API calls, AI tokens and what it cost in dollars. */
export type Usage={api_calls:number;model:string|null;input_tokens:number;output_tokens:number;model_cost_usd:number;
 cost_usd?:number;calls_cost_usd?:number;ai_cost_usd?:number;total_usd?:number;call_usd?:number;ai_usd?:number;[field:string]:unknown};
export type AiModel='fast'|'smart';
/** `done`: finished. `partial`: a limit or failure stopped it (`reason`). `failed`: nothing useful ran.
 * `needs_confirmation`: a risky write waits for `confirmId`. `needs_approval`: the owner must approve in OPIKey (`request_id`). `blocked`: AI mode's safety check stopped it. */
export type AiStatus='done'|'partial'|'failed'|'needs_confirmation'|'needs_approval'|'blocked';
export type AiCall={api:string;method:string;path:string;status:number;operation_id?:string};
export type PlannedCall={api:string;method:string;path:string;body?:unknown};
/** Response of AI mode (`POST /api/public/v1/ai`). */
export type AiResult={result:string;calls:AiCall[];status:AiStatus;usage:Usage;check:Check;rounds?:number;
 /** With `needs_confirmation`: send the same input again with it. Works once; expires after 15 minutes. */
 confirm_id?:string;planned_calls?:PlannedCall[];reason?:string;
 /** With `needs_approval`: the approval the owner must give in OPIKey. */
 request_id?:string};
export type AiOptions={model?:AiModel;confirmId?:string;signal?:AbortSignal};

export type HttpMethod='GET'|'HEAD'|'POST'|'PUT'|'PATCH'|'DELETE'|'OPTIONS';
export type CallInput={api:string;method?:HttpMethod;path:string;body?:unknown;query?:Record<string,string|number|boolean|undefined>;headers?:HeadersInit;signal?:AbortSignal};
/** An exact call through the gateway. `response` is the provider's response, unchanged. */
export type CallResult={response:Response;status:number;ok:boolean;check:Check|null;usage:Usage|null;
 /** What this call cost in dollars, or null if the server didn't say. */
 costUsd:number|null;
 /** "confirmed" when Leak protection confirmed the call, "device" for an approved computer. */
 ringback:'confirmed'|'device'|null};
export type BatchCall={api:string;method?:HttpMethod;path:string;body?:unknown;query?:Record<string,string|number|boolean|null>;headers?:Record<string,string>};
export type BatchCallResult={index:number;api:string;method:string;path:string;status:number;ok:boolean;response:unknown;error?:{code:string;message:string};request_id?:string};
export type BatchResult={status:'done'|'partial'|'failed'|'needs_approval'|'blocked';calls:BatchCallResult[];usage?:Usage;check?:Check;[field:string]:unknown};

export type ImportSecret={name:string;value:string;service?:string;base_url?:string};
export type ImportResult={imported:{name:string;service:string|null;gateway_ready:boolean}[];skipped:{name:string;reason:'exists'|'invalid'|'not_allowed'|string}[]};
export type RingbackStatus='not_set_up'|'checking'|'waiting'|'working'|'not_answering'|'paused';
/** This key's own settings (`GET /api/public/v1/key`). Never secret values. */
export type KeyInfo={id:string;name:string;prefix:string;access:'all'|'selected';apis:string[];ai_writes:string;expires_at:string|null;ringback?:RingbackStatus;project?:{id:string;name:string};[field:string]:unknown};
/** This month's usage in dollars. */
export type AccountUsage={usd_left?:number;usd_included?:number;usd_used?:number;extra_usd_left?:number;breakdown_usd?:{api_calls:number;ai_mode:number};resets_at:string|null;[field:string]:unknown};
export type Doorbell={id:string;url:string;status:'checking'|'pending'|'active'|'failing'|'removed'|string;last_ring_at?:string|null;ring_ms_avg?:number|null;last_check_error?:string|null};
export type RingbackInfo={status:RingbackStatus;doorbells:Doorbell[];devices?:number};
export type RingbackTest={ok:boolean;steps:{step:'reached'|'signature'|'saved'|'confirmed'|string;ok:boolean;error?:string}[]};
export type Device={id:string;name:string;country?:string|null;approved_at?:string;last_used_at?:string|null;projects?:{id:string;name:string}[]};
export type SandboxKey={id:string;key:string;name:string;deadline:string;codes:string[];project_id?:string};
export type DoctorCheck={name:string;ok:boolean;detail?:string;fix?:string};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
type Env=Record<string,string|undefined>;
const env=():Env|undefined=>(globalThis as typeof globalThis&{process?:{env?:Env};Deno?:{env?:{toObject?:()=>Env}}}).process?.env??(()=>{try{return (globalThis as {Deno?:{env?:{toObject?:()=>Env}}}).Deno?.env?.toObject?.();}catch{return undefined;}})();
export function secureBaseUrl(value:string){const url=new URL(value);if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!(url.protocol==='https:'||(url.protocol==='http:'&&url.hostname==='localhost')))throw new OpiError('invalid_base_url',0,'Use HTTPS, or http://localhost for development.');return url.origin;}
/** A doorbell address OPIKey can reach: public https, no credentials, no localhost or private names. */
export function doorbellUrl(value:string){let url:URL;try{url=new URL(value);}catch{throw new OpiDoorbellUrlError('invalid_doorbell_url',0,'The doorbell address is not a valid URL.');}
 const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
 if(url.protocol!=='https:'||url.username||url.password||url.hash||host==='localhost'||!host.includes('.')||/(^|\.)(local|localhost|internal|test|invalid|lan|home)$/.test(host)||/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)||host==='::1')
  throw new OpiDoorbellUrlError('invalid_doorbell_url',0,'The doorbell address must be a public https:// URL that OPIKey can reach.');
 return url.href;}
const SAFE_DETAIL=/^[A-Za-z0-9_.:@\/-]{1,120}$/;
function safeDetails(error:object):Details{const out:Details={};for(const [k,v]of Object.entries(error)){if(k==='message'||k==='code'||k==='fix'||k==='docs'||!/^[a-z_]{1,40}$/.test(k))continue;if(typeof v==='number'&&Number.isFinite(v))out[k]=v;else if(typeof v==='boolean'||v===null)out[k]=v;else if(typeof v==='string'&&SAFE_DETAIL.test(v))out[k]=v;}return out;}
async function errorCode(response:Response){let data:unknown;try{data=await response.clone().json();}catch{/* Do not echo arbitrary response content. */}
 const error=data&&typeof data==='object'&&'error'in data&&data.error&&typeof data.error==='object'?data.error:null;
 const code=error&&'code'in error&&typeof error.code==='string'&&/^[a-z_]{1,60}$/.test(error.code)?error.code:'request_failed';
 return {code,details:error?safeDetails(error):{}};}
export async function checkResponse(response:Response):Promise<Response>{if(response.ok)return response;const {code,details}=await errorCode(response);throw typedError(code,response.status,details);}
function headerJson<T>(response:Response,name:string):T|null{const raw=response.headers.get(name);if(!raw||raw.length>8192)return null;try{const value:unknown=JSON.parse(raw);return value&&typeof value==='object'&&!Array.isArray(value)?value as T:null;}catch{return null;}}
function headerNumber(response:Response,name:string){const raw=response.headers.get(name);if(raw===null||!/^\d+(\.\d+)?$/.test(raw.trim()))return null;return Number(raw);}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const API_NAME=/^[A-Za-z0-9_.-]{1,64}$/;
const DEVICE_TOKEN=/^opd_[A-Za-z0-9_-]{16,256}$/;
const METHODS=new Set<HttpMethod>(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const SAFE_METHODS=new Set(['GET','HEAD','OPTIONS']);
function apiPath(api:string,path:string){if(!API_NAME.test(api)||!path.startsWith('/')||path.startsWith('//'))throw new OpiError('invalid_request',0,'Provide an API name from your Vault and an absolute API path.');return '/api/public/gateway/'+encodeURIComponent(api)+path;}
function isBrowser(){const g=globalThis as {window?:unknown;document?:unknown};return typeof g.window!=='undefined'&&typeof g.document!=='undefined';}
function encodeBody(body:unknown,headers:Headers):BodyInit{
 if(typeof body==='string'||body instanceof ArrayBuffer||body instanceof Uint8Array||(typeof Blob!=='undefined'&&body instanceof Blob)||(typeof FormData!=='undefined'&&body instanceof FormData)||(typeof URLSearchParams!=='undefined'&&body instanceof URLSearchParams))return body as BodyInit;
 if(!headers.has('content-type'))headers.set('content-type','application/json');return JSON.stringify(body);}
const wait=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
/** Platforms where every request may run in a different process, so a memory store can't work. */
function serverless(e:Env|undefined){return !!e&&!!(e['VERCEL']||e['AWS_LAMBDA_FUNCTION_NAME']||e['NETLIFY']||e['DENO_DEPLOYMENT_ID']||e['DENO_REGION']||e['K_SERVICE']||e['FUNCTION_TARGET']);}

type SendOptions={ring?:boolean;idempotent?:boolean};

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
export type OpiKeyOptions={
 /** Your OPI Key. Defaults to OPI_KEY (the older OPIKEY_KEY and OPIKEY also work). Not needed on an approved computer. */
 key?:string;
 baseUrl?:string;
 /** Where the SDK writes one-time codes. Must be the same store your doorbell checks.
  * Defaults to postgresStore() when OPIKEY_DATABASE_URL (or DATABASE_URL) is set. */
 store?:CodeStore;
 /** Public https address of your doorbell route. Defaults to OPIKEY_DOORBELL_URL. Sent to OPIKey once, the first time Leak protection isn't set up. */
 doorbellUrl?:string;
 /** Approved-computer session (from `opi login`, passed by `opi dev`). Defaults to OPI_DEVICE. Calls then skip the ring. */
 device?:string;
 /** Project to act as, for an approved computer approved for several projects. Defaults to OPI_PROJECT. */
 project?:string;
 /** A sandbox key's pack of one-time codes (from `opi.sandboxKey()` in your app). One is used per call. */
 codes?:string[];
 /** OPI Keys belong on servers and in agents, never in browser code. */
 allowBrowser?:boolean;
};

/** OPIKey client. */
export class OpiKey{
 #key:string;#device:string;#project:string;#store:CodeStore|null;#codes:string[]|null;#doorbell:string|null;#registered=false;#lastSweep=0;
 readonly baseUrl:string;
 constructor(options:OpiKeyOptions={}){
  if(isBrowser()&&!options.allowBrowser)throw new OpiError('browser_origin_blocked',0,safeMessages['browser_origin_blocked']);
  const e=env();
  this.#device=options.device??e?.['OPI_DEVICE']??'';
  if(this.#device&&!DEVICE_TOKEN.test(this.#device))throw new OpiAuthError('device_invalid',401,'The approved-computer session is malformed. Run opi login again.');
  this.#project=options.project??e?.['OPI_PROJECT']??'';
  if(this.#project&&!UUID.test(this.#project))throw new OpiError('invalid_request',0,'OPI_PROJECT must be a project id.');
  this.#key=options.key??(e?.['OPI_KEY']||e?.['OPIKEY_KEY']||e?.['OPIKEY']||'');
  if(!this.#key&&!this.#device)throw new OpiAuthError('missing_key',401,'An OPI Key is required. Pass { key }, set OPI_KEY, or run on an approved computer with opi dev.');
  this.baseUrl=secureBaseUrl(options.baseUrl??'https://opikey.ai');
  this.#store=options.store??(!this.#device&&!options.codes&&databaseUrl()?postgresStore():null);
  if(options.codes){if(!Array.isArray(options.codes)||options.codes.some(c=>!CODE_PATTERN.test(c)))throw new OpiError('invalid_request',0,'codes must be one-time codes from opi.sandboxKey().');this.#codes=[...options.codes];}else this.#codes=null;
  const url=options.doorbellUrl??e?.['OPIKEY_DOORBELL_URL'];this.#doorbell=url?doorbellUrl(url):null;
 }
 toString(){return 'OpiKey { key: [hidden] }';}
 toJSON(){return {baseUrl:this.baseUrl,key:'[hidden]'};}
 [Symbol.for('nodejs.util.inspect.custom')](){return this.toString();}
 /** How this client proves its calls: "device" (approved computer), "codes" (sandbox pack), "store" (Leak protection) or "key" (no code store: only calls that don't need a code work). */
 get mode():'device'|'codes'|'store'|'key'{return this.#device?'device':this.#codes?'codes':this.#store?'store':'key';}
 /** One-time codes left in a sandbox key's pack, or null. */
 get codesLeft(){return this.#codes?.length??null;}

 async #code():Promise<string>{
  if(this.#codes){const c=this.#codes.shift();if(!c)throw new OpiCodesExhaustedError('codes_exhausted',0,safeMessages['codes_exhausted']??'This sandbox key has no codes left.');return c;}
  if(!this.#store)throw new OpiStoreError('store_missing',0,'This call needs Leak protection: set OPIKEY_DATABASE_URL (or pass { store }) so the SDK can write one-time codes, or run on an approved computer.');
  const code=makeCode();const store=this.#store;
  try{await store.put([{hash:await hashCode(code),purpose:'call',expiresAt:new Date(Date.now()+CODE_TTL_MS)}]);}
  catch(error){if(error instanceof OpiError)throw error;throw new OpiStoreError('store_unavailable',0,'Couldn\'t write the one-time code, so the call was not sent.');}
  if(store.sweep&&Date.now()-this.#lastSweep>60_000){this.#lastSweep=Date.now();void store.sweep(new Date(Date.now()-SWEEP_AFTER_MS)).catch(()=>undefined);}
  return code;
 }
 #headers(init:RequestInit){const h=new Headers(init.headers);h.delete('authorization');h.delete('opi-code');h.delete('opi-device');h.delete('opi-project');h.set('x-opi-client',`opikey-sdk/${SDK_VERSION}`);try{h.set('user-agent',`opikey-sdk/${SDK_VERSION}`);}catch{/* Not settable in some runtimes. */}
  if(this.#device){h.set('opi-device',this.#device);if(this.#project)h.set('opi-project',this.#project);}else h.set('authorization',`Bearer ${this.#key}`);return h;}
 /** Sends a request. Calls that need Leak protection get a fresh code; retries always use a new code and only happen when OPIKey says nothing was sent. */
 async #send(path:string,init:RequestInit={},options:SendOptions={}):Promise<Response>{
  // Leak protection is optional per project: without a code list the call goes with the OPI Key alone, and OPIKey says if a code is needed.
  let ring=!!options.ring&&!this.#device&&!!(this.#store||this.#codes);
  for(let attempt=0;;attempt++){
   const headers=this.#headers(init);if(ring)headers.set('opi-code',await this.#code());
   let response:Response;
   try{response=await globalThis.fetch(this.baseUrl+path,{...init,headers,redirect:'manual'});}
   catch(error){if(ring&&options.idempotent&&attempt<2&&!init.signal?.aborted){await wait(200*(attempt+1));continue;}throw error;}
   if(response.ok||response.status<400)return response;
   const {code}=await errorCode(response);
   if(code==='code_missing'&&!ring&&!this.#device&&(this.#store||this.#codes)&&attempt<1){ring=true;continue;} // Endpoint needs a code after all.
   if(ring&&code==='doorbell_unreachable'&&attempt<2){await wait(250*(attempt+1));continue;} // Nothing was forwarded.
   if(ring&&code==='code_expired'&&attempt<1)continue; // Nothing was forwarded.
   if(code==='ringback_not_set_up')await this.#register();
   return response;
  }
 }
 async #register(){if(this.#registered||!this.#doorbell||this.#device)return;this.#registered=true;
  try{await globalThis.fetch(this.baseUrl+'/api/public/v1/ringback/doorbells',{method:'POST',headers:(()=>{const h=this.#headers({});h.set('content-type','application/json');return h;})(),body:JSON.stringify({url:this.#doorbell}),redirect:'manual'});}catch{/* The error below still explains what to do. */}}
 async #request(path:string,init:RequestInit={},options:SendOptions={}){
  const response=await this.#send(path,init,options);if(response.ok)return response;
  const {code,details}=await errorCode(response);throw this.#error(code,response.status,details);}
 #error(code:string,status:number,details:Details){
  if(code==='ringback_not_set_up'){
   const host=this.#doorbell?new URL(this.#doorbell).host:null;
   return new OpiRingbackSetupError(code,status,host?`Leak protection isn't set up yet. Your doorbell (${host}) was sent to OPIKey: approve it in OPIKey → your project → OPI Key → Leak protection, then retry.`:'Leak protection isn\'t set up for this key, and OPIKEY_DOORBELL_URL isn\'t set, so the SDK couldn\'t send your doorbell to OPIKey.',details);}
  return typedError(code,status,details);}
 async #json<T>(path:string,init:RequestInit={},options:SendOptions={}):Promise<T>{return (await this.#request(path,init,options)).json() as Promise<T>;}

 /**
  * AI mode: ask in plain language. OPIKey picks the APIs this key may use, checks the plan for safety, makes the calls and returns the result.
  * Risky writes come back with `status: 'needs_confirmation'`; send the same input again with `{ confirmId }` to run them.
  */
 async ai(input:string,options:AiOptions={}):Promise<AiResult>{
  if(typeof input!=='string'||!input.trim()||input.length>4000)throw new OpiError('invalid_request',0,'Provide an input of 1–4,000 characters.');
  if(options.model!==undefined&&options.model!=='fast'&&options.model!=='smart')throw new OpiError('invalid_request',0,'model must be "fast" or "smart".');
  if(options.confirmId!==undefined&&!UUID.test(options.confirmId))throw new OpiError('invalid_request',0,'Invalid confirm_id.');
  return this.#json<AiResult>('/api/public/v1/ai',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input,...(options.model?{model:options.model}:{}),...(options.confirmId?{confirm_id:options.confirmId}:{})}),...(options.signal?{signal:options.signal}:{})},{ring:true});
 }

 /**
  * Exact call through the gateway. The real API key is added by OPIKey and never reaches your code.
  * OPIKey's own errors throw; the provider's own error responses are returned as they are.
  * Accepts `call({ api, method, path, body })` or `call(api, method, path, body)`.
  */
 async call(input:CallInput|string,method?:HttpMethod,path?:string,body?:unknown):Promise<CallResult>{
  const c:CallInput=typeof input==='string'?{api:input,method:method??'GET',path:path??'',...(body!==undefined?{body}:{})}:input;
  const m=(c.method??'GET').toUpperCase() as HttpMethod;if(!METHODS.has(m))throw new OpiError('invalid_request',0,'Unsupported HTTP method.');
  let p=apiPath(c.api,c.path);
  if(c.query){const q=new URLSearchParams();for(const [k,v]of Object.entries(c.query))if(v!==undefined)q.set(k,String(v));const s=q.toString();if(s)p+=(p.includes('?')?'&':'?')+s;}
  const headers=new Headers(c.headers);const encoded=c.body!==undefined&&m!=='GET'&&m!=='HEAD'?encodeBody(c.body,headers):undefined;
  const response=await this.#send(p,{method:m,headers,...(encoded!==undefined?{body:encoded}:{}),...(c.signal?{signal:c.signal}:{})},{ring:true,idempotent:SAFE_METHODS.has(m)});
  if(!response.ok){const {code,details}=await errorCode(response);if(OPIKEY_CODES.has(code)||response.status===401||response.status===402)throw this.#error(code,response.status,details);}
  const rb=response.headers.get('x-opi-ringback');
  return {response,status:response.status,ok:response.ok,check:headerJson<Check>(response,'x-opi-check'),usage:headerJson<Usage>(response,'x-opi-usage'),costUsd:headerNumber(response,'x-opi-cost-usd'),ringback:rb==='confirmed'||rb==='device'?rb:null};
 }

 /** Up to 20 exact calls in parallel, with one ring for the whole batch. */
 async batch(calls:BatchCall[],options:{signal?:AbortSignal}={}):Promise<BatchResult>{
  if(!Array.isArray(calls)||calls.length<1||calls.length>20)throw new OpiError('invalid_request',0,'Send between 1 and 20 calls.');
  const clean=calls.map(c=>{const m=(c.method??'GET').toUpperCase() as HttpMethod;if(!METHODS.has(m))throw new OpiError('invalid_request',0,'Unsupported HTTP method.');apiPath(c.api,c.path);return {api:c.api,method:m,path:c.path,...(c.query?{query:c.query}:{}),...(c.headers?{headers:c.headers}:{}),...(c.body!==undefined?{body:c.body}:{})};});
  return this.#json<BatchResult>('/api/public/v1/call',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({calls:clean}),...(options.signal?{signal:options.signal}:{})},{ring:true,idempotent:clean.every(c=>SAFE_METHODS.has(c.method))});
 }

 /** Gateway call returning the raw Response. Prefer `call()`. Any non-2xx response throws. */
 fetch(api:string,path:string,init:RequestInit={}){const m=(init.method??'GET').toUpperCase();return this.#request(apiPath(api,path),init,{ring:true,idempotent:SAFE_METHODS.has(m)});}

 /** This key's name, access, AI writes setting, Leak protection status and project. Never secret values. */
 whoami():Promise<KeyInfo>{return this.#json<KeyInfo>('/api/public/v1/key');}
 /** Revoke this connection: an OPI Key revokes itself; an approved computer removes its own approval. */
 async revokeThisKey():Promise<void>{await this.#request('/api/public/v1/key/revoke',{method:'POST'});}
 /** This month's usage in dollars, split into API calls and AI mode. */
 usage():Promise<AccountUsage>{return this.#json<AccountUsage>('/api/public/usage');}
 /** Names and metadata of the APIs this key can use. Never values. */
 async listSecrets():Promise<SecretMetadata[]>{return (await this.#json<{secrets:SecretMetadata[]}>('/api/public/secrets')).secrets;}
 /** Add API keys to the Vault (up to 200 per call). Values are encrypted by OPIKey and never returned. Works from an approved computer. */
 async importSecrets(secrets:ImportSecret[],options:{onConflict?:'skip'|'replace'}={}):Promise<ImportResult>{
  if(!Array.isArray(secrets)||secrets.length<1||secrets.length>200)throw new OpiError('invalid_request',0,'Import between 1 and 200 secrets at a time.');
  for(const s of secrets)if(!s||typeof s.name!=='string'||!API_NAME.test(s.name)||typeof s.value!=='string'||!s.value)throw new OpiError('invalid_request',0,'Each secret needs a name (letters, numbers, . _ -, up to 64) and a value.');
  return this.#json<ImportResult>('/api/public/v1/vault/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secrets:secrets.map(s=>({name:s.name,value:s.value,...(s.service?{service:s.service}:{}),...(s.base_url?{base_url:s.base_url}:{})})),on_conflict:options.onConflict??'skip'})});
 }
 /** Wait until the owner approves or denies a held request. Returns the final status. */
 async waitForApproval(id:string,options:{timeoutMs:number}){if(!UUID.test(id))throw new OpiError('invalid_approval',0,'Invalid approval identifier.');const deadline=Date.now()+options.timeoutMs;
  while(Date.now()<deadline){const remaining=deadline-Date.now();const result=await this.#json<{status:string}>('/api/public/approvals/'+encodeURIComponent(id),{signal:AbortSignal.timeout(Math.max(1,remaining))});if(result.status!=='pending')return result.status;await wait(Math.min(1000,Math.max(1,deadline-Date.now())));}
  throw new OpiTimeoutError('approval_timeout',0,'Approval wait timed out.');}

 // Leak protection
 /** Send your doorbell's address to OPIKey. The owner then approves it in OPIKey. Defaults to OPIKEY_DOORBELL_URL. */
 async registerDoorbell(url?:string):Promise<{doorbell:Doorbell;reason?:string}>{const target=url?doorbellUrl(url):this.#doorbell;if(!target)throw new OpiDoorbellUrlError('doorbell_url_missing',0,'Set OPIKEY_DOORBELL_URL or pass the doorbell URL.');
  this.#registered=true;return this.#json('/api/public/v1/ringback/doorbells',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:target})});}
 /** Leak protection status and this key's doorbells. */
 ringback():Promise<RingbackInfo>{return this.#json<RingbackInfo>('/api/public/v1/ringback');}
 /** Ask OPIKey to test your doorbell end to end: reached, signature accepted, code saved, code confirmed and crossed off. */
 testRingback():Promise<RingbackTest>{return this.#json<RingbackTest>('/api/public/v1/ringback/test',{method:'POST'});}
 /** Approved computers on your account. */
 async devices():Promise<Device[]>{return (await this.#json<{devices:Device[]}>('/api/public/v1/devices')).devices;}
 /** Remove an approved computer. */
 async removeDevice(id:string){if(!UUID.test(id))throw new OpiError('invalid_request',0,'Invalid device id.');await this.#request('/api/public/v1/devices/'+encodeURIComponent(id),{method:'DELETE'});}

 /**
  * A short-lived key for an agent sandbox, with a pack of one-time codes written to YOUR code list.
  * Give the sandbox `{ key, codes }`: there, `new OpiKey({ key, codes })` uses one code per call and OPIKey rings your app to confirm each one.
  */
 async sandboxKey(options:{name:string;apis:string[];ttlMinutes?:number;codes?:number;writes?:boolean}):Promise<SandboxKey>{
  const ttl=options.ttlMinutes??60;const count=options.codes??200;
  if(!options.name||options.name.length>80)throw new OpiError('invalid_request',0,'Give the sandbox key a name of up to 80 characters.');
  if(!Number.isInteger(ttl)||ttl<1||ttl>1440)throw new OpiError('invalid_request',0,'ttlMinutes must be between 1 and 1440 (24 hours).');
  if(!Number.isInteger(count)||count<1||count>2000)throw new OpiError('invalid_request',0,'codes must be between 1 and 2000.');
  if(!this.#store)throw new OpiStoreError('store_missing',0,'sandboxKey() writes its codes to your code list: set OPIKEY_DATABASE_URL or pass { store }.');
  if(!Array.isArray(options.apis)||!options.apis.length)throw new OpiError('invalid_request',0,'Choose at least one API for the sandbox key.');
  let ids=options.apis;if(ids.some(a=>!UUID.test(a))){const list=await this.listSecrets();ids=options.apis.map(a=>UUID.test(a)?a:list.find(s=>s.name===a)?.id??'');if(ids.includes(''))throw new OpiError('invalid_request',0,'Unknown API name for this key.');}
  const deadline=new Date(Date.now()+ttl*60_000).toISOString();
  const created=await this.#json<{id:string;key:string;name:string;deadline:string;project_id?:string}>('/api/public/v1/temporary-keys',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:options.name,apis:ids,deadline,sandbox:true,writes:!!options.writes})},{ring:true});
  const codes=Array.from({length:count},makeCode);const expiresAt=new Date(created.deadline);
  try{for(let i=0;i<codes.length;i+=500)await this.#store.put(await Promise.all(codes.slice(i,i+500).map(async c=>({hash:await hashCode(c),purpose:'child' as const,expiresAt}))));}
  catch{throw new OpiStoreError('store_unavailable',0,`The sandbox key was created (${created.id}) but its codes couldn't be saved. It expires on its own at ${created.deadline}; revoke it in OPIKey if you won't use it.`);}
  return {...created,codes};
 }

 /** MCP over HTTP for the CLI bridge (`opi mcp`). Sends one JSON-RPC message and returns the replies. */
 async mcp(message:unknown,options:{sessionId?:string;signal?:AbortSignal}={}):Promise<{sessionId:string|null;messages:unknown[]}>{
  const headers=new Headers({'content-type':'application/json',accept:'application/json, text/event-stream'});if(options.sessionId)headers.set('mcp-session-id',options.sessionId);
  const response=await this.#request('/api/public/mcp',{method:'POST',headers,body:JSON.stringify(message),...(options.signal?{signal:options.signal}:{})},{ring:true});
  const sessionId=response.headers.get('mcp-session-id');const type=response.headers.get('content-type')??'';const text=response.status===202?'':await response.text();const messages:unknown[]=[];
  if(type.includes('text/event-stream')){for(const line of text.split(/\r?\n/))if(line.startsWith('data:')){try{messages.push(JSON.parse(line.slice(5).trim()));}catch{/* Ignore non-JSON events. */}}}
  else if(text.trim()){const parsed:unknown=JSON.parse(text);if(Array.isArray(parsed))messages.push(...parsed);else messages.push(parsed);}
  return {sessionId,messages};
 }

 /** Checks your Leak protection setup and says how to fix each problem. Never prints keys or codes. */
 async doctor(options:{keysUrl?:string}={}):Promise<{ok:boolean;checks:DoctorCheck[]}>{
  const checks:DoctorCheck[]=[];const add=(name:string,ok:boolean,detail?:string,fix?:string)=>checks.push({name,ok,...(detail?{detail}:{}),...(fix?{fix}:{})});
  add('credentials',true,this.#device?'approved computer session':this.#codes?'sandbox key with codes':'OPI Key (value hidden)');
  if(this.#device){add('ring-back',true,'approved computers skip the ring');}
  else if(this.#codes){add('codes',this.#codes.length>0,`${this.#codes.length} codes left`,this.#codes.length?undefined:'Create a new sandbox key.');}
  else{
   const store=this.#store;
   if(!store)add('code store',false,undefined,'Set OPIKEY_DATABASE_URL to the Postgres database that holds opikey_codes (the same one your doorbell uses).');
   else{
    add('code store',true,store.kind);
    if(store.kind==='memory'&&serverless(env()))add('memory store',false,'this looks like a serverless platform','Use postgresStore (OPIKEY_DATABASE_URL): each request may run in a different process.');
    try{const code=makeCode();const hash=await hashCode(code);await store.put([{hash,purpose:'test',expiresAt:new Date(Date.now()+CODE_TTL_MS)}]);const first=await store.take(hash);const second=await store.take(hash);
     add('save, find and cross off a code',first==='mine'&&second==='unknown',`${first} then ${second}`,first==='mine'&&second==='unknown'?undefined:'The store must delete the row and return it in one step.');}
    catch{add('save, find and cross off a code',false,undefined,'Check OPIKEY_DATABASE_URL, that the opikey_codes table exists (opi init writes the SQL) and that the postgres driver is installed.');}
   }
   add('doorbell address',!!this.#doorbell,this.#doorbell?new URL(this.#doorbell).host:undefined,this.#doorbell?undefined:'Set OPIKEY_DOORBELL_URL to your doorbell route\'s public https address.');
  }
  try{const r=await globalThis.fetch(options.keysUrl??RING_KEYS_URL,{headers:{accept:'application/json'}});const data=await r.json() as {keys?:{crv?:string}[]};add('OPIKey signing keys',r.ok&&!!data.keys?.some(k=>k.crv==='Ed25519'));}
  catch{add('OPIKey signing keys',false,undefined,'Your server must be able to reach opikey.ai over HTTPS.');}
  try{const info=await this.ringback();add('ring-back status',info.status==='working'||!!this.#device,info.status,info.status==='working'?undefined:info.status==='waiting'?'Approve the doorbell in OPIKey → OPI Key → Leak protection.':'Deploy your doorbell, then run opi ringback test.');}
  catch(error){add('ring-back status',false,error instanceof OpiError?error.code:'unreachable',error instanceof OpiError?error.fix:undefined);}
  return {ok:checks.every(c=>c.ok),checks};
 }
}

/** Earlier name of `OpiKey`. */
export const Opi=OpiKey;export type Opi=OpiKey;
