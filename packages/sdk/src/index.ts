/**
 * @opikey/sdk: one key for every key. Call any API in your OPIKey Vault with one OPI Key, in plain language (AI mode) or with exact calls.
 * The real API keys never reach your code.
 */
import {OpiError,OpiAuthError,OpiTimeoutError,typedError,safeMessages,OPIKEY_CODES,type Details} from './errors.js';
import {SDK_VERSION} from './version.js';

export * from './errors.js';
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
 costUsd:number|null};
export type BatchCall={api:string;method?:HttpMethod;path:string;body?:unknown;query?:Record<string,string|number|boolean|null>;headers?:Record<string,string>};
export type BatchCallResult={index:number;api:string;method:string;path:string;status:number;ok:boolean;response:unknown;error?:{code:string;message:string};request_id?:string};
export type BatchResult={status:'done'|'partial'|'failed'|'needs_approval'|'blocked';calls:BatchCallResult[];usage?:Usage;check?:Check;[field:string]:unknown};

export type ImportSecret={name:string;value:string;service?:string;base_url?:string};
export type ImportResult={imported:{name:string;service:string|null;gateway_ready:boolean}[];skipped:{name:string;reason:'exists'|'invalid'|'not_allowed'|string}[]};
/** This key's own settings (`GET /api/public/v1/key`). Never secret values. */
export type KeyInfo={id:string;name:string;prefix:string;access:'all'|'selected';apis:string[];ai_writes:string;expires_at:string|null;project?:{id:string;name:string};[field:string]:unknown};
/** This month's usage in dollars. */
export type AccountUsage={usd_left?:number;usd_included?:number;usd_used?:number;extra_usd_left?:number;breakdown_usd?:{api_calls:number;ai_mode:number};resets_at:string|null;[field:string]:unknown};
export type Device={id:string;name:string;country?:string|null;approved_at?:string;last_used_at?:string|null;projects?:{id:string;name:string}[]};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
type Env=Record<string,string|undefined>;
const env=():Env|undefined=>(globalThis as typeof globalThis&{process?:{env?:Env};Deno?:{env?:{toObject?:()=>Env}}}).process?.env??(()=>{try{return (globalThis as {Deno?:{env?:{toObject?:()=>Env}}}).Deno?.env?.toObject?.();}catch{return undefined;}})();
export function secureBaseUrl(value:string){const url=new URL(value);if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!(url.protocol==='https:'||(url.protocol==='http:'&&url.hostname==='localhost')))throw new OpiError('invalid_base_url',0,'Use HTTPS, or http://localhost for development.');return url.origin;}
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

type SendOptions={idempotent?:boolean};

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
export type OpiKeyOptions={
 /** Your OPI Key. Defaults to OPI_KEY (the older OPIKEY_KEY and OPIKEY also work). Not needed on an approved computer. */
 key?:string;
 baseUrl?:string;
 /** Approved-computer session (from `opi login`). Defaults to OPI_DEVICE. */
 device?:string;
 /** Project to act as, for an approved computer approved for several projects. Defaults to OPI_PROJECT. */
 project?:string;
 /** OPI Keys belong on servers and in agents, never in browser code. */
 allowBrowser?:boolean;
};

/** OPIKey client. */
export class OpiKey{
 #key:string;#device:string;#project:string;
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
 }
 toString(){return 'OpiKey { key: [hidden] }';}
 toJSON(){return {baseUrl:this.baseUrl,key:'[hidden]'};}
 [Symbol.for('nodejs.util.inspect.custom')](){return this.toString();}
 /** How this client signs in: "device" (approved computer) or "key" (an OPI Key). */
 get mode():'device'|'key'{return this.#device?'device':'key';}

 #headers(init:RequestInit){const h=new Headers(init.headers);h.delete('authorization');h.delete('opi-device');h.delete('opi-project');h.set('x-opi-client',`opikey-sdk/${SDK_VERSION}`);try{h.set('user-agent',`opikey-sdk/${SDK_VERSION}`);}catch{/* Not settable in some runtimes. */}
  if(this.#device){h.set('opi-device',this.#device);if(this.#project)h.set('opi-project',this.#project);}else h.set('authorization',`Bearer ${this.#key}`);return h;}
 /** Sends a request. Safe (GET/HEAD) requests are retried twice on a network failure; nothing else is retried. */
 async #send(path:string,init:RequestInit={},options:SendOptions={}):Promise<Response>{
  for(let attempt=0;;attempt++){
   try{return await globalThis.fetch(this.baseUrl+path,{...init,headers:this.#headers(init),redirect:'manual'});}
   catch(error){if(options.idempotent&&attempt<2&&!init.signal?.aborted){await wait(200*(attempt+1));continue;}throw error;}
  }
 }
 async #request(path:string,init:RequestInit={},options:SendOptions={}){
  const response=await this.#send(path,init,options);if(response.ok)return response;
  const {code,details}=await errorCode(response);throw this.#error(code,response.status,details);}
 #error(code:string,status:number,details:Details){return typedError(code,status,details);}
 async #json<T>(path:string,init:RequestInit={},options:SendOptions={}):Promise<T>{return (await this.#request(path,init,options)).json() as Promise<T>;}

 /**
  * AI mode: ask in plain language. OPIKey picks the APIs this key may use, checks the plan for safety, makes the calls and returns the result.
  * Risky writes come back with `status: 'needs_confirmation'`; send the same input again with `{ confirmId }` to run them.
  */
 async ai(input:string,options:AiOptions={}):Promise<AiResult>{
  if(typeof input!=='string'||!input.trim()||input.length>4000)throw new OpiError('invalid_request',0,'Provide an input of 1–4,000 characters.');
  if(options.model!==undefined&&options.model!=='fast'&&options.model!=='smart')throw new OpiError('invalid_request',0,'model must be "fast" or "smart".');
  if(options.confirmId!==undefined&&!UUID.test(options.confirmId))throw new OpiError('invalid_request',0,'Invalid confirm_id.');
  return this.#json<AiResult>('/api/public/v1/ai',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input,...(options.model?{model:options.model}:{}),...(options.confirmId?{confirm_id:options.confirmId}:{})}),...(options.signal?{signal:options.signal}:{})});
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
  const response=await this.#send(p,{method:m,headers,...(encoded!==undefined?{body:encoded}:{}),...(c.signal?{signal:c.signal}:{})},{idempotent:SAFE_METHODS.has(m)});
  if(!response.ok){const {code,details}=await errorCode(response);if(OPIKEY_CODES.has(code)||response.status===401||response.status===402)throw this.#error(code,response.status,details);}
  return {response,status:response.status,ok:response.ok,check:headerJson<Check>(response,'x-opi-check'),usage:headerJson<Usage>(response,'x-opi-usage'),costUsd:headerNumber(response,'x-opi-cost-usd')};
 }

 /** Up to 20 exact calls in parallel. */
 async batch(calls:BatchCall[],options:{signal?:AbortSignal}={}):Promise<BatchResult>{
  if(!Array.isArray(calls)||calls.length<1||calls.length>20)throw new OpiError('invalid_request',0,'Send between 1 and 20 calls.');
  const clean=calls.map(c=>{const m=(c.method??'GET').toUpperCase() as HttpMethod;if(!METHODS.has(m))throw new OpiError('invalid_request',0,'Unsupported HTTP method.');apiPath(c.api,c.path);return {api:c.api,method:m,path:c.path,...(c.query?{query:c.query}:{}),...(c.headers?{headers:c.headers}:{}),...(c.body!==undefined?{body:c.body}:{})};});
  return this.#json<BatchResult>('/api/public/v1/call',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({calls:clean}),...(options.signal?{signal:options.signal}:{})},{idempotent:clean.every(c=>SAFE_METHODS.has(c.method))});
 }

 /** Gateway call returning the raw Response. Prefer `call()`. Any non-2xx response throws. */
 fetch(api:string,path:string,init:RequestInit={}){const m=(init.method??'GET').toUpperCase();return this.#request(apiPath(api,path),init,{idempotent:SAFE_METHODS.has(m)});}

 /** This key's name, access, AI writes setting and project. Never secret values. */
 whoami():Promise<KeyInfo>{return this.#json<KeyInfo>('/api/public/v1/key');}
 /** Revoke this connection: an OPI Key revokes itself; an approved computer removes its own approval. */
 async revokeThisKey():Promise<void>{await this.#request('/api/public/v1/key/revoke',{method:'POST'});}
 /** This month's usage in dollars, split into API calls and AI mode. */
 usage():Promise<AccountUsage>{return this.#json<AccountUsage>('/api/public/usage');}
 /** Names and metadata of the APIs this key can use. Never values. */
 async listSecrets():Promise<SecretMetadata[]>{return (await this.#json<{secrets:SecretMetadata[]}>('/api/public/secrets')).secrets;}
 /** Add API keys to the Vault (up to 200 per call). Values are encrypted by OPIKey and never returned.
  * Works from an approved computer (opi login). */
 async importSecrets(secrets:ImportSecret[],options:{onConflict?:'skip'|'replace'}={}):Promise<ImportResult>{
  if(!Array.isArray(secrets)||secrets.length<1||secrets.length>200)throw new OpiError('invalid_request',0,'Import between 1 and 200 secrets at a time.');
  for(const s of secrets)if(!s||typeof s.name!=='string'||!API_NAME.test(s.name)||typeof s.value!=='string'||!s.value)throw new OpiError('invalid_request',0,'Each secret needs a name (letters, numbers, . _ -, up to 64) and a value.');
  return this.#json<ImportResult>('/api/public/v1/vault/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secrets:secrets.map(s=>({name:s.name,value:s.value,...(s.service?{service:s.service}:{}),...(s.base_url?{base_url:s.base_url}:{})})),on_conflict:options.onConflict??'skip'})});
 }
 /** Wait until the owner approves or denies a held request. Returns the final status. */
 async waitForApproval(id:string,options:{timeoutMs:number}){if(!UUID.test(id))throw new OpiError('invalid_approval',0,'Invalid approval identifier.');const deadline=Date.now()+options.timeoutMs;
  while(Date.now()<deadline){const remaining=deadline-Date.now();const result=await this.#json<{status:string}>('/api/public/approvals/'+encodeURIComponent(id),{signal:AbortSignal.timeout(Math.max(1,remaining))});if(result.status!=='pending')return result.status;await wait(Math.min(1000,Math.max(1,deadline-Date.now())));}
  throw new OpiTimeoutError('approval_timeout',0,'Approval wait timed out.');}

 /** Approved computers on your account. */
 async devices():Promise<Device[]>{return (await this.#json<{devices:Device[]}>('/api/public/v1/devices')).devices;}
 /** Remove an approved computer. */
 async removeDevice(id:string){if(!UUID.test(id))throw new OpiError('invalid_request',0,'Invalid device id.');await this.#request('/api/public/v1/devices/'+encodeURIComponent(id),{method:'DELETE'});}

 /** MCP over HTTP for the CLI bridge (`opi mcp`). Sends one JSON-RPC message and returns the replies. */
 async mcp(message:unknown,options:{sessionId?:string;signal?:AbortSignal}={}):Promise<{sessionId:string|null;messages:unknown[]}>{
  const headers=new Headers({'content-type':'application/json',accept:'application/json, text/event-stream'});if(options.sessionId)headers.set('mcp-session-id',options.sessionId);
  const response=await this.#request('/api/public/mcp',{method:'POST',headers,body:JSON.stringify(message),...(options.signal?{signal:options.signal}:{})});
  const sessionId=response.headers.get('mcp-session-id');const type=response.headers.get('content-type')??'';const text=response.status===202?'':await response.text();const messages:unknown[]=[];
  if(type.includes('text/event-stream')){for(const line of text.split(/\r?\n/))if(line.startsWith('data:')){try{messages.push(JSON.parse(line.slice(5).trim()));}catch{/* Ignore non-JSON events. */}}}
  else if(text.trim()){const parsed:unknown=JSON.parse(text);if(Array.isArray(parsed))messages.push(...parsed);else messages.push(parsed);}
  return {sessionId,messages};
 }

}

/** Earlier name of `OpiKey`. */
export const Opi=OpiKey;export type Opi=OpiKey;
