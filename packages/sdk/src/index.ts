/**
 * @opikey/sdk: one OPI key for every API key.
 * Call any API key in your OPIKey account through the gateway with one OPI key.
 * The real API keys never reach your code.
 */
import {OpiError,OpiAuthError,OpiTimeoutError,typedError,safeMessages,OPIKEY_CODES,type Details} from './errors.js';
import {SDK_VERSION} from './version.js';

export * from './errors.js';
export {SDK_VERSION} from './version.js';

export type HttpMethod='GET'|'HEAD'|'POST'|'PUT'|'PATCH'|'DELETE'|'OPTIONS';
export type CallInput={
 /** The name of the API key in your OPIKey account, e.g. "openai". */
 api:string;
 method?:HttpMethod;
 /** The path on that API, e.g. "/v1/models". */
 path:string;
 body?:unknown;
 query?:Record<string,string|number|boolean|undefined>;
 headers?:HeadersInit;
 signal?:AbortSignal;
};
/** The result of a gateway call. `response` is the provider's response, unchanged. */
export type CallResult={response:Response;status:number;ok:boolean;
 /** Set when the call is held for the owner's approval (status 202). Wait with `waitForApproval`. */
 approvalId:string|null};
export type OpiKeyOptions={
 /** Your OPI key. Defaults to the OPI_KEY environment variable (OPIKEY also works). */
 key?:string;
 baseUrl?:string;
 /** OPI keys belong on servers and in agents, never in browser code. */
 allowBrowser?:boolean;
};

type Env=Record<string,string|undefined>;
const env=():Env|undefined=>(globalThis as typeof globalThis&{process?:{env?:Env}}).process?.env;
export function secureBaseUrl(value:string){const url=new URL(value);if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!(url.protocol==='https:'||(url.protocol==='http:'&&url.hostname==='localhost')))throw new OpiError('invalid_base_url',0,'Use HTTPS, or http://localhost for development.');return url.origin;}
const SAFE_DETAIL=/^[A-Za-z0-9_.:@\/-]{1,120}$/;
function safeDetails(error:object):Details{const out:Details={};for(const [k,v]of Object.entries(error)){if(k==='message'||k==='code'||!/^[a-z_]{1,40}$/.test(k))continue;if(typeof v==='number'&&Number.isFinite(v))out[k]=v;else if(typeof v==='boolean'||v===null)out[k]=v;else if(typeof v==='string'&&SAFE_DETAIL.test(v))out[k]=v;}return out;}
async function errorCode(response:Response){let data:unknown;try{data=await response.clone().json();}catch{/* Never echo arbitrary response content. */}
 const error=data&&typeof data==='object'&&'error'in data&&data.error&&typeof data.error==='object'?data.error:null;
 const code=error&&'code'in error&&typeof error.code==='string'&&/^[a-z_]{1,60}$/.test(error.code)?error.code:'request_failed';
 return {code,details:error?safeDetails(error):{}};}
/** Throws a typed OpiError for a non-2xx response. */
export async function checkResponse(response:Response):Promise<Response>{if(response.ok)return response;const {code,details}=await errorCode(response);throw typedError(code,response.status,details);}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const API_NAME=/^[A-Za-z0-9_.-]{1,64}$/;
const METHODS=new Set<HttpMethod>(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const SAFE_METHODS=new Set(['GET','HEAD','OPTIONS']);
/** The gateway path for an API key name and a path on that API: /v1/<name>/<path>. */
export function gatewayPath(api:string,path:string){if(!API_NAME.test(api)||!path.startsWith('/')||path.startsWith('//'))throw new OpiError('invalid_request',0,'Provide an API key name from your OPIKey account and an absolute path.');return '/v1/'+encodeURIComponent(api)+path;}
function isBrowser(){const g=globalThis as {window?:unknown;document?:unknown};return typeof g.window!=='undefined'&&typeof g.document!=='undefined';}
function encodeBody(body:unknown,headers:Headers):BodyInit{
 if(typeof body==='string'||body instanceof ArrayBuffer||body instanceof Uint8Array||(typeof Blob!=='undefined'&&body instanceof Blob)||(typeof FormData!=='undefined'&&body instanceof FormData)||(typeof URLSearchParams!=='undefined'&&body instanceof URLSearchParams))return body as BodyInit;
 if(!headers.has('content-type'))headers.set('content-type','application/json');return JSON.stringify(body);}
const wait=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));

/** OPIKey client. */
export class OpiKey{
 #key:string;
 readonly baseUrl:string;
 constructor(options:OpiKeyOptions={}){
  if(isBrowser()&&!options.allowBrowser)throw new OpiError('browser_origin_blocked',0,safeMessages['browser_origin_blocked']);
  const e=env();
  this.#key=(options.key??(e?.['OPI_KEY']||e?.['OPIKEY']||'')).trim();
  if(!this.#key)throw new OpiAuthError('missing_key',401,'An OPI key is required. Pass { key } or set OPI_KEY.');
  this.baseUrl=secureBaseUrl(options.baseUrl??'https://opikey.ai');
 }
 toString(){return 'OpiKey { key: [hidden] }';}
 toJSON(){return {baseUrl:this.baseUrl,key:'[hidden]'};}
 [Symbol.for('nodejs.util.inspect.custom')](){return this.toString();}

 #headers(init:RequestInit){const h=new Headers(init.headers);h.delete('authorization');h.set('x-opi-client',`opikey-sdk/${SDK_VERSION}`);try{h.set('user-agent',`opikey-sdk/${SDK_VERSION}`);}catch{/* Not settable in some runtimes. */}h.set('authorization',`Bearer ${this.#key}`);return h;}
 /** Safe (GET/HEAD/OPTIONS) requests are retried twice on a network failure; nothing else is retried. */
 async #send(path:string,init:RequestInit={},idempotent=false):Promise<Response>{
  for(let attempt=0;;attempt++){
   try{return await globalThis.fetch(this.baseUrl+path,{...init,headers:this.#headers(init),redirect:'manual'});}
   catch(error){if(idempotent&&attempt<2&&!init.signal?.aborted){await wait(200*(attempt+1));continue;}throw error;}
  }
 }

 /**
  * Call an API through OPIKey. OPIKey adds the real API key; it never reaches your code.
  * OPIKey's own errors (bad key, no access, limits, balance) throw; the provider's own responses are returned as they are.
  * A call held for approval returns status 202 with `approvalId`.
  * Accepts `call({ api, method, path, body })` or `call(api, method, path, body)`.
  */
 async call(input:CallInput|string,method?:HttpMethod,path?:string,body?:unknown):Promise<CallResult>{
  const c:CallInput=typeof input==='string'?{api:input,method:method??'GET',path:path??'',...(body!==undefined?{body}:{})}:input;
  const m=(c.method??'GET').toUpperCase() as HttpMethod;if(!METHODS.has(m))throw new OpiError('invalid_request',0,'Unsupported HTTP method.');
  let p=gatewayPath(c.api,c.path);
  if(c.query){const q=new URLSearchParams();for(const [k,v]of Object.entries(c.query))if(v!==undefined)q.set(k,String(v));const s=q.toString();if(s)p+=(p.includes('?')?'&':'?')+s;}
  const headers=new Headers(c.headers);const encoded=c.body!==undefined&&m!=='GET'&&m!=='HEAD'?encodeBody(c.body,headers):undefined;
  const response=await this.#send(p,{method:m,headers,...(encoded!==undefined?{body:encoded}:{}),...(c.signal?{signal:c.signal}:{})},SAFE_METHODS.has(m));
  if(!response.ok){const {code,details}=await errorCode(response);if(OPIKEY_CODES.has(code))throw typedError(code,response.status,details);}
  let approvalId:string|null=null;
  if(response.status===202){try{const data=await response.clone().json() as {status?:string;approval_id?:string};if(data.status==='awaiting_approval'&&typeof data.approval_id==='string'&&UUID.test(data.approval_id))approvalId=data.approval_id;}catch{/* Not a held call. */}}
  return {response,status:response.status,ok:response.ok,approvalId};
 }

 /** Gateway call returning the raw Response, like fetch. Nothing throws on provider errors. */
 fetch(api:string,path:string,init:RequestInit={}){const m=(init.method??'GET').toUpperCase();return this.#send(gatewayPath(api,path),init,SAFE_METHODS.has(m));}

 /** Wait until the owner approves or denies a held call. Returns the final status, e.g. "approved" or "denied". */
 async waitForApproval(id:string,options:{timeoutMs:number}){if(!UUID.test(id))throw new OpiError('invalid_approval',0,'Invalid approval identifier.');const deadline=Date.now()+options.timeoutMs;
  while(Date.now()<deadline){const response=await checkResponse(await this.#send('/api/public/approvals/'+encodeURIComponent(id),{signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))},true));
   const result=await response.json() as {status:string};if(result.status!=='pending')return result.status;await wait(Math.min(1000,Math.max(1,deadline-Date.now())));}
  throw new OpiTimeoutError('approval_timeout',0,'Approval wait timed out.');}
}

/** Earlier name of `OpiKey`. */
export const Opi=OpiKey;export type Opi=OpiKey;
