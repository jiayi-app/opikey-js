import {afterEach,describe,expect,it,vi} from 'vitest';
import {cli,type CliIO} from '../src/core';
import {planInit,detectStack,edgeProjectRef,findProviderKeyReads,EDGE_DOORBELL,EDGE_HELPER,type Project} from '../src/init';
afterEach(()=>vi.unstubAllGlobals());
const DEVICE='opd_'+'r'.repeat(40);const P='20000000-0000-4000-8000-000000000001';const D='30000000-0000-4000-8000-000000000003';
const SESSION=JSON.stringify({v:1,device_token:DEVICE,device_id:D,device_name:'CLI on MacBook',projects:[{id:P,name:'Shop'}],project:P});
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);
function fixture(disk:Record<string,string>={},saved:string|null=SESSION,lines:string[]=[]){const out:string[]=[];const err:string[]=[];const written:Record<string,string>={};let stored=saved;
 const io:CliIO={out:t=>out.push(t),err:t=>err.push(t),read:async()=>stored,save:async v=>{stored=v;},clear:async()=>{stored=null;},open:()=>undefined,run:vi.fn(async()=>0),
  lines:async function*(){for(const l of lines)yield l;},
  files:{cwd:'/app',home:'/home/me',join:(...p)=>p.join('/'),read:async p=>written[p]??disk[p]??null,write:async(p,t)=>{written[p]=t;},list:async()=>Object.keys(disk).map(p=>p.replace(/^\/app\//,''))}};
 return {io,out,err,written,stored:()=>stored};}
const project=(files:Record<string,string>):Project=>({packageJson:files['package.json']?JSON.parse(files['package.json']):null,has:p=>p in files||Object.keys(files).some(f=>f.startsWith(p+'/')),read:p=>files[p]??null});

describe('opi init planning',()=>{
 it('detects the stack: Next.js first, then edge functions, Express, Cloudflare',()=>{
  expect(detectStack(project({'package.json':'{"dependencies":{"next":"15"}}','supabase/config.toml':''}))).toBe('next');
  expect(detectStack(project({'package.json':'{"dependencies":{"react":"19","vite":"6"}}','supabase/config.toml':''}))).toBe('edge-functions');
  expect(detectStack(project({'package.json':'{"dependencies":{"express":"5"}}'}))).toBe('express');expect(detectStack(project({'wrangler.toml':''}))).toBe('cloudflare');expect(detectStack(project({}))).toBe('unknown');});
 it('edge functions (Lovable-style): doorbell, shared client, migration, verify_jwt = false, the exact doorbell URL, and no Supabase library',()=>{
  const plan=planInit(project({'supabase/config.toml':'project_id = "abcdefghijklmnopqrst"\n'}),{timestamp:'20261204000000'});
  expect(plan.files.map(f=>f.path)).toEqual(['supabase/functions/opikey-doorbell/index.ts','supabase/functions/_shared/opikey.ts','supabase/migrations/20261204000000_opikey_codes.sql','supabase/config.toml']);
  expect(plan.files[0]?.text).toBe(EDGE_DOORBELL);expect(EDGE_DOORBELL).toContain('Deno.serve(createDoorbell({ store: postgresStore({ sql }) }));');expect(EDGE_DOORBELL).toContain('OPIKEY_DATABASE_URL');expect(EDGE_DOORBELL).toContain('npm:@opikey/sdk@0.6');
  for(const f of plan.files)expect(f.text).not.toMatch(/supabase-js|SERVICE_ROLE|supabaseStore/);expect(EDGE_HELPER).not.toMatch(/supabase-js/);expect(plan.store).toBe('postgres');expect(plan.env.map(e=>e.name)).toContain('OPIKEY_DATABASE_URL');
  expect(plan.files[3]).toMatchObject({append:true});expect(plan.files[3]?.text).toContain('verify_jwt = false');
  expect(plan.doorbellUrl).toBe('https://abcdefghijklmnopqrst.supabase.co/functions/v1/opikey-doorbell');expect(plan.install).toEqual([]);
  expect(edgeProjectRef('project_id = "my-local-name"')).toBeNull();});
 it('Next.js: route handler + client helper with a correct relative import, and installs the SDK and the database driver',()=>{
  const plan=planInit(project({'package.json':'{"dependencies":{"next":"15"}}','tsconfig.json':'{}','src/app/layout.tsx':''}),{timestamp:'t'});
  const route=plan.files.find(f=>f.path==='src/app/api/opikey-doorbell/route.ts');expect(route?.text).toContain('import { store } from "../../../lib/opikey";');expect(route?.text).toContain('export const POST = createDoorbell({ store });');
  expect(plan.files.find(f=>f.path==='src/lib/opikey.ts')?.text).toContain('postgresStore({ sql })');expect(plan.files.find(f=>f.path==='src/lib/opikey.ts')?.text).toContain('postgres(databaseUrl()');expect(plan.install).toEqual(['@opikey/sdk@^0.6.0','postgres']);});
 it('Next.js in plain JavaScript gets the same Postgres code list',()=>{const plan=planInit(project({'package.json':'{"dependencies":{"next":"15"}}'}),{timestamp:'t'});
  expect(plan.store).toBe('postgres');expect(plan.install).toEqual(['@opikey/sdk@^0.6.0','postgres']);expect(plan.files.find(f=>f.path==='lib/opikey.js')?.text).toContain('postgresStore');expect(plan.files.find(f=>f.path==='lib/opikey.js')?.text).not.toContain('!,');});
 it('lists the app\'s old provider keys in adopt so the app moves them into the Vault',()=>{const plan=planInit(project({'package.json':'{"dependencies":{"next":"15"}}'}),{timestamp:'t',adopt:['RESEND_API_KEY','STRIPE_SECRET_KEY']});
  expect(plan.files.find(f=>f.path==='lib/opikey.js')?.text).toContain('new OpiKey({ store, adopt: ["RESEND_API_KEY", "STRIPE_SECRET_KEY"] })');});
 it('Express: helper exports a raw-body doorbell and the mount line is in the steps',()=>{const plan=planInit(project({'package.json':'{"dependencies":{"express":"5","pg":"8"}}'}),{timestamp:'t'});
  expect(plan.files[0]?.text).toContain('doorbellExpress(createDoorbell({ store }))');expect(plan.steps[0]).toContain('express.raw');});
 it('finds code that reads provider keys from env, but not OPIKey or database settings',()=>{
  const reads=findProviderKeyReads([{path:'src/pay.ts',text:'const s = new Stripe(process.env.STRIPE_SECRET_KEY!);\nconst db = process.env.DATABASE_URL;'},{path:'supabase/functions/x/index.ts',text:'const k = Deno.env.get("OPENAI_API_KEY");\nconst u = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");'},{path:'README.md',text:'process.env.OTHER_KEY'}]);
  expect(reads).toEqual([{file:'src/pay.ts',line:1,name:'STRIPE_SECRET_KEY'},{file:'supabase/functions/x/index.ts',line:1,name:'OPENAI_API_KEY'}]);});
});

describe('opi init',()=>{
 const lovable={'/app/package.json':'{"dependencies":{"react":"19"}}','/app/supabase/config.toml':'project_id = "abcdefghijklmnopqrst"\n','/app/supabase/functions/pay/index.ts':'const key = Deno.env.get("STRIPE_SECRET_KEY");'};
 it('writes the doorbell, client and migration, updates config.toml, and lists calls to switch',async()=>{const {io,err,written}=fixture(lovable);server(()=>Response.json({}));
  expect(await cli(['init'],io,{})).toBe(0);
  expect(written['/app/supabase/functions/opikey-doorbell/index.ts']).toBe(EDGE_DOORBELL);expect(written['/app/supabase/config.toml']).toContain('project_id = "abcdefghijklmnopqrst"');expect(written['/app/supabase/config.toml']).toContain('[functions.opikey-doorbell]');
  expect(Object.keys(written).some(p=>/supabase\/migrations\/\d{14}_opikey_codes\.sql$/.test(p))).toBe(true);
  const text=err.join('\n');expect(text).toContain('supabase/functions/pay/index.ts:1\tSTRIPE_SECRET_KEY');expect(text).toContain('OPIKEY_DOORBELL_URL\thttps://abcdefghijklmnopqrst.supabase.co/functions/v1/opikey-doorbell');expect(text).toContain('approve it in OPIKey');expect(io.run).not.toHaveBeenCalled();});
 it('never overwrites a file and never touches config.toml twice',async()=>{const disk={...lovable,'/app/supabase/functions/opikey-doorbell/index.ts':'// mine','/app/supabase/config.toml':'[functions.opikey-doorbell]\nverify_jwt = false\n'};const {io,err,written}=fixture(disk);
  expect(await cli(['init'],io,{})).toBe(0);expect(written['/app/supabase/functions/opikey-doorbell/index.ts']).toBeUndefined();expect(written['/app/supabase/config.toml']).toBeUndefined();expect(err.join()).toContain('already there, left alone');});
 it('--dry-run --json writes nothing and reports the plan',async()=>{const {io,out,written}=fixture({'/app/package.json':'{"dependencies":{"next":"15","pg":"8"}}','/app/bun.lock':''});
  expect(await cli(['init','--dry-run','--json'],io,{})).toBe(0);expect(written).toEqual({});expect(io.run).not.toHaveBeenCalled();
  const r=JSON.parse(out[0]!);expect(r).toMatchObject({stack:'next',store:'postgres',dry_run:true,install:['@opikey/sdk@^0.6.0','postgres']});expect(r.files.every((f:{status:string})=>f.status==='would_write')).toBe(true);});
 it('installs the SDK with the project\'s package manager',async()=>{const {io}=fixture({'/app/package.json':'{"dependencies":{"next":"15","pg":"8"}}','/app/pnpm-lock.yaml':''});expect(await cli(['init'],io,{})).toBe(0);expect(io.run).toHaveBeenCalledWith('pnpm',['add','@opikey/sdk@^0.6.0','postgres'],{});});
 it('--yes also imports the API keys from .env files',async()=>{const {io}=fixture({...lovable,'/app/.env':'STRIPE_SECRET_KEY=sk_test_1234567890abcdef\n'});const calls=server(()=>Response.json({imported:[{name:'STRIPE_SECRET_KEY',service:'stripe',gateway_ready:true}],skipped:[]}));
  expect(await cli(['init','--yes'],io,{})).toBe(0);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/vault/import');expect(header(calls[0],'opi-device')).toBe(DEVICE);});
});

describe('opi ringback',()=>{
 it('status shows the state, doorbells and what to do next',async()=>{const {io,out,err}=fixture();const calls=server(()=>Response.json({status:'waiting',doorbells:[{id:'b1',url:'https://shop.example.com/api/opikey-doorbell',status:'pending',last_ring_at:null,ring_ms_avg:null}],devices:2}));
  expect(await cli(['ringback'],io,{})).toBe(1);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/ringback');expect(out[0]).toBe('Leak protection\twaiting for your approval\t(Shop)');expect(out[1]).toContain('pending\thttps://shop.example.com/api/opikey-doorbell');expect(out[2]).toBe('Approved computers\t2');expect(err.join()).toContain('Approve the doorbell');});
 it('test prints the four ticks, and a fix for a failed step',async()=>{const ok=fixture();server(()=>Response.json({ok:true,steps:[{step:'reached',ok:true},{step:'signature',ok:true},{step:'saved',ok:true},{step:'confirmed',ok:true}]}));
  expect(await cli(['ringback','test'],ok.io,{})).toBe(0);expect(ok.out).toEqual(['✓ Reached your app','✓ Signature accepted','✓ Code saved','✓ Code confirmed and crossed off']);
  const bad=fixture();server(()=>Response.json({ok:false,steps:[{step:'reached',ok:false,error:'doorbell_unreachable'}]}));expect(await cli(['ringback','test'],bad.io,{})).toBe(1);expect(bad.out[0]).toBe('✗ Reached your app (doorbell_unreachable)');expect(bad.err.join()).toContain('Fix: OPIKey couldn\'t reach');});
 it('register sends a public https address and refuses localhost before calling',async()=>{const {io,out,err}=fixture();const calls=server(()=>Response.json({doorbell:{id:'b1',url:'https://shop.example.com/d',status:'pending'}},{status:202}));
  expect(await cli(['ringback','register','https://shop.example.com/d'],io,{})).toBe(0);expect(JSON.parse(String(calls[0]?.init.body))).toEqual({url:'https://shop.example.com/d'});expect(out[0]).toBe('pending\thttps://shop.example.com/d');expect(err.join()).toContain('approve it');
  const local=fixture();expect(await cli(['ringback','register','http://localhost:3000/d'],local.io,{})).toBe(1);expect(local.err.join()).toContain('invalid_doorbell_url');expect(calls).toHaveLength(1);});
});

describe('opi devices',()=>{
 it('lists approved computers and marks this one',async()=>{const {io,out}=fixture();server(()=>Response.json({devices:[{id:D,name:'CLI on MacBook',country:'SG',last_used_at:'2026-12-04',projects:[{id:P,name:'Shop'}]}]}));expect(await cli(['devices'],io,{})).toBe(0);expect(out[0]).toBe(`* CLI on MacBook\t${D}\tSG\tlast used 2026-12-04\tShop`);});
 it('removing this computer also signs it out',async()=>{const {io,stored}=fixture();const calls=server(()=>new Response(null,{status:204}));expect(await cli(['devices','remove',D],io,{})).toBe(0);expect(calls[0]?.init.method).toBe('DELETE');expect(calls[0]?.url).toBe(`https://opikey.ai/api/public/v1/devices/${D}`);expect(stored()).toBeNull();});
});

describe('opi dev',()=>{
 it('runs the app with this computer\'s approval in its environment, never printed',async()=>{const {io,out,err}=fixture();expect(await cli(['dev','--','npm','run','dev'],io,{})).toBe(0);
  expect(io.run).toHaveBeenCalledWith('npm',['run','dev'],{OPI_DEVICE:DEVICE,OPI_PROJECT:P});expect([...out,...err].join()).not.toContain(DEVICE);expect(err.join()).toContain('approved computer for Shop');});
 it('needs opi login first',async()=>{const {io,err}=fixture({},null);expect(await cli(['dev','--','npm','run','dev'],io,{})).toBe(64);expect(err.join()).toContain('opi login');expect(io.run).not.toHaveBeenCalled();});
});

describe('opi mcp',()=>{
 it('--config prints the client config',async()=>{const {io,out}=fixture();expect(await cli(['mcp','--config'],io,{})).toBe(0);expect(JSON.parse(out[0]!)).toEqual({mcpServers:{opikey:{command:'npx',args:['-y','@opikey/cli@latest','mcp']}}});});
 it('bridges stdin JSON-RPC to OPIKey with this computer\'s approval and keeps the MCP session',async()=>{const {io,out}=fixture({},SESSION,['{"jsonrpc":"2.0","id":1,"method":"initialize"}','not json','{"jsonrpc":"2.0","id":2,"method":"tools/list"}']);
  let n=0;const calls=server(()=>++n===1?Response.json({jsonrpc:'2.0',id:1,result:{}},{headers:{'mcp-session-id':'s1'}}):new Response('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n\n',{headers:{'content-type':'text/event-stream'}}));
  expect(await cli(['mcp'],io,{})).toBe(0);expect(out).toEqual(['{"jsonrpc":"2.0","id":1,"result":{}}','{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}','{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}']);
  expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[1],'mcp-session-id')).toBe('s1');expect(calls[0]?.url).toBe('https://opikey.ai/api/public/mcp');});
});

describe('opi prompt',()=>{it('prints the setup prompt from opikey.ai',async()=>{const {io,out}=fixture();const calls=server(()=>new Response('# Set up OPIKey\n1. …'));expect(await cli(['prompt'],io,{})).toBe(0);expect(calls[0]?.url).toBe('https://opikey.ai/get-started.md');expect(out[0]).toContain('Set up OPIKey');});});
