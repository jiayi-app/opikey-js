import {afterEach,describe,expect,it,vi} from 'vitest';
import {OpiKey,Opi,OpiError,OpiKeyError,OpiInsufficientCreditsError,InsufficientCreditsError,OpiBudgetExhaustedError,OpiSecurityBlockedError,OpiApprovalRequiredError,OpiConfirmationError,OpiFeaturePausedError,OpiAiUnavailableError,OpiForbiddenError,OpiAuthError,memoryStore,type AiResult} from '../src/index';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const ID='10000000-0000-4000-8000-000000000001';
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response|Promise<Response>){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const body=(c:Call|undefined)=>JSON.parse(String(c?.init.body));
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);
const opi=()=>new OpiKey({key:'synthetic',store:memoryStore()});
const usage={api_calls:1,model:'google/gemini-3.1-flash-lite',input_tokens:1520,output_tokens:310,model_cost_usd:0.00084,total_usd:0.0034};
const check={verdict:'allowed',reason:'passed',safety:'checked'};
const done:AiResult={result:'Sent.',calls:[{api:'resend',method:'POST',path:'/emails',status:200}],status:'done',usage,check};

describe('client',()=>{
 it('reads OPI_KEY first, then the older OPIKEY_KEY and OPIKEY, and keeps Opi as an alias',async()=>{const calls=server(()=>Response.json({secrets:[]}));vi.stubEnv('OPIKEY_KEY','older');vi.stubEnv('OPI_KEY','from-new-var');await new OpiKey().listSecrets();expect(header(calls[0],'authorization')).toBe('Bearer from-new-var');
  vi.unstubAllEnvs();vi.stubEnv('OPI_KEY','');vi.stubEnv('OPIKEY_KEY','');vi.stubEnv('OPIKEY','from-old-var');await new Opi().listSecrets();expect(header(calls[1],'authorization')).toBe('Bearer from-old-var');expect(Opi).toBe(OpiKey);});
 it('requires a key or an approved-computer session',()=>{vi.stubEnv('OPI_KEY','');vi.stubEnv('OPIKEY_KEY','');vi.stubEnv('OPIKEY','');vi.stubEnv('OPI_DEVICE','');expect(()=>new OpiKey()).toThrow(OpiAuthError);});
 it('refuses to run in browser code unless allowed',()=>{vi.stubGlobal('window',{});vi.stubGlobal('document',{});expect(()=>opi()).toThrow(/browser/);expect(()=>new OpiKey({key:'synthetic',allowBrowser:true})).not.toThrow();});
 it('exports the documented error names',()=>{expect(OpiKeyError).toBe(OpiError);expect(InsufficientCreditsError).toBe(OpiInsufficientCreditsError);});
 it('identifies itself as SDK 0.6',async()=>{const calls=server(()=>Response.json({secrets:[]}));await opi().listSecrets();expect(header(calls[0],'x-opi-client')).toBe('opikey-sdk/0.6.0');});
});

describe('AI mode',()=>{
 it('sends the input and model with a one-time code, and returns result, calls, usage and check',async()=>{const calls=server(()=>Response.json(done));const r=await opi().ai('send Sam a receipt for order 1042 with Resend',{model:'fast'});
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/ai');expect(calls[0]?.init.method).toBe('POST');expect(body(calls[0])).toEqual({input:'send Sam a receipt for order 1042 with Resend',model:'fast'});
  expect(header(calls[0],'opi-code')).toMatch(/^opc_[A-Za-z0-9_-]{43}$/);expect(r.status).toBe('done');expect(r.check.safety).toBe('checked');});
 it('returns a preview for risky writes, then runs it with confirm_id and a new code',async()=>{const preview={...done,status:'needs_confirmation',calls:[],confirm_id:ID,planned_calls:[{api:'stripe',method:'DELETE',path:'/v1/customers/cus_1'}],reason:'Deletes a customer'};
  const calls=server((_,init)=>Response.json(JSON.parse(String(init.body)).confirm_id?done:preview));const o=opi();
  const first=await o.ai('delete customer cus_1');expect(first.status).toBe('needs_confirmation');
  const second=await o.ai('delete customer cus_1',{confirmId:first.confirm_id!});expect(second.status).toBe('done');expect(body(calls[1])).toEqual({input:'delete customer cus_1',confirm_id:ID});
  expect(header(calls[0],'opi-code')).not.toBe(header(calls[1],'opi-code'));});
 it('passes through multi-round results: rounds, partial runs and owner approvals',async()=>{server(()=>Response.json({...done,rounds:3,status:'needs_approval',calls:[],reason:'owner_approval_required',request_id:ID}));const r=await opi().ai('refund the duplicate charge');
  expect(r.status).toBe('needs_approval');expect(r.request_id).toBe(ID);expect(r.rounds).toBe(3);});
 it('validates input, model and confirm_id before any request',async()=>{const calls=server(()=>Response.json(done));
  await expect(opi().ai('')).rejects.toMatchObject({code:'invalid_request'});await expect(opi().ai('x'.repeat(4001))).rejects.toMatchObject({code:'invalid_request'});
  await expect(opi().ai('hi',{model:'huge' as never})).rejects.toMatchObject({code:'invalid_request'});await expect(opi().ai('hi',{confirmId:'../x'})).rejects.toMatchObject({code:'invalid_request'});expect(calls).toHaveLength(0);});
 it.each([[409,'confirmation_invalid',OpiConfirmationError],[503,'ai_mode_unavailable',OpiAiUnavailableError],[410,'feature_paused',OpiFeaturePausedError],[403,'browser_origin_blocked',OpiForbiddenError],[403,'check_held',OpiApprovalRequiredError],[403,'safety_check_blocked',OpiSecurityBlockedError]] as const)('maps %s %s to a typed error',async(status,code,klass)=>{server(()=>Response.json({error:{code}},{status}));await expect(opi().ai('hi')).rejects.toBeInstanceOf(klass);});
});

describe('exact calls',()=>{
 it('builds the gateway path, query and JSON body, and parses check, usage, cost and Ring-back from headers',async()=>{const calls=server(()=>Response.json({id:'em_1'},{headers:{'x-opi-check':JSON.stringify(check),'x-opi-usage':JSON.stringify(usage),'x-opi-cost-usd':'0.001','x-opi-ringback':'confirmed'}}));
  const r=await opi().call({api:'resend',method:'POST',path:'/emails',query:{dry:true,skip:undefined},body:{to:'sam@example.com'}});
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/gateway/resend/emails?dry=true');expect(calls[0]?.init.method).toBe('POST');expect(body(calls[0])).toEqual({to:'sam@example.com'});expect(header(calls[0],'content-type')).toBe('application/json');
  expect(r.ok).toBe(true);expect(r.check?.verdict).toBe('allowed');expect(r.costUsd).toBe(0.001);expect(r.ringback).toBe('confirmed');expect(await r.response.json()).toEqual({id:'em_1'});});
 it('also takes call(api, method, path, body)',async()=>{const calls=server(()=>Response.json({}));await opi().call('stripe','POST','/v1/refunds',{charge:'ch_1'});expect(calls[0]?.url).toBe('https://opikey.ai/api/public/gateway/stripe/v1/refunds');expect(body(calls[0])).toEqual({charge:'ch_1'});});
 it('never sends a body on GET and ignores malformed headers',async()=>{const calls=server(()=>new Response('ok',{headers:{'x-opi-check':'not json','x-opi-cost-usd':'lots'}}));const r=await opi().call({api:'openai',path:'/v1/models',body:{ignored:true}});expect(calls[0]?.init.body).toBeUndefined();expect(r.check).toBeNull();expect(r.costUsd).toBeNull();expect(r.ringback).toBeNull();});
 it('returns the provider\'s own error responses instead of throwing',async()=>{server(()=>Response.json({error:{code:'resource_missing',message:'No such customer'}},{status:404}));const r=await opi().call({api:'stripe',path:'/v1/customers/cus_x'});expect(r.ok).toBe(false);expect(r.status).toBe(404);});
 it('throws OPIKey errors: balance, limits and blocks',async()=>{server(()=>Response.json({error:{code:'insufficient_credits',needed:13,available:2}},{status:402}));const e=await opi().call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiInsufficientCreditsError);expect(e.details).toEqual({needed:13,available:2});
  server(()=>Response.json({error:{code:'call_limit_reached'}},{status:429}));await expect(opi().call({api:'a',path:'/x'})).rejects.toBeInstanceOf(OpiBudgetExhaustedError);
  server(()=>Response.json({error:{code:'security_blocked',incident_id:ID}},{status:403}));const b=await opi().call({api:'a',path:'/x'}).catch(x=>x);expect(b).toBeInstanceOf(OpiSecurityBlockedError);expect(b.incidentId).toBe(ID);expect(b.message).not.toMatch(/firewall/i);});
 it('rejects bad API names, paths and methods before any request',async()=>{const calls=server(()=>Response.json({}));await expect(opi().call({api:'../x',path:'/y'})).rejects.toBeInstanceOf(OpiError);await expect(opi().call({api:'a',path:'//evil.example'})).rejects.toBeInstanceOf(OpiError);await expect(opi().call({api:'a',path:'/x',method:'TRACE' as never})).rejects.toBeInstanceOf(OpiError);expect(calls).toHaveLength(0);});
 it('drops unsafe detail values instead of echoing them',async()=>{server(()=>Response.json({error:{code:'forbidden',message:'secret sk_live_abc',note:'has spaces and sk_live_abc <script>',ok:'fine_value'}},{status:403}));const e=await opi().fetch('a','/x').catch(x=>x);expect(e.message).not.toContain('sk_live');expect(e.details).toEqual({ok:'fine_value'});});
});

describe('batch',()=>{
 it('sends up to 20 calls with one code',async()=>{const calls=server(()=>Response.json({status:'done',calls:[]}));await opi().batch([{api:'openai',path:'/v1/models'},{api:'stripe',method:'GET',path:'/v1/balance'}]);
  expect(calls).toHaveLength(1);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/call');expect(body(calls[0])).toEqual({calls:[{api:'openai',method:'GET',path:'/v1/models'},{api:'stripe',method:'GET',path:'/v1/balance'}]});expect(header(calls[0],'opi-code')).toMatch(/^opc_/);});
 it('validates the batch before sending',async()=>{const calls=server(()=>Response.json({}));await expect(opi().batch([])).rejects.toMatchObject({code:'invalid_request'});await expect(opi().batch(Array.from({length:21},()=>({api:'a',path:'/x'})))).rejects.toMatchObject({code:'invalid_request'});expect(calls).toHaveLength(0);});
});

describe('usage and this key',()=>{
 it('reads this month\'s usage in dollars, split into API calls and AI mode',async()=>{const u={usd_left:8.45,usd_included:15,usd_used:6.55,extra_usd_left:0,resets_at:'2026-12-01T00:00:00Z',breakdown_usd:{api_calls:5.2,ai_mode:1.35}};const calls=server(()=>Response.json(u));expect(await opi().usage()).toEqual(u);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/usage');expect(header(calls[0],'opi-code')).toBeNull();});
 it('whoami reads the key\'s settings, Ring-back status and project',async()=>{const info={id:ID,name:'Shop',prefix:'opk_live_ab12',access:'all',apis:['openai'],ai_writes:'auto',expires_at:null,ringback:'working',project:{id:ID,name:'Shop'}};const calls=server(()=>Response.json(info));expect(await opi().whoami()).toEqual(info);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/key');});
 it('revokeThisKey revokes the calling key only',async()=>{const calls=server(()=>Response.json({revoked:true}));await opi().revokeThisKey();expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/key/revoke');expect(calls[0]?.init.method).toBe('POST');expect(header(calls[0],'authorization')).toBe('Bearer synthetic');});
});

describe('import',()=>{
 it('sends secrets with names kept and returns names only',async()=>{const calls=server(()=>Response.json({imported:[{name:'OPENAI_API_KEY',service:'openai',gateway_ready:true}],skipped:[{name:'OLD',reason:'exists'}]}));
  const r=await opi().importSecrets([{name:'OPENAI_API_KEY',value:'sk-test',service:'openai'},{name:'OLD',value:'x'}]);
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/vault/import');expect(body(calls[0])).toEqual({secrets:[{name:'OPENAI_API_KEY',value:'sk-test',service:'openai'},{name:'OLD',value:'x'}],on_conflict:'skip'});expect(r.skipped[0]?.reason).toBe('exists');});
 it('validates before sending',async()=>{const calls=server(()=>Response.json({}));await expect(opi().importSecrets([])).rejects.toMatchObject({code:'invalid_request'});await expect(opi().importSecrets([{name:'bad name',value:'x'}])).rejects.toMatchObject({code:'invalid_request'});await expect(opi().importSecrets([{name:'A',value:''}])).rejects.toMatchObject({code:'invalid_request'});expect(calls).toHaveLength(0);});
});
