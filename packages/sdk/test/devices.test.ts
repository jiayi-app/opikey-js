import {afterEach,describe,expect,it,vi} from 'vitest';
import {OpiKey,OpiDeviceError,OpiAuthError} from '../src/index';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

const PROJECT='20000000-0000-4000-8000-000000000002';
const DEVICE='opd_'+'d'.repeat(40);
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit={})=>{calls.push({url,init});return handler(url,init);});return calls;}
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);

describe('approved computers',()=>{
 it('send the device session and OPI key id, and no key',async()=>{const calls=server(()=>Response.json({}));
  await new OpiKey({device:DEVICE,project:PROJECT}).call({api:'openai',path:'/v1/models'});
  expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[0],'opi-project')).toBe(PROJECT);expect(header(calls[0],'authorization')).toBeNull();});
 it('read OPI_DEVICE and OPI_PROJECT and validate them',()=>{vi.stubEnv('OPI_KEY','');vi.stubEnv('OPI_DEVICE',DEVICE);vi.stubEnv('OPI_PROJECT',PROJECT);expect(new OpiKey().mode).toBe('device');
  expect(()=>new OpiKey({device:'opd_short'})).toThrow(OpiAuthError);expect(()=>new OpiKey({device:DEVICE,project:'not-an-id'})).toThrow();});
 it('map device errors to OpiDeviceError with a fix',async()=>{server(()=>Response.json({error:{code:'device_not_approved'}},{status:403}));const e=await new OpiKey({device:DEVICE}).call({api:'a',path:'/x'}).catch(x=>x);expect(e).toBeInstanceOf(OpiDeviceError);expect(e.fix).toContain('opi login');});
});

describe('an OPI key on its own',()=>{
 it('sends only the key: no codes, no extra headers, no database',async()=>{vi.stubEnv('OPI_DEVICE','');const calls=server(()=>Response.json({ok:true}));
  const opi=new OpiKey({key:'opi_test'});expect(opi.mode).toBe('key');await opi.call('stripe','GET','/v1/balance');
  expect(header(calls[0],'authorization')).toBe('Bearer opi_test');expect(header(calls[0],'opi-code')).toBeNull();});
 it('retries a safe call after a network failure, never a write',async()=>{let n=0;vi.stubGlobal('fetch',async()=>{if(++n===1)throw new TypeError('network');return Response.json({ok:true});});
  await new OpiKey({key:'k'}).call('stripe','GET','/v1/balance');expect(n).toBe(2);
  n=0;await expect(new OpiKey({key:'k'}).call('stripe','POST','/v1/charges',{amount:1})).rejects.toThrow('network');expect(n).toBe(1);});
});
