/** Reading .env files for `opi import`. Pure functions: no file or network access here. */
export type EnvEntry={name:string;value:string;start:number;end:number};

const NAME=/^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** Parse KEY=VALUE lines, with `export`, comments, single/double quotes and multi-line double-quoted values. Line numbers are 0-based and inclusive. */
export function parseEnv(text:string):EnvEntry[]{
 const lines=text.split(/\r?\n/);const out:EnvEntry[]=[];
 for(let i=0;i<lines.length;i++){
  let line=(lines[i]??'').trim();if(!line||line.startsWith('#'))continue;
  if(line.startsWith('export '))line=line.slice(7).trim();
  const eq=line.indexOf('=');if(eq<1)continue;
  const name=line.slice(0,eq).trim();if(!NAME.test(name))continue;
  let rest=line.slice(eq+1).trim();const start=i;let value:string;
  const q=rest[0];
  if(q==='"'||q==="'"){
   let body=rest.slice(1);let close=findClose(body,q);
   while(close<0&&q==='"'&&i+1<lines.length){i++;body+='\n'+(lines[i]??'');close=findClose(body,q);}
   if(close<0)continue;
   value=body.slice(0,close);if(q==='"')value=value.replace(/\\n/g,'\n').replace(/\\"/g,'"').replace(/\\\\/g,'\\');
  }else{const hash=rest.search(/\s#/);if(hash>=0)rest=rest.slice(0,hash);value=rest.trim();}
  const existing=out.findIndex(e=>e.name===name);if(existing>=0)out.splice(existing,1);
  out.push({name,value,start,end:i});
 }
 return out;
}
function findClose(body:string,q:string){for(let j=0;j<body.length;j++){if(body[j]==='\\'&&q==='"'){j++;continue;}if(body[j]===q)return j;}return -1;}

/** Variables that are never secrets, or are public by design. */
const NOT_SECRET=new Set(['NODE_ENV','PORT','HOST','HOSTNAME','DEBUG','LOG_LEVEL','TZ','CI','ENV','ENVIRONMENT','OPIKEY_KEY','OPIKEY','OPIKEY_BASE_URL']);
const PUBLIC_PREFIX=/^(NEXT_PUBLIC_|VITE_|PUBLIC_|EXPO_PUBLIC_|REACT_APP_|NUXT_PUBLIC_|GATSBY_)/;
const SECRET_NAME=/(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|DSN|AUTH|CREDENTIAL|PRIVATE|SIGNING)/i;

/** Known key formats and names → API directory service hint. Order matters: more specific first. */
const BY_VALUE:[RegExp,string][]=[
 [/^sk-ant-/,'anthropic'],[/^sk-or-/,'openrouter'],[/^sk-(proj-)?[A-Za-z0-9_-]{20,}/,'openai'],[/^(sk|rk)_(live|test)_/,'stripe'],[/^whsec_/,'stripe'],
 [/^re_[A-Za-z0-9]{8,}/,'resend'],[/^xox[abpr]-/,'slack'],[/^(ghp|gho|ghu|ghs)_|^github_pat_/,'github'],[/^SG\./,'sendgrid'],[/^AIza[0-9A-Za-z_-]{20,}/,'google'],
 [/^gsk_/,'groq'],[/^pplx-/,'perplexity'],[/^tvly-/,'tavily'],[/^fc-[a-f0-9]{20,}/,'firecrawl'],[/^hf_/,'huggingface'],[/^r8_/,'replicate'],[/^key-[a-f0-9]{32}$/,'mailgun'],
];
const BY_NAME:[RegExp,string][]=[
 [/^ANTHROPIC/,'anthropic'],[/^OPENROUTER/,'openrouter'],[/^OPENAI/,'openai'],[/^STRIPE/,'stripe'],[/^RESEND/,'resend'],[/^SLACK/,'slack'],[/^(GITHUB|GH)_/,'github'],
 [/^SENDGRID/,'sendgrid'],[/^(GOOGLE|GEMINI)/,'google'],[/^GROQ/,'groq'],[/^PERPLEXITY/,'perplexity'],[/^TAVILY/,'tavily'],[/^FIRECRAWL/,'firecrawl'],[/^EXA_/,'exa'],
 [/^BRAVE/,'brave'],[/^TWILIO/,'twilio'],[/^POSTMARK/,'postmark'],[/^MAILGUN/,'mailgun'],[/^REPLICATE/,'replicate'],[/^(HUGGINGFACE|HF)_/,'huggingface'],[/^SUPABASE/,'supabase'],
];
export function detectService(name:string,value:string):string|undefined{for(const [re,s]of BY_VALUE)if(re.test(value))return s;const upper=name.toUpperCase();for(const [re,s]of BY_NAME)if(re.test(upper))return s;return undefined;}

/** `name` is the Vault name; `envName` is the variable as written in the file (they differ only for exposed public variables). */
export type Candidate={name:string;value:string;service?:string;reason?:string;envName?:string;file?:string;exposed?:boolean};
/** Formats that are only ever server-side secrets. A public (frontend) variable holding one of these was shipped to browsers. Browser-safe keys such as Google/Firebase AIza keys are left out. */
const SERVER_ONLY=new Set(['anthropic','openrouter','openai','stripe','resend','slack','github','sendgrid','groq','perplexity','tavily','firecrawl','huggingface','replicate','mailgun']);
/** Split entries into likely secrets to import and the rest, with a reason for each skipped one. `all` keeps everything that isn't empty, public or OPIKey's own. */
export function pickSecrets(entries:EnvEntry[],all=false):{secrets:Candidate[];skipped:Candidate[]}{
 const secrets:Candidate[]=[];const skipped:Candidate[]=[];
 for(const e of entries){
  const name=e.name.toUpperCase();const service=detectService(e.name,e.value);const base={name:e.name,value:e.value,...(service?{service}:{})};
  if(!e.value){skipped.push({...base,reason:'empty'});continue;}
  if(name.startsWith('OPIKEY')){skipped.push({...base,reason:'OPIKey\'s own setting'});continue;}
  if(!/^[A-Za-z0-9_.-]{1,64}$/.test(e.name)){skipped.push({...base,reason:'name too long or unsupported'});continue;}
  const prefix=PUBLIC_PREFIX.exec(name);
  if(prefix){
   const byValue=BY_VALUE.find(([re])=>re.test(e.value))?.[1];
   if(byValue&&SERVER_ONLY.has(byValue)){const stripped=e.name.slice(prefix[0].length);secrets.push({...base,service:byValue,name:stripped||e.name,envName:e.name,exposed:true});continue;}
   skipped.push({...base,reason:'public by design'});continue;}
  if(all){secrets.push(base);continue;}
  if(NOT_SECRET.has(name)){skipped.push({...base,reason:'not a secret'});continue;}
  if(/^(true|false|yes|no|on|off|\d+(\.\d+)?)$/i.test(e.value)){skipped.push({...base,reason:'not a secret'});continue;}
  const urlWithCredentials=/^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i.test(e.value);
  if(service||SECRET_NAME.test(name)||urlWithCredentials){secrets.push(base);continue;}
  skipped.push({...base,reason:'doesn\'t look like a secret (use --all to include it)'});
 }
 // An exposed VITE_OPENAI_API_KEY is stored as OPENAI_API_KEY, unless that name is already taken.
 const taken=new Set(entries.map(e=>e.name));
 for(const c of secrets)if(c.exposed&&c.envName&&c.name!==c.envName&&taken.has(c.name))c.name=c.envName;
 return {secrets,skipped};
}

/** Env files that `opi import` reads when no file is named, in this order. */
export const ENV_FILES=['.env','.env.local','.env.development','.env.development.local','.env.production','.env.production.local','supabase/functions/.env','.dev.vars'];

/**
 * Combine the secrets found in several files. The same name with the same value counts once.
 * The same name with different values (often test vs live keys) is never guessed: it is skipped so the user imports the file they mean.
 */
export function mergeFound(found:{file:string;secrets:Candidate[]}[]):{secrets:Candidate[];conflicts:{name:string;files:string[]}[]}{
 const byName=new Map<string,Candidate[]>();
 for(const {file,secrets}of found)for(const c of secrets){const list=byName.get(c.name)??[];list.push({...c,file});byName.set(c.name,list);}
 const secrets:Candidate[]=[];const conflicts:{name:string;files:string[]}[]=[];
 for(const [name,list]of byName){if(new Set(list.map(c=>c.value)).size>1){conflicts.push({name,files:list.map(c=>c.file??'')});continue;}const first=list[0]!;secrets.push({...first,...(list.some(c=>c.exposed)?{exposed:true}:{})});}
 return {secrets,conflicts};
}

/** First 4 characters, then a fixed mask. Short values are fully masked. */
export function mask(value:string){return value.length<12?'••••':`${value.slice(0,4)}••••`;}

/** Remove the given variables' lines from a .env file and leave one comment saying where they went. */
export function removeFromEnv(text:string,entries:EnvEntry[],names:Set<string>){
 const lines=text.split(/\r?\n/);const drop=new Set<number>();
 for(const e of entries)if(names.has(e.name))for(let i=e.start;i<=e.end;i++)drop.add(i);
 const kept=lines.filter((_,i)=>!drop.has(i));
 const note=`# Moved to your OPIKey Vault: ${[...names].join(', ')}. Call these APIs through the OPIKey gateway with OPIKEY_KEY (server-side only). See opikey.ai/docs`;
 return [note,...kept].join('\n');
}
