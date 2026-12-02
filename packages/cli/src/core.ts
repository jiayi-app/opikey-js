import {OpiKey,OpiError,OpiAuthError,secureBaseUrl,checkResponse,type AiResult,type AiModel,type HttpMethod,type Usage,type ImportSecret} from '@opikey/sdk';
import {parseEnv,pickSecrets,removeFromEnv,DISCOVER_FILES,EXPOSED,type EnvEntry} from './envfile.js';
import {SKILL_MD,SKILL_TARGETS,isSkillTarget} from './skill.js';
export type CliIO={out:(text:string)=>void;err:(text:string)=>void;
 /** The OPI Key saved by `opi login` (OS keychain, or a private 0600 file). */
 read:()=>Promise<string|null>;save:(key:string)=>Promise<void>;clear:()=>Promise<void>;
 open:(url:string)=>void;signal?:AbortSignal;
 /** Asks a question on the terminal and returns the typed answer, or null when there is no interactive terminal. */
 prompt?:(question:string)=>Promise<string|null>;
 /** Used to name the OPI Key that `opi login` creates. */
 hostname?:string;
 /** File access for `opi import` and `opi skill install`. Paths are resolved against the current folder, or the home folder for skills. */
 files?:{cwd:string;home:string;join:(...parts:string[])=>string;read:(path:string)=>Promise<string|null>;write:(path:string,text:string)=>Promise<void>}};

const HELP=`OPIKey CLI: AI-native API Gateway. Commands work as \`opi\` or \`opikey\`.

  opi login                        create an OPI Key for this computer (you approve it in your browser)
  opi logout                       revoke that key and remove it from this computer
  opi whoami                       which OPI Key is in use, and what it can do

  opi "PLAIN-LANGUAGE REQUEST"     AI mode: OPIKey's AI makes the API calls and prints the result
  opi ai "REQUEST" [--model fast|smart] [--confirm ID]
  opi call API METHOD PATH [--data JSON]
                                   exact call through the gateway, e.g. opi call openai GET /v1/models
  opi apis                         the APIs this key can use (names only, never values)
  opi import [FILE] [--dry-run] [--json] [--yes] [--remove] [--replace] [--all]
                                   bring the API keys in your .env files into your Vault, signing you in first if needed. Without FILE it checks
                                   .env, .env.local, .env.development, .env.production, supabase/functions/.env and .dev.vars.
                                   --dry-run lists names, files and warnings only (never values) and sends nothing
  opi skill install --agent claude-code|codex|openclaw|hermes|agents
                                   teach an AI agent to use OPIKey (writes the OPIKey SKILL.md)
  opi skill show                   print the skill file
  opi usage                        this month's usage in dollars: left, used and where it went

The OPI Key comes from OPI_KEY if set (the older OPIKEY_KEY and OPIKEY also work), otherwise from opi login. It's never read from an argument, so it stays out of your shell history.`;

/** Value after a flag, or undefined. A flag never consumes another flag or anything after "--". */
function flag(args:string[],name:string){const end=args.indexOf('--');const i=args.indexOf(name);if(i<0||(end>=0&&i>end))return undefined;const v=args[i+1];return v===undefined||v.startsWith('--')?undefined:v;}
class UsageError extends Error{}
/** Kept in step with package.json by a test. */
export const VERSION='0.8.0';
const COMMANDS=new Set(['login','logout','whoami','apis','vault','import','skill','ai','call','usage','credits','help','--help','-h','version','--version','-v']);
/** Commands that were removed with the features they used. */
const REMOVED:Record<string,string>={
 run:'OPIKey no longer hands secret values to programs. Call APIs through the gateway instead: opi call, @opikey/sdk, or see opikey.ai/migrate.md.',
 keys:'Manage OPI Keys on the OPI Keys page at opikey.ai.',secrets:'Use opi apis to see what this key can use.',setup:'Connect with the CLI, the SDK or HTTPS instead. See opikey.ai/docs.',
 subkey:'Sub-keys were removed. Create separate OPI Keys on the OPI Keys page.',inbox:'Agent Inbox was removed.',
};
const METHODS=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const KEY_FORMAT=/^opk_[A-Za-z0-9_]{8,200}$/;
const n=(value:number)=>value.toLocaleString('en-US');
/** The older credit unit, still sent by the API for compatibility: 1 credit = $0.0001. */
export const USD_PER_CREDIT=0.0001;
/** Dollars for display: "$0.001" under a cent (up to 4 decimals, rounded up), "$14.87" otherwise. A non-zero amount never shows as $0.00. */
export function money(dollars:number){const units=Math.ceil(Math.max(0,dollars)*10000-1e-9);if(units<=0)return '$0.00';if(units<100)return '$0.'+String(units).padStart(4,'0').replace(/0+$/,'');return '$'+(units/10000).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
/** Dollars from the older credit fields, for servers that don't send dollar fields yet. */
export function usd(credits:number){return money(Math.max(0,credits)*USD_PER_CREDIT);}

/** One line about what a request used, for stderr. */
export function usageLine(u:Usage|null|undefined){if(!u)return '';const parts=[`${n(u.api_calls)} API call${u.api_calls===1?'':'s'}`];if(u.input_tokens||u.output_tokens)parts.push(`${n(u.input_tokens)} in / ${n(u.output_tokens)} out tokens${u.model?` (${u.model})`:''}`);parts.push(typeof u.cost_usd==='number'?money(u.cost_usd):usd(u.total_credits));return parts.join(' · ');}

/**
 * The text of a plain-language request: everything before the first flag.
 * A single unknown word is treated as a typo, not as an AI request, so a mistyped command never costs anything.
 */
export function plainRequest(args:string[]){const end=args.findIndex(a=>a.startsWith('--'));const words=(end<0?args:args.slice(0,end));const text=words.join(' ').trim();return words.length>1||/\s/.test(words[0]??'')?text:null;}

/** Name for the OPI Key that `opi login` creates, e.g. "CLI on MacBook". */
export function deviceName(hostname:string|undefined){const host=(hostname??'').replace(/\.local$/i,'').replace(/[^\p{L}\p{N} ._-]/gu,'').trim().slice(0,40)||'this computer';return `CLI on ${host}`.slice(0,80);}

export async function cli(args:string[],io:CliIO,environment:Record<string,string|undefined>,send:typeof fetch=fetch):Promise<number>{
 const base=secureBaseUrl(environment['OPI_BASE_URL']??environment['OPIKEY_BASE_URL']??'https://opikey.ai');const command=args[0];
 /** The environment variable holding the key: OPI_KEY, or the older OPIKEY_KEY / OPIKEY. */
 const envName=()=>(['OPI_KEY','OPIKEY_KEY','OPIKEY'] as const).find(name=>environment[name])??null;
 const envKey=()=>{const name=envName();return name?environment[name]??'':'';};
 /** The saved key from `opi login`. A value saved by an older CLI (a session token) is ignored. */
 async function savedKey(){const value=(await io.read())?.trim()??'';if(!value)return '';if(!KEY_FORMAT.test(value)){io.err('Your saved sign-in is from an older version of the CLI. Run opi login to create an OPI Key for this computer.');return '';}return value;}
 /** The key in use: OPI_KEY (or an older name), otherwise the one saved by opi login. Never read from an argument (it would end up in shell history). */
 async function resolveKey(){const fromEnv=envKey();if(fromEnv)return {key:fromEnv,source:`the ${envName()} environment variable`};const saved=await savedKey();if(saved)return {key:saved,source:'opi login'};return null;}
 async function keyClient(){const found=await resolveKey();if(!found)throw new UsageError('No OPI Key. Run opi login, or set the OPI_KEY environment variable.');return new OpiKey({key:found.key,baseUrl:base});}

 /** AI mode, with a typed confirmation before any previewed write runs. */
 async function ai(input:string,rest:string[]):Promise<number>{
  if(!input||input.length>4000)throw new UsageError('Give a plain-language request of 1–4,000 characters, in quotes.');
  const model=flag(rest,'--model');if(model!==undefined&&model!=='fast'&&model!=='smart')throw new UsageError('--model must be fast or smart.');
  const opi=await keyClient();const options={...(model?{model:model as AiModel}:{}),...(io.signal?{signal:io.signal}:{})};
  const confirm=flag(rest,'--confirm');
  let result:AiResult=await opi.ai(input,{...options,...(confirm?{confirmId:confirm}:{})});
  if(result.status==='needs_confirmation'){
   io.err(`This needs your confirmation${result.reason?`: ${result.reason}`:'.'}`);
   for(const c of result.planned_calls??[])io.err(`  ${c.method} ${c.api}${c.path}`);
   const line=usageLine(result.usage);if(line)io.err(line);
   const id=result.confirm_id;
   const answer=id&&io.prompt?await io.prompt('Type "yes" to run these calls: '):null;
   if(!id||answer===null){io.out(id??'');io.err(id?`Nothing was run. To go ahead, run the same request again with --confirm ${id} (works once, for 15 minutes).`:'Nothing was run.');return 2;}
   if(answer.trim().toLowerCase()!=='yes'){io.err('Nothing was run.');return 2;}
   result=await opi.ai(input,{...options,confirmId:id});
  }
  const line=usageLine(result.usage);
  if(result.status==='blocked'){io.err(`Blocked by the AI Firewall${result.reason?`: ${result.reason}`:'.'}`);if(line)io.err(line);return 1;}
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
  * Device sign-in that ends with a new OPI Key for this computer, saved to the keychain. The key is never printed.
  * The browser opens on the approval page with the code filled in. When `opi import` signs in, the page also lists the
  * key NAMES it will import (never values), so approving there is the go-ahead for that import.
  */
 async function signIn(say:(text:string)=>void,importNames?:string[]):Promise<string|null>{
  const name=((environment['OPI_DEVICE_NAME']??environment['OPIKEY_DEVICE_NAME'])?.trim()||deviceName(io.hostname)).slice(0,80);
  const names=importNames?.filter(x=>x.length<=100).slice(0,200);
  const response=await checkResponse(await send(base+'/api/public/cli/device/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device_name:name,grant:'opi_key',...(names?{import_names:names}:{})}),redirect:'manual'}));
  const data=await response.json() as {device_code:string;user_code:string;verification_uri:string;interval:number;expires_in:number};
  const verify=new URL(data.verification_uri);if(verify.origin!==base||verify.pathname!=='/cli/activate')throw new Error('Invalid verification page.');
  verify.searchParams.set('code',data.user_code);
  say(`Opening ${verify.href}\nCheck that the page shows the code ${data.user_code}, then approve.`);io.open(verify.href);
  const deadline=Date.now()+data.expires_in*1000;let interval=Math.max(0,data.interval)*1000;
  while(Date.now()<deadline){
   await new Promise(r=>setTimeout(r,interval));
   const result=await send(base+'/api/public/cli/device/token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device_code:data.device_code}),redirect:'manual'});
   const body=await result.json().catch(()=>({})) as {opi_key?:string;key_name?:string;access_token?:string;error?:{code?:string}};
   if(result.ok&&body.opi_key){
    if(!KEY_FORMAT.test(body.opi_key)){io.err('OPIKey returned an unexpected key format. Nothing was saved.');return null;}
    await io.save(body.opi_key);
    say(`Signed in. Created the OPI Key "${body.key_name??name}" for this computer. Change its access or revoke it on the OPI Keys page.`);
    return body.opi_key;}
   if(result.ok&&body.access_token){io.err('OPIKey returned an old-style session instead of an OPI Key. Update to the latest CLI, or try again later.');return null;}
   const code=body.error?.code;if(code==='slow_down'){interval+=5000;continue;}if(code==='authorization_pending')continue;
   io.err(code==='access_denied'?'Denied in the browser. No key was created.':'The sign-in request expired. Run the command again.');return null;}
  io.err('The sign-in request expired. Run the command again.');return null;
 }
 async function login():Promise<number>{
  const key=await signIn(io.out);if(!key)return 1;
  if(envKey())io.err(`Note: ${envName()} is set in this shell, and it takes precedence over the key from opi login.`);
  return 0;
 }

 /** Revoke the key saved by opi login and forget it. Keys from OPI_KEY (or older names) are never revoked here. */
 async function logout():Promise<number>{
  const saved=await savedKey();
  if(!saved){await io.clear();io.out('Not signed in on this computer.');if(envKey())io.err(`${envName()} is still set in this shell.`+' Unset it yourself if you want; revoke that key on the OPI Keys page.');return 0;}
  let revoked=false;try{await new OpiKey({key:saved,baseUrl:base}).revokeThisKey();revoked=true;}catch(error){if(error instanceof OpiAuthError)revoked=true;else{io.err(`Couldn't revoke the key${error instanceof OpiError?` (${error.code})`:''}. It was removed from this computer; revoke it on the OPI Keys page to be sure.`);}}
  await io.clear();io.out(revoked?'Signed out. The OPI Key for this computer was revoked.':'Signed out on this computer.');return revoked?0:1;
 }

 /**
  * Bring the API keys in .env files into the Vault. With no file it checks DISCOVER_FILES. Values are never printed or put in JSON.
  * --dry-run needs no key and sends nothing. The same name with different values in two files is a conflict and is never imported.
  */
 async function importEnv():Promise<number>{
  const files=io.files;if(!files)throw new UsageError('opi import is not available in this environment.');
  const json=args.includes('--json');const dryRun=args.includes('--dry-run');const yes=args.includes('--yes');
  const explicit=args[1]&&!args[1].startsWith('--')?args[1]:undefined;
  const sources:{label:string;path:string;text:string;entries:EnvEntry[]}[]=[];
  for(const label of explicit?[explicit]:DISCOVER_FILES){const path=label.startsWith('/')?label:files.join(files.cwd,...label.split('/'));const text=await files.read(path);if(text!==null)sources.push({label,path,text,entries:parseEnv(text)});}
  if(!sources.length)throw new UsageError(explicit?`No file at ${explicit}. Run opi import path/to/.env`:`No .env files found here. Checked ${DISCOVER_FILES.join(', ')}. Run opi import path/to/.env`);

  // Every place each likely secret appears, then split into importable keys and conflicts.
  const seen=new Map<string,{value:string;service?:string;file:string}[]>();
  const skipped:{name:string;file:string;reason:string}[]=[];const warnings:{name:string;file:string;warning:string}[]=[];
  for(const src of sources){const picked=pickSecrets(src.entries,args.includes('--all'));
   for(const c of picked.skipped){skipped.push({name:c.name,file:src.label,reason:c.reason??'skipped'});if(c.exposed)warnings.push({name:c.name,file:src.label,warning:`${EXPOSED}. It's already public: rotate it at the provider and add the new key to your Vault.`});}
   for(const c of picked.secrets){const list=seen.get(c.name)??[];list.push({value:c.value,...(c.service?{service:c.service}:{}),file:src.label});seen.set(c.name,list);}}
  const keys:{name:string;value:string;service?:string;files:string[]}[]=[];const conflicts:{name:string;files:string[]}[]=[];
  for(const [name,list]of seen){const where=list.map(x=>x.file);if(new Set(list.map(x=>x.value)).size>1){conflicts.push({name,files:where});continue;}const first=list[0]!;keys.push({name,value:first.value,...(first.service?{service:first.service}:{}),files:where});}
  const pub=(k:{name:string;service?:string;files:string[]})=>({name:k.name,service:k.service??null,files:k.files});
  const conflictHint=conflicts.length?`Choose one file and run: opi import <file> --yes`:'';

  const report=(lines:boolean)=>{if(!lines)return;
   if(keys.length){io.err(`Found ${keys.length} API key${keys.length===1?'':'s'} in ${sources.map(s=>s.label).join(', ')}:`);for(const k of keys)io.err(`  ${k.name}\t${k.service??'secret'}\t${k.files.join(', ')}`);}
   else io.err(`No API keys found in ${sources.map(s=>s.label).join(', ')}.${skipped.length&&!args.includes('--all')?' Use --all to include other variables.':''}`);
   for(const c of conflicts)io.err(`  conflict\t${c.name}\tdifferent values in ${c.files.join(' and ')}. Not imported. ${conflictHint}`);
   for(const w of warnings)io.err(`  warning\t${w.name}\t${w.file}: ${w.warning}`);};

  if(dryRun){
   if(json)io.out(JSON.stringify({dry_run:true,files:sources.map(s=>s.label),keys:keys.map(pub),conflicts,warnings,skipped}));
   else{report(true);io.err('\nDry run: nothing was sent. To import, run opi import (it signs you in if needed).');}
   return 0;}
  if(!keys.length){if(json)io.out(JSON.stringify({files:sources.map(s=>s.label),imported:[],not_imported:[],conflicts,warnings,removed:[]}));else report(true);return conflicts.length?1:0;}

  report(!json);
  // No key yet: sign in now. The approval page lists these names, so approving there is the go-ahead.
  let found=await resolveKey();let approvedInBrowser=false;
  if(!found){io.err(`\nSign in to OPIKey to put ${keys.length===1?'this key':'these keys'} in your Vault.`);
   const key=await signIn(io.err,keys.map(k=>k.name));if(!key)return 1;found={key,source:'opi login'};approvedInBrowser=true;}
  const opi=new OpiKey({key:found.key,baseUrl:base});
  if(!yes&&!approvedInBrowser){const answer=io.prompt?await io.prompt(`Import ${keys.length} into your OPIKey Vault? Type "yes": `):null;
   if(answer===null){io.err('Nothing was imported. Run again with --yes to go ahead.');return 2;}
   if(answer.trim().toLowerCase()!=='yes'){io.err('Nothing was imported.');return 2;}}
  const imported:{name:string;service:string|null}[]=[];const notImported:{name:string;reason:string}[]=[];
  for(let i=0;i<keys.length;i+=200){const batch:ImportSecret[]=keys.slice(i,i+200).map(k=>({name:k.name,value:k.value,...(k.service?{service:k.service}:{})}));
   const r=await opi.importSecrets(batch,{onConflict:args.includes('--replace')?'replace':'skip'});imported.push(...r.imported.map(x=>({name:x.name,service:x.service})));notImported.push(...r.skipped);}

  // --remove deletes lines only for keys that are now in the Vault: imported now, or already there from an earlier import.
  const removed:{file:string;names:string[]}[]=[];
  if(args.includes('--remove')){const inVault=new Set([...imported.map(r=>r.name),...notImported.filter(r=>r.reason==='exists').map(r=>r.name)]);
   for(const src of sources){const names=src.entries.map(e=>e.name).filter(n=>inVault.has(n)&&keys.some(k=>k.name===n));if(!names.length)continue;
    await files.write(src.path,removeFromEnv(src.text,src.entries,new Set(names)));removed.push({file:src.label,names});}}

  const filesOf=(name:string)=>keys.find(k=>k.name===name)?.files??[];
  if(json)io.out(JSON.stringify({files:sources.map(s=>s.label),imported:imported.map(r=>({...r,files:filesOf(r.name)})),not_imported:notImported.map(r=>({...r,files:filesOf(r.name)})),conflicts,warnings,removed}));
  else{
   for(const r of imported)io.out(`imported\t${r.name}\t${r.service??'secret'}`);
   for(const r of notImported)io.out(`skipped\t${r.name}\t${r.reason==='exists'?'already in your Vault (use --replace to overwrite)':r.reason}`);
   for(const r of removed)io.err(`Removed ${r.names.length} line${r.names.length===1?'':'s'} from ${r.file}: ${r.names.join(', ')}`);
   if(!args.includes('--remove'))io.err(`\nNext:\n  1. Switch your code to the gateway, server-side only: opi call, @opikey/sdk or ${base}/api/public/gateway/<api>/<path>. Guide: ${base}/migrate.md\n  2. After a test call through the gateway works: opi import --yes --remove\n  3. Rotate any key that was ever committed, shared or put in a frontend variable. Moving it doesn't un-leak it.`);}
  return notImported.some(r=>r.reason!=='exists')||conflicts.length?1:0;
 }

 /** Write the OPIKey skill into an agent's personal skills folder. */
 async function skill():Promise<number>{
  const sub=args[1];
  if(sub==='show'){io.out(SKILL_MD);return 0;}
  if(sub!=='install')throw new UsageError(`opi skill install --agent ${Object.keys(SKILL_TARGETS).join('|')}  ·  opi skill show`);
  const agent=flag(args,'--agent');if(!isSkillTarget(agent))throw new UsageError(`Choose an agent: --agent ${Object.keys(SKILL_TARGETS).join('|')}`);
  const files=io.files;if(!files)throw new UsageError('opi skill install is not available in this environment.');
  const target=SKILL_TARGETS[agent];const path=files.join(files.home,...target.path);
  await files.write(path,SKILL_MD);
  io.out(`Installed the OPIKey skill for ${target.label} at ${path}`);
  io.err(`Restart ${target.label}, then ask it something like "use OPIKey to list my APIs". It uses the key from opi login${envKey()?` (or ${envName()})`:''}.`);
  if(!envKey()&&!(await savedKey()))io.err('No OPI Key on this computer yet. Run opi login first.');
  return 0;
 }

 if(command==='--version'||command==='-v'||command==='version'){io.out(VERSION);return 0;}
 if(command===undefined||command==='help'||command==='--help'||command==='-h'){io.out(HELP);return 0;}
 try{
 if(command==='login')return await login();
 if(command==='logout')return await logout();

 if(command==='import')return await importEnv();
 if(command==='skill')return await skill();

 if(command==='whoami'){const found=await resolveKey();if(!found)throw new UsageError('No OPI Key. Run opi login, or set the OPI_KEY environment variable.');const k=await new OpiKey({key:found.key,baseUrl:base}).whoami();
  io.out(`${k.name}\t${k.prefix}…`);io.out(`from\t${found.source}`);io.out(`APIs\t${k.access==='all'?'all APIs in your Vault':k.apis.join(', ')||'none yet'}`);io.out(`firewall\t${k.firewall_level}`);io.out(`AI writes\t${k.ai_writes}`);io.out(`expires\t${k.expires_at??'never'}`);return 0;}

 if(command==='apis'||command==='vault'){const list=await (await keyClient()).listSecrets();if(!list.length)io.err('This key can\'t use any APIs yet. Add APIs to your Vault, or choose them on the key\'s page.');for(const s of list)io.out(`${s.name}\t${s.service}\t${s.environment}${s.gateway_ready?'':'\t(no base URL yet: add one in the Vault to call it through the gateway)'}`);return 0;}

 if(command==='ai'){const end=args.findIndex((a,i)=>i>0&&a.startsWith('--'));const input=args.slice(1,end<0?undefined:end).join(' ').trim();if(!input)throw new UsageError('opi ai "PLAIN-LANGUAGE REQUEST"');return await ai(input,args.slice(1));}

 if(command==='call'){const [api,methodRaw,path]=[args[1],args[2],args[3]];const method=methodRaw?.toUpperCase();
  if(!api||!method||!path||!METHODS.has(method)||!path.startsWith('/'))throw new UsageError('opi call API METHOD PATH [--data JSON], e.g. opi call openai GET /v1/models');
  const raw=flag(args,'--data');let data:unknown;if(raw!==undefined){try{data=JSON.parse(raw);}catch{throw new UsageError('--data must be valid JSON.');}}
  const r=await (await keyClient()).call({api,method:method as HttpMethod,path,...(data!==undefined?{body:data}:{}),...(io.signal?{signal:io.signal}:{})});
  const text=await r.response.text();if(text)io.out(text);
  const parts=[String(r.status)];if(r.check?.verdict)parts.push(r.check.verdict);if(typeof r.costUsd==='number')parts.push(money(r.costUsd));else if(r.creditsCharged!==null)parts.push(usd(r.creditsCharged));io.err(parts.join(' · '));
  return r.ok?0:1;}

 if(command==='usage'||command==='credits'){const u=await (await keyClient()).usage();
  const d=u.usd_left!==undefined&&u.usd_included!==undefined&&u.usd_used!==undefined;const b=u.breakdown_usd;
  const left=d?money(u.usd_left!):usd(u.credits_left),included=d?money(u.usd_included!):usd(u.credits_included),used=d?money(u.usd_used!):usd(u.credits_used);
  const extra=u.extra_usd_left!==undefined?u.extra_usd_left:u.extra_credits_left*USD_PER_CREDIT;
  const part=(k:'api_calls'|'ai_mode'|'ai_firewall')=>b?money(b[k]):usd(u.breakdown[k]);
  io.out(`${left} of ${included} left this month${extra?` (+${money(extra)} extra)`:''}`);
  io.out(`used\t${used}\t(API calls ${part('api_calls')} · AI mode ${part('ai_mode')} · AI Firewall ${part('ai_firewall')})`);
  io.out(`resets\t${u.resets_at??'—'}`);return 0;}

 const removed=REMOVED[command];if(removed){io.err(`opi ${command} was removed in ${command==='run'?'0.7':'0.5'}. ${removed}`);return 64;}
 const request=COMMANDS.has(command)?null:plainRequest(args);
 if(request)return await ai(request,args);
 io.err(`Unknown command "${command}". To ask in plain language, put the request in quotes: opi "what can you do?"`);io.out(HELP);return 64;
 }catch(error){
  if(error instanceof UsageError){io.err(error.message);return 64;}
  if(error instanceof OpiError){io.err(`${error.message} (${error.code})`);return 1;}
  throw error;
 }
}
