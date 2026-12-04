import {OpiKey,OpiError,OpiAuthError,OpiDeviceError,secureBaseUrl,checkResponse,type AiResult,type AiModel,type HttpMethod,type Usage,type ImportSecret} from '@opikey/sdk';
import {parseEnv,pickSecrets,removeFromEnv,DISCOVER_FILES,EXPOSED,type EnvEntry} from './envfile.js';
import {SKILL_MD,SKILL_TARGETS,isSkillTarget} from './skill.js';
import {planInit,findProviderKeyReads,type Project as InitProject} from './init.js';

export type CliIO={out:(text:string)=>void;err:(text:string)=>void;
 /** The approved-computer session saved by `opi login` (OS keychain, or a private 0600 file). */
 read:()=>Promise<string|null>;save:(value:string)=>Promise<void>;clear:()=>Promise<void>;
 open:(url:string)=>void;signal?:AbortSignal;
 /** Asks a question on the terminal and returns the typed answer, or null when there is no interactive terminal. */
 prompt?:(question:string)=>Promise<string|null>;
 /** Used to name this computer on the approval page. */
 hostname?:string;
 /** Runs a program (opi dev, package installs) with extra environment variables and returns its exit code. */
 run?:(command:string,args:string[],env:Record<string,string>)=>Promise<number>;
 /** Lines from stdin, for opi mcp. */
 lines?:()=>AsyncIterable<string>;
 /** File access for import, init and skill install. Paths are resolved against the current folder, or the home folder for skills. */
 files?:{cwd:string;home:string;join:(...parts:string[])=>string;read:(path:string)=>Promise<string|null>;write:(path:string,text:string)=>Promise<void>;
  /** Files under a folder, relative to it (no node_modules, .git or build output). */
  list?:(dir:string)=>Promise<string[]>}};

const HELP=`OPIKey CLI: one OPIKey for every key. Commands work as \`opi\` or \`opikey\`.

  opi login [--project NAME]       approve this computer for your projects (in your browser, with your authenticator)
  opi logout                       remove this computer's approval
  opi whoami                       which project this computer acts as, and its Leak protection status
  opi project [NAME|ID]            list this computer's projects, or choose the default one

  opi init [--dry-run] [--json] [--yes] [--no-install]
                                   add Leak protection to the app in this folder: the doorbell route, the code list (opikey_codes)
                                   and the OPIKey client. --yes also imports the API keys in your .env files
  opi ringback [status|test|register URL]
                                   check Leak protection, test the doorbell end to end, or send a doorbell address to OPIKey
  opi dev -- COMMAND [ARGS]        run your app on this computer as an approved computer (no doorbell needed locally)

  opi "PLAIN-LANGUAGE REQUEST"     AI mode: OPIKey checks the plan, makes the API calls and prints the result
  opi ai "REQUEST" [--model fast|smart] [--confirm ID]
  opi call API METHOD PATH [--data JSON]
                                   exact call through the gateway, e.g. opi call openai GET /v1/models
  opi apis                         the APIs this project can use (names only, never values)
  opi import [FILE] [--dry-run] [--json] [--yes] [--remove] [--replace] [--all]
                                   bring the API keys in your .env files into your Vault. Without FILE it checks
                                   .env, .env.local, .env.development, .env.production, supabase/functions/.env and .dev.vars
  opi devices [list|remove ID]     your approved computers
  opi mcp [--config]               MCP bridge for Claude Desktop, Cursor and Claude Code (uses this computer's approval)
  opi skill install --agent claude-code|codex|openclaw|hermes|agents
  opi skill show                   print the OPIKey skill file
  opi prompt                       print the setup prompt for AI coding agents
  opi usage                        this month's usage in dollars

Every call carries a one-time code that your app confirms (Leak protection), or comes from an approved computer.
On this computer the CLI uses the approval from opi login; otherwise OPI_KEY. Keys are never read from arguments.`;

/** Value after a flag, or undefined. A flag never consumes another flag or anything after "--". */
function flag(args:string[],name:string){const end=args.indexOf('--');const i=args.indexOf(name);if(i<0||(end>=0&&i>end))return undefined;const v=args[i+1];return v===undefined||v.startsWith('--')?undefined:v;}
class UsageError extends Error{}
/** Kept in step with package.json by a test. */
export const VERSION='0.8.0';
const COMMANDS=new Set(['login','logout','whoami','project','projects','apis','vault','import','init','ringback','dev','devices','mcp','skill','prompt','ai','call','usage','help','--help','-h','version','--version','-v']);
/** Commands that were removed with the features they used. */
const REMOVED:Record<string,[string,string]>={
 run:['0.7','OPIKey no longer hands secret values to programs. To run your app locally, use opi dev -- <command>.'],
 credits:['0.8','Use opi usage.'],
 keys:['0.5','Manage OPI Keys on the Projects page at opikey.ai.'],secrets:['0.5','Use opi apis to see what this project can use.'],setup:['0.5','Use opi init.'],
 subkey:['0.5','Sub-keys were removed. Use one OPI Key per app.'],inbox:['0.5','Agent Inbox was removed.'],
};
const METHODS=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const DEVICE_TOKEN=/^opd_[A-Za-z0-9_-]{16,256}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const n=(value:number)=>value.toLocaleString('en-US');
/** Dollars for display: "$0.001" under a cent (up to 4 decimals, rounded up), "$14.87" otherwise. A non-zero amount never shows as $0.00. */
export function money(dollars:number){const units=Math.ceil(Math.max(0,dollars)*10000-1e-9);if(units<=0)return '$0.00';if(units<100)return '$0.'+String(units).padStart(4,'0').replace(/0+$/,'');return '$'+(units/10000).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
/** One line about what a request used, for stderr. */
export function usageLine(u:Usage|null|undefined){if(!u)return '';const parts=[`${n(u.api_calls)} API call${u.api_calls===1?'':'s'}`];if(u.input_tokens||u.output_tokens)parts.push(`${n(u.input_tokens)} in / ${n(u.output_tokens)} out tokens${u.model?` (${u.model})`:''}`);
 const cost=typeof u.cost_usd==='number'?u.cost_usd:typeof u.total_usd==='number'?u.total_usd:null;if(cost!==null)parts.push(money(cost));return parts.join(' · ');}
/** The text of a plain-language request: everything before the first flag. A single unknown word is treated as a typo, so a mistyped command never costs anything. */
export function plainRequest(args:string[]){const end=args.findIndex(a=>a.startsWith('--'));const words=(end<0?args:args.slice(0,end));const text=words.join(' ').trim();return words.length>1||/\s/.test(words[0]??'')?text:null;}
/** Name for this computer on the approval page, e.g. "CLI on MacBook". */
export function deviceName(hostname:string|undefined){const host=(hostname??'').replace(/\.local$/i,'').replace(/[^\p{L}\p{N} ._-]/gu,'').trim().slice(0,40)||'this computer';return `CLI on ${host}`.slice(0,80);}

export type Project={id:string;name:string};
/** What `opi login` saves. The device token proves this computer's approval; it is never printed. */
export type Session={v:1;device_token:string;device_id:string;device_name:string;projects:Project[];project?:string};
export function parseSession(raw:string|null):Session|'old'|null{
 const text=raw?.trim()??'';if(!text)return null;if(/^op[kc]_/.test(text))return 'old';
 try{const s=JSON.parse(text) as Partial<Session>;if(s.v!==1||typeof s.device_token!=='string'||!DEVICE_TOKEN.test(s.device_token)||!Array.isArray(s.projects))return null;
  const projects=s.projects.filter((p):p is Project=>!!p&&typeof p.id==='string'&&UUID.test(p.id)&&typeof p.name==='string').map(p=>({id:p.id,name:p.name.slice(0,80)}));
  return {v:1,device_token:s.device_token,device_id:typeof s.device_id==='string'?s.device_id:'',device_name:typeof s.device_name==='string'?s.device_name.slice(0,80):'this computer',projects,...(typeof s.project==='string'&&projects.some(p=>p.id===s.project)?{project:s.project}:{})};}
 catch{return null;}
}
const RINGBACK_LABEL:Record<string,string>={not_set_up:'not set up',checking:'checking',waiting:'waiting for your approval',working:'working',not_answering:'not answering',paused:'key paused (unknown code)'};
const STEP_LABEL:Record<string,string>={reached:'Reached your app',signature:'Signature accepted',saved:'Code saved',confirmed:'Code confirmed and crossed off'};

export async function cli(args:string[],io:CliIO,environment:Record<string,string|undefined>,send:typeof fetch=(...a)=>globalThis.fetch(...a)):Promise<number>{
 const base=secureBaseUrl(environment['OPI_BASE_URL']??environment['OPIKEY_BASE_URL']??'https://opikey.ai');const command=args[0];
 const envName=()=>(['OPI_KEY','OPIKEY_KEY','OPIKEY'] as const).find(name=>environment[name])??null;
 const envKey=()=>{const name=envName();return name?environment[name]??'':'';};
 async function session():Promise<Session|null>{const s=parseSession(await io.read());if(s==='old'){io.err('Your saved sign-in is from an older version of the CLI. Run opi login to approve this computer.');return null;}return s;}
 function chooseProject(s:Session,wanted=flag(args,'--project')??environment['OPI_PROJECT']):Project{
  if(wanted){const p=s.projects.find(x=>x.id===wanted||x.name.toLowerCase()===wanted.toLowerCase());if(!p)throw new UsageError(`This computer isn't approved for "${wanted}". Its projects: ${s.projects.map(x=>x.name).join(', ')||'none'}. Run opi login to add it.`);return p;}
  const p=s.projects.find(x=>x.id===s.project)??(s.projects.length===1?s.projects[0]:undefined);
  if(!p)throw new UsageError(s.projects.length?`Choose a project: opi project <name> (${s.projects.map(x=>x.name).join(', ')}).`:'This computer has no approved projects. Run opi login.');
  return p;}
 /** Approved computer first (calls work without a doorbell), otherwise OPI_KEY. */
 async function client():Promise<{opi:OpiKey;source:string;project?:Project;session?:Session}>{
  const s=await session();if(s){const project=chooseProject(s);return {opi:new OpiKey({device:s.device_token,project:project.id,baseUrl:base}),source:`this computer (${s.device_name})`,project,session:s};}
  const key=envKey();if(key)return {opi:new OpiKey({key,baseUrl:base}),source:`the ${envName()} environment variable`};
  throw new UsageError('This computer isn\'t approved yet. Run opi login.');}

 /** AI mode, with a typed confirmation before any previewed write runs. */
 async function ai(input:string,rest:string[]):Promise<number>{
  if(!input||input.length>4000)throw new UsageError('Give a plain-language request of 1–4,000 characters, in quotes.');
  const model=flag(rest,'--model');if(model!==undefined&&model!=='fast'&&model!=='smart')throw new UsageError('--model must be fast or smart.');
  const {opi}=await client();const options={...(model?{model:model as AiModel}:{}),...(io.signal?{signal:io.signal}:{})};
  const confirm=flag(rest,'--confirm');
  let result:AiResult=await opi.ai(input,{...options,...(confirm?{confirmId:confirm}:{})});
  if(result.status==='needs_confirmation'){
   io.err(`This needs your confirmation${result.reason?`: ${result.reason}`:'.'}`);
   for(const c of result.planned_calls??[])io.err(`  ${c.method} ${c.api}${c.path}`);
   const line=usageLine(result.usage);if(line)io.err(line);
   const id=result.confirm_id;const answer=id&&io.prompt?await io.prompt('Type "yes" to run these calls: '):null;
   if(!id||answer===null){io.out(id??'');io.err(id?`Nothing was run. To go ahead, run the same request again with --confirm ${id} (works once, for 15 minutes).`:'Nothing was run.');return 2;}
   if(answer.trim().toLowerCase()!=='yes'){io.err('Nothing was run.');return 2;}
   result=await opi.ai(input,{...options,confirmId:id});
  }
  const line=usageLine(result.usage);
  if(result.status==='blocked'){io.err(`Blocked by AI mode's safety check${result.reason?`: ${result.reason}`:'.'}`);if(line)io.err(line);return 1;}
  if(result.status==='needs_confirmation'){io.err('The request still needs confirmation. Nothing more was run.');return 2;}
  if(result.result)io.out(result.result);
  for(const c of result.calls)io.err(`  ${c.method} ${c.api}${c.path} → ${c.status}`);
  if(line)io.err(line);
  if(result.status==='needs_approval'){io.err(`Waiting for approval in OPIKey${result.request_id?` (request ${result.request_id})`:''}. Approve it at ${base}, then run the same request again.`);return 2;}
  if(result.status==='partial'){io.err(`Stopped before finishing${result.reason?`: ${result.reason}`:'.'} The calls above did run.`);return 1;}
  if(result.status==='failed'){io.err(`The request failed${result.reason?`: ${result.reason}`:'.'}`);return 1;}
  return 0;
 }

 /**
  * Approve this computer: the browser opens with the code filled in; the owner picks the projects and confirms with their authenticator.
  * No OPI Key is created. The device token is saved to the keychain and never printed.
  * When `opi import` signs in, the page also lists the key NAMES it will import (never values).
  */
 async function signIn(say:(text:string)=>void,importNames?:string[]):Promise<Session|null>{
  const name=((environment['OPI_DEVICE_NAME']??environment['OPIKEY_DEVICE_NAME'])?.trim()||deviceName(io.hostname)).slice(0,80);
  const names=importNames?.filter(x=>x.length<=100).slice(0,200);
  const response=await checkResponse(await send(base+'/api/public/cli/device/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device_name:name,grant:'device',...(names?{import_names:names}:{})}),redirect:'manual'}));
  const data=await response.json() as {device_code:string;user_code:string;verification_uri:string;interval:number;expires_in:number};
  const verify=new URL(data.verification_uri);if(verify.origin!==base||verify.pathname!=='/cli/activate')throw new Error('Invalid verification page.');
  verify.searchParams.set('code',data.user_code);
  say(`Opening ${verify.href}\nCheck that the page shows the code ${data.user_code}, choose the projects for this computer, then approve.`);io.open(verify.href);
  const deadline=Date.now()+data.expires_in*1000;let interval=Math.max(0,data.interval)*1000;
  while(Date.now()<deadline){
   await new Promise(r=>setTimeout(r,interval));
   const result=await send(base+'/api/public/cli/device/token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device_code:data.device_code}),redirect:'manual'});
   const body=await result.json().catch(()=>({})) as {device_token?:string;device_id?:string;device_name?:string;projects?:Project[];opi_key?:string;error?:{code?:string}};
   if(result.ok&&body.device_token){
    const s=parseSession(JSON.stringify({v:1,device_token:body.device_token,device_id:body.device_id??'',device_name:body.device_name??name,projects:body.projects??[]}));
    if(!s||s==='old'){io.err('OPIKey returned an unexpected approval. Nothing was saved.');return null;}
    const wanted=flag(args,'--project');const chosen=wanted?s.projects.find(p=>p.id===wanted||p.name.toLowerCase()===wanted.toLowerCase()):s.projects.length===1?s.projects[0]:undefined;
    const saved:Session={...s,...(chosen?{project:chosen.id}:{})};await io.save(JSON.stringify(saved));
    say(`Approved "${saved.device_name}" for ${saved.projects.map(p=>p.name).join(', ')||'no projects'}.${saved.projects.length>1&&!chosen?' Choose the default with opi project <name>.':''} Remove it any time on the OPI Key tab or with opi logout.`);
    return saved;}
   if(result.ok&&body.opi_key){io.err('OPIKey hasn\'t switched to approved computers yet, so no key was saved. Try again later or update the CLI.');return null;}
   const code=body.error?.code;if(code==='slow_down'){interval+=5000;continue;}if(code==='authorization_pending')continue;
   io.err(code==='access_denied'?'Denied in the browser. Nothing was approved.':'The sign-in request expired. Run the command again.');return null;}
  io.err('The sign-in request expired. Run the command again.');return null;
 }
 async function login():Promise<number>{const s=await signIn(io.out);if(!s)return 1;if(envKey())io.err(`Note: ${envName()} is also set. On this computer the CLI uses the approval instead.`);return 0;}

 async function logout():Promise<number>{
  const s=await session();
  if(!s){await io.clear();io.out('This computer isn\'t approved.');if(envKey())io.err(`${envName()} is still set in this shell. Unset it yourself if you want.`);return 0;}
  let removed=false;try{await new OpiKey({device:s.device_token,baseUrl:base}).revokeThisKey();removed=true;}
  catch(error){if(error instanceof OpiAuthError||error instanceof OpiDeviceError)removed=true;else io.err(`Couldn't remove the approval${error instanceof OpiError?` (${error.code})`:''}. It was deleted from this computer; remove it on the OPI Key tab to be sure.`);}
  await io.clear();io.out(removed?'Signed out. This computer\'s approval was removed.':'Signed out on this computer.');return removed?0:1;
 }

 async function project():Promise<number>{
  const s=await session();if(!s)throw new UsageError('This computer isn\'t approved yet. Run opi login.');
  const wanted=args[1]&&!args[1].startsWith('--')?args[1]:undefined;
  if(!wanted){for(const p of s.projects)io.out(`${p.id===s.project?'*':' '} ${p.name}\t${p.id}`);if(!s.projects.length)io.err('No approved projects. Run opi login.');return 0;}
  const p=chooseProject(s,wanted);await io.save(JSON.stringify({...s,project:p.id}));io.out(`Default project: ${p.name}`);return 0;
 }

 /** Discover API keys in .env files. Values are never printed or put in JSON. */
 async function discover(explicit:string|undefined,all:boolean){
  const files=io.files;if(!files)throw new UsageError('This command is not available in this environment.');
  const sources:{label:string;path:string;text:string;entries:EnvEntry[]}[]=[];
  for(const label of explicit?[explicit]:DISCOVER_FILES){const path=label.startsWith('/')?label:files.join(files.cwd,...label.split('/'));const text=await files.read(path);if(text!==null)sources.push({label,path,text,entries:parseEnv(text)});}
  const seen=new Map<string,{value:string;service?:string;file:string}[]>();
  const skipped:{name:string;file:string;reason:string}[]=[];const warnings:{name:string;file:string;warning:string}[]=[];
  for(const src of sources){const picked=pickSecrets(src.entries,all);
   for(const c of picked.skipped){skipped.push({name:c.name,file:src.label,reason:c.reason??'skipped'});if(c.exposed)warnings.push({name:c.name,file:src.label,warning:`${EXPOSED}. It's already public: rotate it at the provider and add the new key to your Vault.`});}
   for(const c of picked.secrets){const list=seen.get(c.name)??[];list.push({value:c.value,...(c.service?{service:c.service}:{}),file:src.label});seen.set(c.name,list);}}
  const keys:{name:string;value:string;service?:string;files:string[]}[]=[];const conflicts:{name:string;files:string[]}[]=[];
  for(const [name,list]of seen){const where=list.map(x=>x.file);if(new Set(list.map(x=>x.value)).size>1){conflicts.push({name,files:where});continue;}const first=list[0]!;keys.push({name,value:first.value,...(first.service?{service:first.service}:{}),files:where});}
  return {sources,keys,conflicts,warnings,skipped};
 }

 /**
  * Bring the API keys in .env files into the Vault. --dry-run needs no sign-in and sends nothing.
  * The same name with different values in two files is a conflict and is never imported.
  */
 async function importEnv(argv:string[]):Promise<number>{
  const files=io.files;if(!files)throw new UsageError('opi import is not available in this environment.');
  const json=argv.includes('--json');const dryRun=argv.includes('--dry-run');const yes=argv.includes('--yes');
  const explicit=argv[1]&&!argv[1].startsWith('--')?argv[1]:undefined;
  const {sources,keys,conflicts,warnings,skipped}=await discover(explicit,argv.includes('--all'));
  if(!sources.length)throw new UsageError(explicit?`No file at ${explicit}. Run opi import path/to/.env`:`No .env files found here. Checked ${DISCOVER_FILES.join(', ')}. Run opi import path/to/.env`);
  const pub=(k:{name:string;service?:string;files:string[]})=>({name:k.name,service:k.service??null,files:k.files});
  const conflictHint=conflicts.length?`Choose one file and run: opi import <file> --yes`:'';
  const report=(lines:boolean)=>{if(!lines)return;
   if(keys.length){io.err(`Found ${keys.length} API key${keys.length===1?'':'s'} in ${sources.map(s=>s.label).join(', ')}:`);for(const k of keys)io.err(`  ${k.name}\t${k.service??'secret'}\t${k.files.join(', ')}`);}
   else io.err(`No API keys found in ${sources.map(s=>s.label).join(', ')}.${skipped.length&&!argv.includes('--all')?' Use --all to include other variables.':''}`);
   for(const c of conflicts)io.err(`  conflict\t${c.name}\tdifferent values in ${c.files.join(' and ')}. Not imported. ${conflictHint}`);
   for(const w of warnings)io.err(`  warning\t${w.name}\t${w.file}: ${w.warning}`);};
  if(dryRun){if(json)io.out(JSON.stringify({dry_run:true,files:sources.map(s=>s.label),keys:keys.map(pub),conflicts,warnings,skipped}));else{report(true);io.err('\nDry run: nothing was sent. To import, run opi import (it signs you in if needed).');}return 0;}
  if(!keys.length){if(json)io.out(JSON.stringify({files:sources.map(s=>s.label),imported:[],not_imported:[],conflicts,warnings,removed:[]}));else report(true);return conflicts.length?1:0;}
  report(!json);
  // Not approved yet: sign in now. The approval page lists these names, so approving there is the go-ahead.
  let opi:OpiKey;let approvedInBrowser=false;
  const s=await session();
  if(s)opi=new OpiKey({device:s.device_token,project:chooseProject(s).id,baseUrl:base});
  else if(envKey())opi=new OpiKey({key:envKey(),baseUrl:base});
  else{io.err(`\nApprove this computer to put ${keys.length===1?'this key':'these keys'} in your Vault.`);const fresh=await signIn(io.err,keys.map(k=>k.name));if(!fresh)return 1;opi=new OpiKey({device:fresh.device_token,project:chooseProject(fresh).id,baseUrl:base});approvedInBrowser=true;}
  if(!yes&&!approvedInBrowser){const answer=io.prompt?await io.prompt(`Import ${keys.length} into your OPIKey Vault? Type "yes": `):null;
   if(answer===null){io.err('Nothing was imported. Run again with --yes to go ahead.');return 2;}
   if(answer.trim().toLowerCase()!=='yes'){io.err('Nothing was imported.');return 2;}}
  const imported:{name:string;service:string|null}[]=[];const notImported:{name:string;reason:string}[]=[];
  for(let i=0;i<keys.length;i+=200){const batch:ImportSecret[]=keys.slice(i,i+200).map(k=>({name:k.name,value:k.value,...(k.service?{service:k.service}:{})}));
   const r=await opi.importSecrets(batch,{onConflict:argv.includes('--replace')?'replace':'skip'});imported.push(...r.imported.map(x=>({name:x.name,service:x.service})));notImported.push(...r.skipped);}
  // --remove deletes lines only for keys that are now in the Vault: imported now, or already there from an earlier import.
  const removed:{file:string;names:string[]}[]=[];
  if(argv.includes('--remove')){const inVault=new Set([...imported.map(r=>r.name),...notImported.filter(r=>r.reason==='exists').map(r=>r.name)]);
   for(const src of sources){const names=src.entries.map(e=>e.name).filter(n=>inVault.has(n)&&keys.some(k=>k.name===n));if(!names.length)continue;
    await files.write(src.path,removeFromEnv(src.text,src.entries,new Set(names)));removed.push({file:src.label,names});}}
  const filesOf=(name:string)=>keys.find(k=>k.name===name)?.files??[];
  if(json)io.out(JSON.stringify({files:sources.map(s=>s.label),imported:imported.map(r=>({...r,files:filesOf(r.name)})),not_imported:notImported.map(r=>({...r,files:filesOf(r.name)})),conflicts,warnings,removed}));
  else{
   for(const r of imported)io.out(`imported\t${r.name}\t${r.service??'secret'}`);
   for(const r of notImported)io.out(`skipped\t${r.name}\t${r.reason==='exists'?'already in your Vault (use --replace to overwrite)':r.reason}`);
   for(const r of removed)io.err(`Removed ${r.names.length} line${r.names.length===1?'':'s'} from ${r.file}: ${r.names.join(', ')}`);
   if(!argv.includes('--remove'))io.err(`\nNext:\n  1. Add Leak protection and switch your code to opi.call(...): opi init\n  2. After a test call through OPIKey works: opi import --yes --remove\n  3. Rotate any key that was ever committed, shared or put in a frontend variable. Moving it doesn't un-leak it.`);}
  return notImported.some(r=>r.reason!=='exists')||conflicts.length?1:0;
 }

 /** Add Leak protection to the app in this folder. Never overwrites a file and never touches .env values. */
 async function init():Promise<number>{
  const files=io.files;if(!files)throw new UsageError('opi init is not available in this environment.');
  const json=args.includes('--json');const dryRun=args.includes('--dry-run');
  const at=(p:string)=>files.join(files.cwd,...p.split('/'));
  const cache=new Map<string,string|null>();const read=async(p:string)=>{if(!cache.has(p))cache.set(p,await files.read(at(p)));return cache.get(p)??null;};
  const listed=files.list?await files.list(files.cwd).catch(()=>[] as string[]):[];const listedSet=new Set(listed);
  for(const p of ['package.json','supabase/config.toml','tsconfig.json','wrangler.toml','wrangler.jsonc','wrangler.json','src/app/layout.tsx','src/app/layout.jsx','src/app/layout.js'])await read(p);
  let pkg:Record<string,unknown>|null=null;try{const raw=await read('package.json');pkg=raw?JSON.parse(raw) as Record<string,unknown>:null;}catch{pkg=null;}
  const project:InitProject={packageJson:pkg,has:p=>cache.get(p)!=null||listedSet.has(p)||[...listedSet].some(f=>f.startsWith(p+'/')),read:p=>cache.get(p)??null};
  const stamp=new Date().toISOString().replace(/\D/g,'').slice(0,14);
  const code:{path:string;text:string}[]=[];for(const f of listed.filter(f=>/\.(m?[jt]sx?|cjs)$/.test(f)).slice(0,3000)){const text=await files.read(at(f));if(text!==null&&text.length<500_000)code.push({path:f,text});}
  const reads=findProviderKeyReads(code);
  const {keys}=await discover(undefined,false).catch(()=>({keys:[] as {name:string}[]}));
  const adopt=[...new Set([...keys.map(k=>k.name),...reads.map(r=>r.name)])].sort();
  const plan=planInit(project,{timestamp:stamp,adopt});
  const results:{path:string;status:'written'|'appended'|'exists'|'would_write'}[]=[];
  for(const f of plan.files){const existing=await read(f.path);
   if(f.append){if(dryRun){results.push({path:f.path,status:'would_write'});continue;}await files.write(at(f.path),(existing??'')+f.text);results.push({path:f.path,status:'appended'});continue;}
   if(existing!==null){results.push({path:f.path,status:'exists'});continue;}
   if(dryRun){results.push({path:f.path,status:'would_write'});continue;}
   await files.write(at(f.path),f.text);results.push({path:f.path,status:'written'});}
  let installed:number|null=null;
  if(plan.install.length&&!dryRun&&!args.includes('--no-install')&&io.run){
   const [cmd,...sub]=listedSet.has('bun.lock')||listedSet.has('bun.lockb')?['bun','add']:listedSet.has('pnpm-lock.yaml')?['pnpm','add']:listedSet.has('yarn.lock')?['yarn','add']:['npm','install'];
   installed=await io.run(cmd!,[...sub,...plan.install],{});}

  if(json)io.out(JSON.stringify({stack:plan.stack,store:plan.store,adopt,files:results,install:plan.install,installed,doorbell_url:plan.doorbellUrl,env:plan.env,switch:reads,env_keys:keys.map(k=>k.name),steps:plan.steps,notes:plan.notes,dry_run:dryRun}));
  else{
   io.err(`Leak protection setup for ${plan.stack==='unknown'?'this app':plan.stack==='edge-functions'?'edge functions':plan.stack}${dryRun?' (dry run: nothing written)':''}:`);
   for(const r of results)io.err(`  ${r.status==='exists'?'kept   ':r.status==='would_write'?'would write':r.status==='appended'?'updated':'wrote  '}\t${r.path}${r.status==='exists'?' (already there, left alone)':''}`);
   if(plan.install.length)io.err(`  ${installed===null?'install':'installed'}\t${plan.install.join(' ')}${installed!==null&&installed!==0?' (failed: install it yourself)':''}`);
   for(const note of plan.notes)io.err(`  note\t${note}`);
   if(reads.length){io.err(`\nSwitch these to opi.call(...) (the OPIKey client in the files above), so your code stops reading provider keys:`);for(const r of reads.slice(0,30))io.err(`  ${r.file}:${r.line}\t${r.name}`);if(reads.length>30)io.err(`  …and ${reads.length-30} more (opi init --json lists all)`);}
   io.err(`\nSet on your server (never in browser code):`);for(const e of plan.env)io.err(`  ${e.name}\t${e.hint}`);
   io.err(`\nNext:`);plan.steps.forEach((s,i)=>io.err(`  ${i+1}. ${s}`));
  }
  if(keys.length&&!dryRun){if(args.includes('--yes'))return Math.max(installed&&installed!==0?1:0,await importEnv(['import','--yes',...(json?['--json']:[])]));
   if(!json)io.err(`\nFound ${keys.length} API key${keys.length===1?'':'s'} in your .env files. Move them into your Vault: opi import (or opi init --yes).`);}
  return installed&&installed!==0?1:0;
 }

 async function ringback():Promise<number>{
  const sub=args[1]??'status';const {opi,project}=await client();
  if(sub==='status'){const r=await opi.ringback();io.out(`Leak protection\t${RINGBACK_LABEL[r.status]??r.status}${project?`\t(${project.name})`:''}`);
   for(const d of r.doorbells)io.out(`  ${d.status}\t${d.url}${d.last_ring_at?`\tlast ring ${d.last_ring_at}`:''}${typeof d.ring_ms_avg==='number'?` · ${Math.round(d.ring_ms_avg)} ms`:''}${d.last_check_error?`\t${d.last_check_error}`:''}`);
   if(typeof r.devices==='number')io.out(`Approved computers\t${r.devices}`);
   if(r.status==='waiting')io.err('Approve the doorbell in OPIKey → your project → OPI Key → Leak protection.');
   if(r.status==='not_set_up')io.err('Run opi init in your app\'s folder, deploy, then approve the doorbell in OPIKey.');
   return r.status==='working'?0:1;}
  if(sub==='test'){const r=await opi.testRingback();for(const s of r.steps){io.out(`${s.ok?'✓':'✗'} ${STEP_LABEL[s.step]??s.step}${s.error?` (${s.error})`:''}`);if(!s.ok&&s.error){const fix=new OpiError(s.error,0).fix;if(fix)io.err(`  Fix: ${fix}`);}}
   if(!r.steps.length)io.err('No doorbell to test yet. Run opi init, deploy, and make one call from your app.');return r.ok?0:1;}
  if(sub==='register'){const url=args[2];if(!url||url.startsWith('--'))throw new UsageError('opi ringback register https://your-app.example.com/opikey-doorbell');const r=await opi.registerDoorbell(url);
   io.out(`${r.doorbell.status}\t${r.doorbell.url}`);if(r.doorbell.status==='pending')io.err('Now approve it in OPIKey → your project → OPI Key → Leak protection.');else if(r.reason)io.err(r.reason);return r.doorbell.status==='failing'?1:0;}
  throw new UsageError('opi ringback [status|test|register URL]');
 }

 async function devices():Promise<number>{
  const sub=args[1]??'list';const {opi,session:s}=await client();
  if(sub==='list'){const list=await opi.devices();for(const d of list)io.out(`${d.id===s?.device_id?'*':' '} ${d.name}\t${d.id}\t${d.country??''}\t${d.last_used_at?`last used ${d.last_used_at}`:'not used yet'}${d.projects?.length?`\t${d.projects.map(p=>p.name).join(', ')}`:''}`);if(!list.length)io.err('No approved computers.');return 0;}
  if(sub==='remove'){const id=args[2];if(!id||!UUID.test(id))throw new UsageError('opi devices remove <device id> (see opi devices)');await opi.removeDevice(id);io.out('Removed.');if(id===s?.device_id){await io.clear();io.err('That was this computer: it is signed out.');}return 0;}
  throw new UsageError('opi devices [list|remove ID]');
 }

 async function dev():Promise<number>{
  if(!io.run)throw new UsageError('opi dev is not available in this environment.');
  const rest=args.slice(1);const cmdArgs=rest[0]==='--'?rest.slice(1):rest.filter((a,i)=>!(a==='--project'||rest[i-1]==='--project'));
  if(!cmdArgs.length)throw new UsageError('opi dev -- <command>, e.g. opi dev -- npm run dev');
  const s=await session();if(!s)throw new UsageError('opi dev uses this computer\'s approval. Run opi login first.');
  const p=chooseProject(s);
  io.err(`Running as an approved computer for ${p.name}: calls from this app skip the doorbell.`);
  return io.run(cmdArgs[0]!,cmdArgs.slice(1),{OPI_DEVICE:s.device_token,OPI_PROJECT:p.id,...(environment['OPI_BASE_URL']?{OPI_BASE_URL:environment['OPI_BASE_URL']}:{})});
 }

 async function mcp():Promise<number>{
  if(args.includes('--config')){
   io.out(JSON.stringify({mcpServers:{opikey:{command:'npx',args:['-y','@opikey/cli@latest','mcp']}}},null,2));
   io.err('Claude Desktop / Cursor: add the block above to the MCP config. Claude Code: claude mcp add opikey -- npx -y @opikey/cli@latest mcp\nRun opi login first: the bridge uses this computer\'s approval.');return 0;}
  if(!io.lines)throw new UsageError('opi mcp needs stdin.');
  const {opi}=await client();let sessionId:string|undefined;
  for await(const line of io.lines()){const text=line.trim();if(!text)continue;let message:unknown;
   try{message=JSON.parse(text);}catch{io.out(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}}));continue;}
   const id=message&&typeof message==='object'&&'id'in message?(message as {id:unknown}).id:undefined;
   try{const r=await opi.mcp(message,sessionId?{sessionId}:{});if(r.sessionId)sessionId=r.sessionId;for(const m of r.messages)io.out(JSON.stringify(m));}
   catch(error){const msg=error instanceof OpiError?`${error.message} (${error.code})${error.fix?` ${error.fix}`:''}`:'OPIKey request failed.';io.err(msg);if(id!==undefined&&id!==null)io.out(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32000,message:msg}}));}}
  return 0;
 }

 async function skill():Promise<number>{
  const sub=args[1];
  if(sub==='show'){io.out(SKILL_MD);return 0;}
  if(sub!=='install')throw new UsageError(`opi skill install --agent ${Object.keys(SKILL_TARGETS).join('|')}  ·  opi skill show`);
  const agent=flag(args,'--agent');if(!isSkillTarget(agent))throw new UsageError(`Choose an agent: --agent ${Object.keys(SKILL_TARGETS).join('|')}`);
  const files=io.files;if(!files)throw new UsageError('opi skill install is not available in this environment.');
  const target=SKILL_TARGETS[agent];const path=files.join(files.home,...target.path);
  await files.write(path,SKILL_MD);
  io.out(`Installed the OPIKey skill for ${target.label} at ${path}`);
  io.err(`Restart ${target.label}, then ask it something like "use OPIKey to list my APIs". It uses this computer's approval from opi login.`);
  if(!(await session()))io.err('This computer isn\'t approved yet. Run opi login first.');
  return 0;
 }

 if(command==='--version'||command==='-v'||command==='version'){io.out(VERSION);return 0;}
 if(command===undefined||command==='help'||command==='--help'||command==='-h'){io.out(HELP);return 0;}
 try{
  if(command==='login')return await login();
  if(command==='logout')return await logout();
  if(command==='project'||command==='projects')return await project();
  if(command==='import')return await importEnv(args);
  if(command==='init')return await init();
  if(command==='ringback')return await ringback();
  if(command==='devices')return await devices();
  if(command==='dev')return await dev();
  if(command==='mcp')return await mcp();
  if(command==='skill')return await skill();
  if(command==='prompt'){const r=await checkResponse(await send(base+'/get-started.md',{redirect:'manual'}));io.out(await r.text());return 0;}

  if(command==='whoami'){const {opi,source}=await client();const k=await opi.whoami();
   io.out(`${k.project?.name??k.name}\t${k.prefix}…`);io.out(`from\t${source}`);io.out(`APIs\t${k.access==='all'?'all APIs in your Vault':k.apis.join(', ')||'none yet'}`);
   if(k.ringback)io.out(`Leak protection\t${RINGBACK_LABEL[k.ringback]??k.ringback}`);io.out(`AI writes\t${k.ai_writes}`);io.out(`expires\t${k.expires_at??'never'}`);return 0;}

  if(command==='apis'||command==='vault'){const {opi}=await client();const list=await opi.listSecrets();if(!list.length)io.err('This project can\'t use any APIs yet. Add APIs to your Vault, or choose them on the project\'s page.');for(const s of list)io.out(`${s.name}\t${s.service}\t${s.environment}${s.gateway_ready?'':'\t(no base URL yet: add one in the Vault to call it through the gateway)'}`);return 0;}

  if(command==='ai'){const end=args.findIndex((a,i)=>i>0&&a.startsWith('--'));const input=args.slice(1,end<0?undefined:end).join(' ').trim();if(!input)throw new UsageError('opi ai "PLAIN-LANGUAGE REQUEST"');return await ai(input,args.slice(1));}

  if(command==='call'){const [api,methodRaw,path]=[args[1],args[2],args[3]];const method=methodRaw?.toUpperCase();
   if(!api||!method||!path||!METHODS.has(method)||!path.startsWith('/'))throw new UsageError('opi call API METHOD PATH [--data JSON], e.g. opi call openai GET /v1/models');
   const raw=flag(args,'--data');let data:unknown;if(raw!==undefined){try{data=JSON.parse(raw);}catch{throw new UsageError('--data must be valid JSON.');}}
   const {opi}=await client();const r=await opi.call({api,method:method as HttpMethod,path,...(data!==undefined?{body:data}:{}),...(io.signal?{signal:io.signal}:{})});
   const text=await r.response.text();if(text)io.out(text);
   const parts=[String(r.status)];if(r.check?.verdict)parts.push(r.check.verdict);if(typeof r.costUsd==='number')parts.push(money(r.costUsd));io.err(parts.join(' · '));
   return r.ok?0:1;}

  if(command==='usage'){const {opi}=await client();const u=await opi.usage();const b=u.breakdown_usd;
   io.out(`${money(u.usd_left??0)} of ${money(u.usd_included??0)} left this month${u.extra_usd_left?` (+${money(u.extra_usd_left)} extra)`:''}`);
   io.out(`used\t${money(u.usd_used??0)}${b?`\t(API calls ${money(b.api_calls)} · AI mode ${money(b.ai_mode)})`:''}`);
   io.out(`resets\t${u.resets_at??'—'}`);return 0;}

  const removed=REMOVED[command];if(removed){io.err(`opi ${command} was removed in ${removed[0]}. ${removed[1]}`);return 64;}
  const request=COMMANDS.has(command)?null:plainRequest(args);
  if(request)return await ai(request,args);
  io.err(`Unknown command "${command}". To ask in plain language, put the request in quotes: opi "what can you do?"`);io.out(HELP);return 64;
 }catch(error){
  if(error instanceof UsageError){io.err(error.message);return 64;}
  if(error instanceof OpiError){io.err(`${error.message} (${error.code})`);if(error.fix)io.err(`Fix: ${error.fix}`);return 1;}
  throw error;
 }
}
