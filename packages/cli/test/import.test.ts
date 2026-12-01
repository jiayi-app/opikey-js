import {afterEach,describe,expect,it,vi} from 'vitest';
import {cli,type CliIO} from '../src/core';
import {parseEnv,pickSecrets,detectService,mask,removeFromEnv,mergeFound,ENV_FILES} from '../src/envfile';
import {SKILL_MD} from '../src/skill';
afterEach(()=>vi.unstubAllGlobals());
const KEY={OPIKEY_KEY:'synthetic-key'};
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const body=(c:Call|undefined)=>JSON.parse(String(c?.init.body));
function fixture(disk:Record<string,string>,answer?:string|null){const out:string[]=[];const err:string[]=[];const written:Record<string,string>={};
 const io:CliIO={out:t=>out.push(t),err:t=>err.push(t),read:async()=>null,save:async()=>undefined,clear:async()=>undefined,open:()=>undefined,
  ...(answer!==undefined?{prompt:vi.fn(async()=>answer)}:{}),
  files:{cwd:'/app',home:'/home/me',join:(...p)=>p.join('/'),read:async p=>disk[p]??null,write:async(p,t)=>{written[p]=t;}}};
 return {io,out,err,written};}
const ENV=`# my app
NODE_ENV=development
PORT=3000
export OPENAI_API_KEY="sk-proj-abcdefghijklmnop"
STRIPE_SECRET_KEY=sk_test_1234567890abcdef # test mode
NEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co
OPIKEY_KEY=opi_synthetic_key
RESEND_API_KEY='re_123456789abc'
DEBUG=true
DATABASE_URL=postgres://user:pass@db.example.com:5432/app
`;

describe('.env parsing',()=>{
 it('finds API keys and skips config, public and OPIKey values',()=>{const {secrets,skipped}=pickSecrets(parseEnv(ENV));
  expect(secrets.map(s=>[s.name,s.service])).toEqual([['OPENAI_API_KEY','openai'],['STRIPE_SECRET_KEY','stripe'],['RESEND_API_KEY','resend'],['DATABASE_URL',undefined]]);
  expect(secrets[1]?.value).toBe('sk_test_1234567890abcdef');expect(secrets[2]?.value).toBe('re_123456789abc');
  expect(skipped.map(s=>s.name)).toEqual(expect.arrayContaining(['NODE_ENV','PORT','NEXT_PUBLIC_SUPABASE_URL','OPIKEY_KEY','DEBUG']));});
 it('detects services from value prefixes',()=>{expect(detectService('X','sk-ant-abc')).toBe('anthropic');expect(detectService('X','ghp_abc')).toBe('github');expect(detectService('X','gsk_abc')).toBe('groq');});
 it('masks values and removes imported lines',()=>{expect(mask('sk-proj-abcdef')).toBe('sk-p••••');const entries=parseEnv(ENV);const out=removeFromEnv(ENV,entries,new Set(['OPENAI_API_KEY']));
  expect(out).not.toContain('sk-proj-');expect(out).toContain('PORT=3000');expect(out).toContain('OPIKEY_KEY');expect(out).not.toContain('opi run');});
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
 it('--yes --replace --remove imports a named file and removes only imported lines',async()=>{const {io,written}=fixture({'/app/config/.env.local':ENV});const calls=server(ok);
  expect(await cli(['import','config/.env.local','--yes','--replace','--remove'],io,KEY)).toBe(0);expect(body(calls[0]).on_conflict).toBe('replace');
  const after=written['/app/config/.env.local']??'';expect(after).not.toContain('OPENAI_API_KEY=');expect(after).toContain('RESEND_API_KEY');expect(after).toContain('PORT=3000');});
 it('explains a missing file and a key without Vault write access',async()=>{const missing=fixture({});expect(await cli(['import'],missing.io,KEY)).toBe(64);expect(missing.err.join()).toContain('No env file found');
  const named=fixture({});expect(await cli(['import','config/.env'],named.io,KEY)).toBe(64);expect(named.err.join()).toContain('No file at config/.env');
  const {io,err}=fixture({'/app/.env':ENV});server(()=>Response.json({error:{code:'vault_write_not_allowed'}},{status:403}));expect(await cli(['import','--yes'],io,KEY)).toBe(1);expect(err.join()).toContain('vault_write_not_allowed');});
 it('sends large files in batches of 200',async()=>{const big=Array.from({length:250},(_,i)=>`SERVICE_${i}_API_KEY=sk-proj-${'x'.repeat(10)}${i}`).join('\n');const {io}=fixture({'/app/.env':big});
  const calls=server((_,init)=>Response.json({imported:JSON.parse(String(init.body)).secrets.map((s:{name:string})=>({name:s.name,service:'openai',gateway_ready:true})),skipped:[]}));
  expect(await cli(['import','--yes'],io,KEY)).toBe(0);expect(calls.map(c=>body(c).secrets.length)).toEqual([200,50]);});
});

describe('opi import across files, --dry-run and --json',()=>{
 const LOCAL=`OPENAI_API_KEY="sk-proj-abcdefghijklmnop"\nGROQ_API_KEY=gsk_local_123456789\n`;
 const PROD=`OPENAI_API_KEY=sk-proj-different-production-key\nTAVILY_API_KEY=tvly-1234567890\n`;
 const FRONT=`VITE_OPENAI_API_KEY=sk-proj-leakedleakedleaked\nVITE_SUPABASE_URL=https://x.supabase.co\nVITE_FIREBASE_KEY=AIzaSyA-browser-safe-key-123456\n`;
 it('reads every common env file when no file is named, and never guesses between different values',async()=>{
  const {io,out,err}=fixture({'/app/.env':ENV,'/app/.env.local':LOCAL,'/app/.env.production':PROD});const calls=server((_,init)=>Response.json({imported:JSON.parse(String(init.body)).secrets.map((s:{name:string})=>({name:s.name,service:null,gateway_ready:true})),skipped:[]}));
  expect(await cli(['import','--yes'],io,KEY)).toBe(0);const names=body(calls[0]).secrets.map((s:{name:string})=>s.name);
  expect(names).toEqual(expect.arrayContaining(['STRIPE_SECRET_KEY','GROQ_API_KEY','TAVILY_API_KEY']));expect(names).not.toContain('OPENAI_API_KEY');
  const printed=[...out,...err].join('\n');expect(printed).toContain('different values in .env and .env.local and .env.production');expect(printed).not.toContain('sk-proj-different');});
 it('imports a server key found in a frontend variable, renames it and says to rotate it; browser-safe keys stay out',()=>{
  const {secrets,skipped}=pickSecrets(parseEnv(FRONT));expect(secrets).toEqual([expect.objectContaining({name:'OPENAI_API_KEY',envName:'VITE_OPENAI_API_KEY',service:'openai',exposed:true})]);
  expect(skipped.map(s=>s.name)).toEqual(['VITE_SUPABASE_URL','VITE_FIREBASE_KEY']);});
 it('keeps the original name when the stripped name is already used',()=>{const {secrets}=pickSecrets(parseEnv(FRONT+'OPENAI_API_KEY=sk-proj-serverserverserver\n'));expect(secrets.map(s=>s.name)).toEqual(['VITE_OPENAI_API_KEY','OPENAI_API_KEY']);});
 it('--remove deletes the original frontend line from the file it came from',async()=>{const {io,written,err}=fixture({'/app/.env.local':FRONT});server((_,init)=>Response.json({imported:JSON.parse(String(init.body)).secrets.map((s:{name:string})=>({name:s.name,service:'openai',gateway_ready:true})),skipped:[]}));
  expect(await cli(['import','--yes','--remove'],io,KEY)).toBe(0);const after=written['/app/.env.local']??'';expect(after).not.toContain('sk-proj-leaked');expect(after).toContain('VITE_SUPABASE_URL');expect(err.join('\n')).toContain('Rotate it');});
 it('--dry-run lists names without a key or any request',async()=>{const {io,err}=fixture({'/app/.env':ENV});const calls=server(()=>Response.json({}));expect(await cli(['import','--dry-run'],io,{})).toBe(0);expect(calls).toHaveLength(0);expect(err.join('\n')).toContain('Dry run');});
 it('--json prints names only, never values or masks',async()=>{const {io,out,err}=fixture({'/app/.env':ENV,'/app/.env.local':FRONT});server(()=>Response.json({}));
  expect(await cli(['import','--dry-run','--json'],io,{})).toBe(0);expect(err).toHaveLength(0);const report=JSON.parse(out.join('\n'));
  expect(report.status).toBe('dry_run');expect(report.files).toEqual(['.env','.env.local']);expect(report.found).toEqual(expect.arrayContaining([expect.objectContaining({name:'STRIPE_SECRET_KEY',file:'.env'})]));expect(report.conflicts).toEqual([{name:'OPENAI_API_KEY',files:['.env','.env.local']}]);
  const text=out.join('\n');for(const v of ['sk-proj-','sk_test_','re_1234','pass@','sk-p••••'])expect(text).not.toContain(v);});
 it('--json without --yes reports needs_confirmation and sends nothing',async()=>{const {io,out}=fixture({'/app/.env':ENV},'yes');const calls=server(()=>Response.json({}));expect(await cli(['import','--json'],io,KEY)).toBe(2);expect(calls).toHaveLength(0);expect(JSON.parse(out.join('\n')).status).toBe('needs_confirmation');});
 it('--json explains when there is no env file at all',async()=>{const {io,out}=fixture({});expect(await cli(['import','--json'],io,KEY)).toBe(0);const r=JSON.parse(out.join('\n'));expect(r.status).toBe('no_env_file');expect(r.looked_in).toEqual(ENV_FILES);});
 it('merges identical values once',()=>{const c={name:'A',value:'x'};expect(mergeFound([{file:'.env',secrets:[c]},{file:'.env.local',secrets:[c]}])).toEqual({secrets:[{...c,file:'.env'}],conflicts:[]});});
});

describe('opi skill',()=>{
 it('installs the skill for each agent in its personal skills folder',async()=>{server(()=>Response.json({}));
  for(const [agent,path] of [['claude-code','/home/me/.claude/skills/opikey/SKILL.md'],['codex','/home/me/.agents/skills/opikey/SKILL.md'],['openclaw','/home/me/.openclaw/skills/opikey/SKILL.md'],['hermes','/home/me/.hermes/skills/opikey/SKILL.md']] as const){
   const {io,written,out}=fixture({});expect(await cli(['skill','install','--agent',agent],io,KEY)).toBe(0);expect(written[path]).toBe(SKILL_MD);expect(out[0]).toContain(path);}});
 it('prints the skill and rejects an unknown agent',async()=>{const {io,out}=fixture({});expect(await cli(['skill','show'],io,{})).toBe(0);expect(out[0]).toContain('name: opikey');
  const bad=fixture({});expect(await cli(['skill','install','--agent','cursor'],bad.io,{})).toBe(64);expect(Object.keys(bad.written)).toHaveLength(0);});
 it('the skill never contains a key',()=>{expect(SKILL_MD).not.toMatch(/op[ik]_[A-Za-z0-9]{8}/);expect(SKILL_MD).toMatch(/^---\nname: opikey\ndescription: /);});
});
