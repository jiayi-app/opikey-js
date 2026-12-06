import {afterEach,describe,expect,it,vi} from 'vitest';
import {inspect} from 'node:util';
import {readFileSync} from 'node:fs';
import {OpiKey,OpiAuthError,OpiForbiddenError,OpiRateLimitError,OpiInsufficientCreditsError,OpiBudgetExhaustedError,SDK_VERSION} from '../src/index';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const key='opi_synthetic_fixture';
describe('OpiKey SDK',()=>{
 it('calls the gateway at /v1/<name>/<path> with the bearer key',async()=>{
  const send=vi.fn(async()=>Response.json({ok:true}));vi.stubGlobal('fetch',send);
  const r=await new OpiKey({key}).call({api:'openai',method:'POST',path:'/v1/responses',body:{x:1},query:{a:'b'},headers:{authorization:'ignored','x-test':'yes'}});
  expect(send.mock.calls[0]?.[0]).toBe('https://opikey.ai/v1/openai/v1/responses?a=b');
  const init=send.mock.calls[0]?.[1] as RequestInit;const h=new Headers(init.headers);
  expect(h.get('authorization')).toBe('Bearer '+key);expect(h.get('x-test')).toBe('yes');expect(h.get('content-type')).toBe('application/json');
  expect(init.body).toBe('{"x":1}');expect(init.redirect).toBe('manual');expect(r.ok).toBe(true);expect(r.approvalId).toBeNull();
 });
 it('accepts the positional form',async()=>{const send=vi.fn(async()=>new Response('ok'));vi.stubGlobal('fetch',send);await new OpiKey({key}).call('resend','GET','/domains');expect(send.mock.calls[0]?.[0]).toBe('https://opikey.ai/v1/resend/domains');});
 it.each([[401,'invalid_key',OpiAuthError],[403,'no_access',OpiForbiddenError],[429,'rate_limited',OpiRateLimitError],[402,'insufficient_balance',OpiInsufficientCreditsError],[429,'daily_cap',OpiBudgetExhaustedError]] as const)('throws OPIKey error %s %s as a typed error',async(status,code,klass)=>{
  vi.stubGlobal('fetch',async()=>Response.json({error:{code,message:'untrusted'}},{status}));
  await expect(new OpiKey({key}).call('openai','GET','/v1/models')).rejects.toBeInstanceOf(klass);
 });
 it('returns provider errors unchanged',async()=>{vi.stubGlobal('fetch',async()=>Response.json({error:{code:'model_not_found'}},{status:404}));const r=await new OpiKey({key}).call('openai','GET','/v1/models/x');expect(r.status).toBe(404);expect(r.ok).toBe(false);});
 it('reports held calls with their approval id',async()=>{const id='00000000-0000-4000-8000-000000000001';vi.stubGlobal('fetch',async()=>Response.json({status:'awaiting_approval',approval_id:id},{status:202}));const r=await new OpiKey({key}).call('stripe','POST','/v1/refunds',{charge:'ch_1'});expect(r.approvalId).toBe(id);});
 it('waits for an approval',async()=>{let n=0;vi.stubGlobal('fetch',async()=>Response.json({status:n++<1?'pending':'approved'}));await expect(new OpiKey({key}).waitForApproval('00000000-0000-4000-8000-000000000001',{timeoutMs:5000})).resolves.toBe('approved');});
 it('reads OPI_KEY from the environment and requires a key',()=>{vi.stubEnv('OPI_KEY','');vi.stubEnv('OPIKEY','');expect(()=>new OpiKey()).toThrow(OpiAuthError);vi.stubEnv('OPI_KEY',key);expect(()=>new OpiKey()).not.toThrow();});
 it('rejects bad API names and paths',async()=>{const c=new OpiKey({key});await expect(c.call('bad name','GET','/x')).rejects.toThrow();await expect(c.call('ok','GET','x')).rejects.toThrow();await expect(c.call('ok','GET','//evil.com')).rejects.toThrow();});
 it('hides the key from JSON, strings and inspect',()=>{const client=new OpiKey({key});expect([JSON.stringify(client),String(client),inspect(client)].every(v=>!v.includes(key))).toBe(true);});
 it('enforces HTTPS and permits only localhost development',()=>{expect(()=>new OpiKey({key,baseUrl:'http://example.com'})).toThrow();expect(()=>new OpiKey({key,baseUrl:'http://localhost:8080'})).not.toThrow();expect(()=>new OpiKey({key,baseUrl:'https://u:p@example.com'})).toThrow();});
 it('keeps SDK_VERSION in step with package.json',()=>{expect(SDK_VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);});
});
