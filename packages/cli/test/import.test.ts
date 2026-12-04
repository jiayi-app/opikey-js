import {afterEach,describe,expect,it,vi} from 'vitest';
import {cli,type CliIO} from '../src/core';
import {parseEnv,pickSecrets,detectService,mask,removeFromEnv} from '../src/envfile';
import {SKILL_MD} from '../src/skill';
afterEach(()=>vi.unstubAllGlobals());
const KEY={OPI_KEY:'synthetic-key'};
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const body=(c:Call|undefined)=>JSON.parse(String(c?.init.body));
function fixture(disk:Record<string,string>,answer?:string|null){const out:string[]=[];const err:string[]=[];const written:Record<string,string>={};
 const io:CliIO={out:t=>out.push(t),err:t=>err.push(t),read:async()=>null,save:async()=>undefined,clear:async()=>undefined,open:()=>undefined,run:vi.fn(async()=>0),
  ...(answer!==undefined?{prompt:vi.fn(async()=>answer)}:{}),
  files:{cwd:'/app',home:'/home/me',join:(...p)=>p.join('/'),read:async p=>disk[p]??null,write:async(p,t)=>{written[p]=t;}}};
 return {io,out,err,written};}
const ENV=`# my app
NODE_ENV=development
PORT=3000
export OPENAI_API_KEY="sk-proj-abcdefghijklmnop"
STRIPE_SECRET_KEY=sk_test_1234567890abcdef # test mode
NEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co
OPIKEY_KEY=opk_synthetic_key
OPI_KEY=opk_synthetic_key
RESEND_API_KEY='re_123456789abc'
DEBUG=true
DATABASE_URL=postgres://user:pass@db.example.com:5432/app
`;

describe('.env parsing',()=>{
 it('finds API keys and skips config, public and OPIKey values',()=>{const {secrets,skipped}=pickSecrets(parseEnv(ENV));
  expect(secrets.map(s=>[s.name,s.service])).toEqual([['OPENAI_API_KEY','openai'],['STRIPE_SECRET_KEY','stripe'],['RESEND_API_KEY','resend'],['DATABASE_URL',undefined]]);
  expect(secrets[1]?.value).toBe('sk_test_1234567890abcdef');expect(secrets[2]?.value).toBe('re_123456789abc');
  expect(skipped.map(s=>s.name)).toEqual(expect.arrayContaining(['NODE_ENV','PORT','NEXT_PUBLIC_SUPABASE_URL','OPIKEY_KEY','OPI_KEY','DEBUG']));});
 it('detects services from value prefixes',()=>{expect(detectService('X','sk-ant-abc')).toBe('anthropic');expect(detectService('X','ghp_abc')).toBe('github');expect(detectService('X','gsk_abc')).toBe('groq');});
 it('masks values and removes imported lines',()=>{expect(mask('sk-proj-abcdef')).toBe('sk-p••••');const entries=parseEnv(ENV);const out=removeFromEnv(ENV,entries,new Set(['OPENAI_API_KEY']));
  expect(out).not.toContain('sk-proj-');expect(out).toContain('PORT=3000');expect(out).toContain('OPIKey gateway');expect(out).not.toContain('opi run');
  expect(removeFromEnv(ENV,entries,new Set(['NOT_THERE']))).toBe(ENV);});
});

describe('opi import',()=>{
 const ok=()=>Response.json({imported:[{name:'OPENAI_API_KEY',service:'openai',gateway_ready:true},{name:'STRIPE_SECRET_KEY',service:'stripe',gateway_ready:true},{name:'DATABASE_URL',service:null,gateway_ready:false}],skipped:[{name:'RESEND_API_KEY',reason:'exists'}]});
 it('shows masked names, asks for "yes", imports and never prints a value',async()=>{const {io,out,err}=fixture({'/app/.env':ENV},'yes');const calls=server(ok);
  expect(await cli(['import'],io,KEY)).toBe(0);
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/vault/import');expect(body(calls[0]).on_conflict).toBe('skip');expect(body(calls[0]).secrets).toHaveLength(4);
  const printed=[...out,...err].join('\n');expect(printed).not.toContain('sk-proj-abcdefghijklmnop');expect(printed).not.toContain('pass@');expect(printed).toContain('OPENAI_API_KEY');
  expect(out).toContain('imported\tOPENAI_API_KEY\topenai');expect(out.join('\n')).toContain('already in your Vault');});
 it('imports nothing when the answer is not "yes", or with no terminal and no --yes',async()=>{const calls=server(ok);
  expect(await cli(['import'],fixture({'/app/.env':ENV},'no').io,KEY)).toBe(2);expect(await cli(['import'],fixture({'/app/.env':ENV}).io,KEY)).toBe(2);expect(calls).toHaveLength(0);});
 it('--yes --remove imports a named file and removes only imported lines',async()=>{const {io,written}=fixture({'/app/config/.env.local':ENV});const calls=server(ok);
  expect(await cli(['import','config/.env.local','--yes','--remove'],io,KEY)).toBe(0);expect(body(calls[0]).on_conflict).toBe('skip');
  const after=written['/app/config/.env.local']??'';expect(after).not.toContain('OPENAI_API_KEY=');expect(after).not.toContain('RESEND_API_KEY=');expect(after).toContain('PORT=3000');expect(after).toContain('NEXT_PUBLIC_SUPABASE_URL=');});
 it('--replace needs an approved computer: an app key can only add',async()=>{const {io,err,written}=fixture({'/app/config/.env.local':ENV});const calls=server(ok);
  expect(await cli(['import','config/.env.local','--yes','--replace','--remove'],io,KEY)).not.toBe(0);expect(calls).toHaveLength(0);expect(written).toEqual({});expect(err.join()).toContain('vault_replace_not_allowed');});
 it('explains a missing file and a key without Vault write access',async()=>{const missing=fixture({});expect(await cli(['import'],missing.io,KEY)).toBe(64);expect(missing.err.join()).toContain('No .env files found');expect(await cli(['import','prod.env'],missing.io,KEY)).toBe(64);expect(missing.err.join()).toContain('No file at prod.env');
  const {io,err}=fixture({'/app/.env':ENV});server(()=>Response.json({error:{code:'vault_write_not_allowed'}},{status:403}));expect(await cli(['import','--yes'],io,KEY)).toBe(1);expect(err.join()).toContain('vault_write_not_allowed');});
 it('sends large files in batches of 200',async()=>{const big=Array.from({length:250},(_,i)=>`SERVICE_${i}_API_KEY=sk-proj-${'x'.repeat(10)}${i}`).join('\n');const {io}=fixture({'/app/.env':big});
  const calls=server((_,init)=>Response.json({imported:JSON.parse(String(init.body)).secrets.map((s:{name:string})=>({name:s.name,service:'openai',gateway_ready:true})),skipped:[]}));
  expect(await cli(['import','--yes'],io,KEY)).toBe(0);expect(calls.map(c=>body(c).secrets.length)).toEqual([200,50]);});
});

describe('opi import 0.7: discovery, dry run, JSON, conflicts',()=>{
 const LOCAL=`OPENAI_API_KEY=sk-proj-abcdefghijklmnop\nSTRIPE_SECRET_KEY=sk_live_9999999999abcdef\nVITE_RESEND_KEY=re_123456789abc\n`;
 const VARS=`STRIPE_SECRET_KEY=sk_test_1234567890abcdef\nGROQ_API_KEY=gsk_abcdefghijkl\n`;
 const disk={'/app/.env':ENV,'/app/.env.local':LOCAL,'/app/supabase/functions/.env':VARS};
 it('--dry-run --json lists names, files, conflicts and warnings, needs no key and sends nothing',async()=>{const {io,out}=fixture(disk);const calls=server(()=>Response.json({}));
  expect(await cli(['import','--dry-run','--json'],io,{})).toBe(0);expect(calls).toHaveLength(0);
  const r=JSON.parse(out[0]!);expect(r.dry_run).toBe(true);expect(r.files).toEqual(['.env','.env.local','supabase/functions/.env']);
  expect(r.keys.find((k:{name:string})=>k.name==='OPENAI_API_KEY').files).toEqual(['.env','.env.local']);
  expect(r.conflicts).toEqual([{name:'STRIPE_SECRET_KEY',files:['.env','.env.local','supabase/functions/.env']}]);
  expect(r.warnings.map((w:{name:string})=>w.name)).toEqual(['VITE_RESEND_KEY']);
  for(const secret of ['sk-proj-','sk_live_','sk_test_','re_123','gsk_','pass@'])expect(out[0]).not.toContain(secret);});
 it('imports each key once, never a conflicting one, reports JSON and exits 1 to flag the conflict',async()=>{const {io,out}=fixture(disk);
  const calls=server((_,init)=>Response.json({imported:JSON.parse(String(init.body)).secrets.map((s:{name:string;service?:string})=>({name:s.name,service:s.service??null,gateway_ready:true})),skipped:[]}));
  expect(await cli(['import','--yes','--json'],io,KEY)).toBe(1);const sent=body(calls[0]).secrets.map((s:{name:string})=>s.name);
  expect(sent).toEqual(['OPENAI_API_KEY','RESEND_API_KEY','DATABASE_URL','GROQ_API_KEY']);expect(sent).not.toContain('STRIPE_SECRET_KEY');
  const r=JSON.parse(out[0]!);expect(r.imported.map((x:{name:string})=>x.name)).toEqual(sent);expect(r.conflicts[0].name).toBe('STRIPE_SECRET_KEY');expect(out[0]).not.toContain('sk-proj-');});
 it('a chosen file resolves the conflict',async()=>{const {io}=fixture(disk);const calls=server(()=>Response.json({imported:[],skipped:[]}));expect(await cli(['import','.env.local','--yes'],io,KEY)).toBe(0);expect(body(calls[0]).secrets.map((s:{name:string})=>s.name)).toEqual(['OPENAI_API_KEY','STRIPE_SECRET_KEY']);});
 it('--remove after an earlier import deletes lines already in the Vault from every file, and leaves conflicts alone',async()=>{const {io,written}=fixture(disk);
  server((_,init)=>Response.json({imported:[],skipped:JSON.parse(String(init.body)).secrets.map((s:{name:string})=>({name:s.name,reason:'exists'}))}));
  expect(await cli(['import','--yes','--remove'],io,KEY)).toBe(1);
  expect(written['/app/.env']).not.toContain('OPENAI_API_KEY=');expect(written['/app/.env.local']).not.toContain('OPENAI_API_KEY=');expect(written['/app/supabase/functions/.env']).not.toContain('GROQ_API_KEY=');
  for(const f of ['/app/.env','/app/.env.local','/app/supabase/functions/.env'])expect(written[f]).toContain('STRIPE_SECRET_KEY=');});
});

describe('opi skill',()=>{
 it('installs the skill for each agent in its personal skills folder',async()=>{server(()=>Response.json({}));
  for(const [agent,path] of [['claude-code','/home/me/.claude/skills/opikey/SKILL.md'],['codex','/home/me/.agents/skills/opikey/SKILL.md'],['openclaw','/home/me/.openclaw/skills/opikey/SKILL.md'],['hermes','/home/me/.hermes/skills/opikey/SKILL.md']] as const){
   const {io,written,out}=fixture({});expect(await cli(['skill','install','--agent',agent],io,KEY)).toBe(0);expect(written[path]).toBe(SKILL_MD);expect(out[0]).toContain(path);}});
 it('prints the skill and rejects an unknown agent',async()=>{const {io,out}=fixture({});expect(await cli(['skill','show'],io,{})).toBe(0);expect(out[0]).toContain('name: opikey');
  const bad=fixture({});expect(await cli(['skill','install','--agent','cursor'],bad.io,{})).toBe(64);expect(Object.keys(bad.written)).toHaveLength(0);});
 it('the skill never contains a key',()=>{expect(SKILL_MD).not.toMatch(/opk_[A-Za-z0-9]{8}/);expect(SKILL_MD).toMatch(/^---\nname: opikey\ndescription: /);});
});

describe('one-line import (this computer not approved yet)',()=>{
 const DEVICE='opd_'+'b'.repeat(40);const P='20000000-0000-4000-8000-000000000002';
 const start={device_code:'dev_1',user_code:'ABCD-EFGH',verification_uri:'https://opikey.ai/cli/activate',interval:0,expires_in:60};
 it('approves this computer with the key names on the approval page, then imports without asking again',async()=>{
  const {io,out,err}=fixture({'/app/.env':ENV},'no');
  const calls=server(url=>url.endsWith('/device/start')?Response.json(start):url.endsWith('/device/token')?Response.json({device_token:DEVICE,device_id:'d1',device_name:'CLI on this computer',projects:[{id:P,name:'Shop'}]}):Response.json({imported:[{name:'OPENAI_API_KEY',service:'openai',gateway_ready:true}],skipped:[]}));
  const code=await cli(['import'],io,{},fetch);
  const startBody=body(calls[0]);expect(startBody.grant).toBe('device');expect(startBody.import_names).toEqual(['OPENAI_API_KEY','STRIPE_SECRET_KEY','RESEND_API_KEY','DATABASE_URL']);
  expect(JSON.stringify(startBody)).not.toContain('sk-proj-');
  expect(io.prompt).not.toHaveBeenCalled();
  const importCall=calls.find(c=>!c.url.includes('/device/'));const h=new Headers(importCall?.init.headers);expect(h.get('opi-device')).toBe(DEVICE);expect(h.get('opi-project')).toBe(P);expect(h.get('authorization')).toBeNull();
  expect(out.join('\n')).toContain('imported\tOPENAI_API_KEY');expect([...out,...err].join('\n')).not.toContain(DEVICE);expect(code).toBe(0);});
 it('imports nothing when the approval is denied',async()=>{
  const {io,err}=fixture({'/app/.env':ENV});
  const calls=server(url=>url.endsWith('/device/start')?Response.json(start):Response.json({error:{code:'access_denied'}},{status:400}));
  expect(await cli(['import'],io,{},fetch)).toBe(1);expect(calls.some(c=>!c.url.includes('/device/'))).toBe(false);expect(err.join()).toContain('Nothing was approved');});
 it('does not sign in when there is nothing to import',async()=>{
  const {io}=fixture({'/app/.env':'PORT=3000\n'});const calls=server(()=>Response.json({}));
  expect(await cli(['import'],io,{},fetch)).toBe(0);expect(calls).toHaveLength(0);});
 it('still asks before importing with a key from OPI_KEY',async()=>{
  const {io}=fixture({'/app/.env':ENV},'no');const calls=server(()=>Response.json({}));
  expect(await cli(['import'],io,KEY,fetch)).toBe(2);expect(io.prompt).toHaveBeenCalled();expect(calls).toHaveLength(0);});
});
