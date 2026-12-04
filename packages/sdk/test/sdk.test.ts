import {afterEach,describe,expect,it,vi} from 'vitest';
import {inspect} from 'node:util';
import {readFileSync} from 'node:fs';
import {Opi,OpiAuthError,OpiForbiddenError,OpiRateLimitError,OpiApprovalRequiredError,OpiEncryptionUnavailableError,SDK_VERSION,memoryStore} from '../src/index';
afterEach(()=>vi.unstubAllGlobals());
describe('OPI SDK',()=>{
 it('builds gateway paths and handles headers without losing options',async()=>{const send=vi.fn(async()=>new Response('ok'));vi.stubGlobal('fetch',send);await new Opi({key:'synthetic',store:memoryStore()}).fetch('openai','/v1/models',{headers:{'x-test':'yes',authorization:'ignored'},method:'GET'});expect(send.mock.calls[0]?.[0]).toBe('https://opikey.ai/api/public/gateway/openai/v1/models');const init=send.mock.calls[0]?.[1] as RequestInit|undefined;const h=new Headers(init?.headers);expect(h.get('x-test')).toBe('yes');expect(h.get('authorization')).toBe('Bearer synthetic');expect(init?.redirect).toBe('manual');});
 it.each([[401,'invalid_key',OpiAuthError],[403,'forbidden',OpiForbiddenError],[429,'rate_limited',OpiRateLimitError],[503,'encryption_unavailable',OpiEncryptionUnavailableError],[403,'approval_required',OpiApprovalRequiredError]] as const)('maps %s %s to a typed error',async(status,code,klass)=>{vi.stubGlobal('fetch',async()=>Response.json({error:{code,approval_id:'00000000-0000-4000-8000-000000000001',message:'untrusted'}},{status}));await expect(new Opi({key:'synthetic'}).listSecrets()).rejects.toBeInstanceOf(klass);});
 it('hides the key from JSON, strings and inspect',()=>{const client=new Opi({key:'synthetic-private-fixture'});expect([JSON.stringify(client),String(client),inspect(client)].every(v=>!v.includes('synthetic-private-fixture'))).toBe(true);});
 it('enforces HTTPS and permits only localhost development',()=>{expect(()=>new Opi({key:'synthetic',baseUrl:'http://example.com'})).toThrow();expect(()=>new Opi({key:'synthetic',baseUrl:'http://localhost:8080'})).not.toThrow();expect(()=>new Opi({key:'synthetic',baseUrl:'https://u:p@example.com'})).toThrow();});
 it('keeps SDK_VERSION in step with package.json',()=>{expect(SDK_VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);});
});
