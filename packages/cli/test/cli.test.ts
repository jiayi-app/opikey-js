import {afterEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {cli,deviceName,parseSession,VERSION,type CliIO} from '../src/core';
afterEach(()=>vi.unstubAllGlobals());
const DEVICE='opd_'+'a'.repeat(40);
const P1='20000000-0000-4000-8000-000000000001';const P2='20000000-0000-4000-8000-000000000002';
const session=(extra:object={})=>JSON.stringify({v:1,device_token:DEVICE,device_id:'d1',device_name:'CLI on MacBook',projects:[{id:P1,name:'Shop'}],...extra});
function fixture(saved:string|null=null){let stored=saved;const out:string[]=[];const err:string[]=[];const io:CliIO={hostname:'MacBook.local',out:t=>out.push(t),err:t=>err.push(t),read:async()=>stored,save:vi.fn(async(v:string)=>{stored=v;}),clear:vi.fn(async()=>{stored=null;}),open:vi.fn(),run:vi.fn(async()=>7)};return {io,out,err,stored:()=>stored};}
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const body=(c:Call|undefined)=>JSON.parse(String(c?.init.body));
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);
const start={device_code:'dev_1',user_code:'ABCD-EFGH',verification_uri:'https://opikey.ai/cli/activate',interval:0,expires_in:60};

describe('opi login',()=>{
 it('approves this computer for projects, saves the session and never prints it, and creates no key',async()=>{const {io,out,err,stored}=fixture();let polls=0;
  const calls=server(url=>url.endsWith('/device/start')?Response.json(start):++polls===1?Response.json({error:{code:'authorization_pending'}},{status:400}):Response.json({device_token:DEVICE,device_id:'d1',device_name:'CLI on MacBook',projects:[{id:P1,name:'Shop'}]}));
  expect(await cli(['login'],io,{},fetch)).toBe(0);
  expect(body(calls[0])).toEqual({device_name:'CLI on MacBook',grant:'device'});expect(io.open).toHaveBeenCalledWith('https://opikey.ai/cli/activate?code=ABCD-EFGH');expect(out.join('\n')).toContain('shows the code ABCD-EFGH');
  const saved=parseSession(stored());expect(saved).toMatchObject({device_token:DEVICE,project:P1,projects:[{id:P1,name:'Shop'}]});
  expect([...out,...err].join('\n')).not.toContain(DEVICE);expect(out.join('\n')).toContain('Approved "CLI on MacBook" for Shop');expect(out.join('\n')).not.toMatch(/OPI Key "/);});
 it('with several projects, asks you to pick a default unless --project names one',async()=>{const reply={device_token:DEVICE,device_id:'d1',device_name:'CLI on MacBook',projects:[{id:P1,name:'Shop'},{id:P2,name:'Blog'}]};
  const a=fixture();server(url=>url.endsWith('/device/start')?Response.json(start):Response.json(reply));expect(await cli(['login'],a.io,{},fetch)).toBe(0);expect(a.out.join()).toContain('opi project <name>');expect(parseSession(a.stored())).not.toHaveProperty('project');
  const b=fixture();server(url=>url.endsWith('/device/start')?Response.json(start):Response.json(reply));expect(await cli(['login','--project','blog'],b.io,{},fetch)).toBe(0);expect(parseSession(b.stored())).toMatchObject({project:P2});});
 it('refuses a verification page on another site',async()=>{const {io}=fixture();server(()=>Response.json({...start,verification_uri:'https://evil.example/cli/activate'}));await expect(cli(['login'],io,{},fetch)).rejects.toThrow('Invalid verification page');});
 it('saves nothing when denied',async()=>{const {io,err,stored}=fixture();server(url=>url.endsWith('/device/start')?Response.json(start):Response.json({error:{code:'access_denied'}},{status:400}));expect(await cli(['login'],io,{},fetch)).toBe(1);expect(stored()).toBeNull();expect(err.join()).toContain('Nothing was approved');});
 it('rejects an old server that hands out keys, or a malformed session',async()=>{for(const reply of [{opi_key:'opk_live_x'},{device_token:'nope',projects:[]}]){const {io,stored}=fixture();server(url=>url.endsWith('/device/start')?Response.json(start):Response.json(reply));expect(await cli(['login'],io,{},fetch)).toBe(1);expect(stored()).toBeNull();}});
 it('names computers safely',()=>{expect(deviceName('MacBook.local')).toBe('CLI on MacBook');expect(deviceName('')).toBe('CLI on this computer');expect(deviceName('<script>')).toBe('CLI on script');});
});

describe('opi logout',()=>{
 it('removes the approval with the device session, then forgets it',async()=>{const {io,out,stored}=fixture(session());const calls=server(()=>Response.json({revoked:true}));expect(await cli(['logout'],io,{})).toBe(0);
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/key/revoke');expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[0],'authorization')).toBeNull();expect(stored()).toBeNull();expect(out.join()).toContain('approval was removed');});
 it('treats an already-removed approval as signed out',async()=>{const {io,stored}=fixture(session());server(()=>Response.json({error:{code:'device_invalid'}},{status:401}));expect(await cli(['logout'],io,{})).toBe(0);expect(stored()).toBeNull();});
 it('never revokes a key from OPI_KEY',async()=>{const {io,err}=fixture();const calls=server(()=>Response.json({}));expect(await cli(['logout'],io,{OPI_KEY:'opk_live_x'})).toBe(0);expect(calls).toHaveLength(0);expect(err.join()).toContain('OPI_KEY is still set');});
 it('still forgets the session when removing fails',async()=>{const {io,err,stored}=fixture(session());server(()=>Response.json({error:{code:'rate_limited'}},{status:429}));expect(await cli(['logout'],io,{})).toBe(1);expect(stored()).toBeNull();expect(err.join()).toContain('OPI Key tab');});
});

describe('which identity is used',()=>{
 it('uses this computer\'s approval first and reports the OPI key',async()=>{const {io,out}=fixture(session());
  const calls=server(()=>Response.json({id:P1,name:'Shop',prefix:'opk_live_aaaa',access:'selected',apis:['openai'],ai_writes:'preview',expires_at:null,project:{id:P1,name:'Shop'}}));
  expect(await cli(['whoami'],io,{OPI_KEY:'opk_live_env'})).toBe(0);expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[0],'opi-project')).toBe(P1);expect(header(calls[0],'authorization')).toBeNull();
  expect(out).toEqual(['Shop\topk_live_aaaa…','from\tthis computer (CLI on MacBook)','APIs\topenai','AI writes\tpreview','expires\tnever']);});
 it('falls back to OPI_KEY when this computer isn\'t approved',async()=>{const {io}=fixture();const calls=server(()=>Response.json({secrets:[]}));await cli(['apis'],io,{OPI_KEY:'opk_live_env'});expect(header(calls[0],'authorization')).toBe('Bearer opk_live_env');});
 it('ignores a key saved by an older CLI and says how to fix it',async()=>{const {io,err}=fixture('opk_live_'+'b'.repeat(64));const calls=server(()=>Response.json({}));expect(await cli(['usage'],io,{})).toBe(64);expect(calls).toHaveLength(0);expect(err.join('\n')).toContain('older version of the CLI');});
 it('--key (or --project) and OPI_PROJECT pick among approved OPI keys; unknown ones are refused',async()=>{const {io,err}=fixture(session({projects:[{id:P1,name:'Shop'},{id:P2,name:'Blog'}]}));const calls=server(()=>Response.json({secrets:[]}));
  expect(await cli(['apis','--key','Blog'],io,{})).toBe(0);expect(header(calls[0],'opi-project')).toBe(P2);
  expect(await cli(['apis'],io,{OPI_PROJECT:P1})).toBe(0);expect(header(calls[1],'opi-project')).toBe(P1);
  expect(await cli(['apis'],io,{})).toBe(64);expect(err.join()).toContain('Choose an OPI key');expect(await cli(['apis','--project','Nope'],io,{})).toBe(64);});
 it('opi project lists projects and saves the default',async()=>{const {io,out,stored}=fixture(session({projects:[{id:P1,name:'Shop'},{id:P2,name:'Blog'}],project:P1}));
  expect(await cli(['project'],io,{})).toBe(0);expect(out).toEqual([`* Shop\t${P1}`,`  Blog\t${P2}`]);expect(await cli(['project','blog'],io,{})).toBe(0);expect(parseSession(stored())).toMatchObject({project:P2});});
});

describe('removed commands',()=>{
 it('removed commands (run, init, ringback, dev) explain themselves and call nothing',async()=>{const {io,err}=fixture(session());const calls=server(()=>Response.json({}));for(const c of ['run','init','ringback','dev'])expect(await cli([c],io,{})).toBe(64);expect(calls).toHaveLength(0);expect(err.join()).toContain('OPI_KEY');expect(err.join()).toContain('Leak protection was removed');});
 it('opi credits points to opi usage',async()=>{const {io,err}=fixture();expect(await cli(['credits'],io,{})).toBe(64);expect(err.join()).toContain('opi usage');});
});

describe('version',()=>{it('prints the package version for opi --version',async()=>{const {io,out}=fixture();expect(await cli(['--version'],io,{})).toBe(0);expect(out).toEqual([JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version]);expect(VERSION).toBe(out[0]);});});
