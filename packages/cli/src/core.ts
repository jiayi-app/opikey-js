import {OpiKey,OpiError,secureBaseUrl,type HttpMethod} from '@opikey/sdk';

export type CliIO={out:(text:string)=>void;err:(text:string)=>void;
 /** The OPI key saved by `opi login` (OS keychain, or a private 0600 file). */
 read:()=>Promise<string|null>;save:(value:string)=>Promise<void>;clear:()=>Promise<void>;
 open?:(url:string)=>void;signal?:AbortSignal;
 /** Asks a question on the terminal; null when there is no interactive terminal. */
 prompt?:(question:string)=>Promise<string|null>;
 /** Asks for a secret without echoing it; null when there is no interactive terminal. */
 secret?:(question:string)=>Promise<string|null>;
 /** Runs a program and returns its exit code (127 when it isn't installed). */
 run?:(command:string,args:string[])=>Promise<number>;
 /** Home-folder file access for `opi setup`. */
 files?:{home:string;join:(...parts:string[])=>string;read:(path:string)=>Promise<string|null>;write:(path:string,text:string)=>Promise<void>}};

/** Kept in step with package.json by a test. */
export const VERSION='0.9.0';

const HELP=`OPIKey CLI: one OPI key for every API key. Works as \`opi\` or \`opikey\`.

  opi login                         save an OPI key on this computer (create one at https://opikey.ai)
  opi logout                        remove the saved OPI key from this computer
  opi setup [claude-code|cursor|other]
                                    connect OPIKey to your coding tool (MCP)
  opi call API METHOD PATH [--data JSON]
                                    one call through OPIKey, e.g. opi call openai GET /v1/models

The CLI uses the key from opi login, otherwise the OPI_KEY environment variable. Keys are never read from arguments or printed.`;

class UsageError extends Error{}
function flag(args:string[],name:string){const i=args.indexOf(name);if(i<0)return undefined;const v=args[i+1];return v===undefined||v.startsWith('--')?undefined:v;}
const METHODS=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const KEY=/^opi_[A-Za-z0-9_-]{8,256}$/;
const PROBE='00000000-0000-4000-8000-000000000000';
export const CLIENTS=['claude-code','cursor','other'] as const;
export type Client=typeof CLIENTS[number];
/** Commands removed with the features they used. */
const REMOVED:Record<string,string>={
 ai:'AI mode was removed. Use opi call, or connect your assistant with opi setup.',
 apis:'Ask your assistant through MCP (opi setup), or see your API keys at https://opikey.ai/keys.',vault:'See your API keys at https://opikey.ai/keys.',
 import:'Add API keys at https://opikey.ai/keys.',whoami:'See your OPI keys at https://opikey.ai/opikeys.',usage:'See usage at https://opikey.ai/usage.',
 key:'Run opi login with the OPI key you want this computer to use.',devices:'Revoke OPI keys at https://opikey.ai/opikeys.',
 mcp:'OPIKey now has a hosted MCP server. Run opi setup.',skill:'Run opi setup to connect your coding tool.',run:'Set OPI_KEY for your app and use @opikey/sdk.',
};

export async function cli(args:string[],io:CliIO,environment:Record<string,string|undefined>,send:typeof fetch=(...a)=>globalThis.fetch(...a)):Promise<number>{
 const base=secureBaseUrl(environment['OPI_BASE_URL']??environment['OPIKEY_BASE_URL']??'https://opikey.ai');
 const mcpUrl=base+'/mcp';
 const command=args[0];

 async function key():Promise<string>{
  const saved=(await io.read())?.trim();if(saved&&KEY.test(saved))return saved;
  const fromEnv=(environment['OPI_KEY']||environment['OPIKEY']||'').trim();if(fromEnv)return fromEnv;
  throw new UsageError('No OPI key on this computer. Run opi login, or set OPI_KEY.');}

 /** Checks a key with OPIKey without making a billed call: unknown approval ids answer 404 for a valid key and 401 otherwise. */
 async function verify(value:string):Promise<'ok'|'invalid'|'unknown'>{
  try{const r=await send(base+'/api/public/approvals/'+PROBE,{headers:{authorization:'Bearer '+value},redirect:'manual'});if(r.status===401)return 'invalid';return r.status===404||r.ok?'ok':'unknown';}catch{return 'unknown';}}

 async function login():Promise<number>{
  if(!io.secret)throw new UsageError('opi login needs an interactive terminal. On servers, set OPI_KEY instead.');
  io.err(`Create an OPI key at ${base}/opikeys, then paste it here. It won't be shown.`);
  const value=(await io.secret('OPI key: '))?.trim()??'';
  if(!KEY.test(value)){io.err('That doesn\'t look like an OPI key (it starts with opi_). Nothing was saved.');return 1;}
  const check=await verify(value);
  if(check==='invalid'){io.err('OPIKey doesn\'t recognise that key (unknown, revoked or expired). Nothing was saved.');return 1;}
  await io.save(value);
  io.err(check==='ok'?'Saved. This computer now uses that OPI key.':'Saved. (Couldn\'t reach OPIKey to check it; it will be checked on first use.)');
  io.err('Next: opi setup, to connect your coding tool.');return 0;}

 async function logout():Promise<number>{await io.clear();io.err('Removed the saved OPI key from this computer. To stop the key everywhere, revoke it at '+base+'/opikeys.');return 0;}

 async function setup():Promise<number>{
  let target=args[1] as Client|undefined;
  if(!target&&io.prompt){const answer=(await io.prompt('Connect which tool? claude-code, cursor or other: '))?.trim().toLowerCase();target=(answer||undefined) as Client|undefined;}
  if(!target||!CLIENTS.includes(target))throw new UsageError('opi setup claude-code|cursor|other');
  if(target==='other'){
   io.out(JSON.stringify({mcpServers:{opikey:{url:mcpUrl,headers:{Authorization:'Bearer <your OPI key>'}}}},null,2));
   io.err(`Add this to your tool's MCP settings, with your OPI key in place of <your OPI key>. Assistants like Claude and ChatGPT can instead add ${mcpUrl} as a custom connector and sign in.`);return 0;}
  const k=await key();
  if(target==='claude-code'){
   if(!io.run)throw new UsageError('Not available here.');
   const code=await io.run('claude',['mcp','add','--transport','http','--scope','user','opikey',mcpUrl,'--header',`Authorization: Bearer ${k}`]);
   if(code===127){io.err(`Claude Code isn't installed or not on PATH. Run this yourself:\n  claude mcp add --transport http --scope user opikey ${mcpUrl} --header "Authorization: Bearer $OPI_KEY"`);return 1;}
   if(code!==0){io.err('Claude Code could not add OPIKey. If it is already added, remove it first: claude mcp remove opikey');return 1;}
   io.err('Connected. Restart Claude Code and ask it to list your APIs.');return 0;}
  // cursor
  const files=io.files;if(!files)throw new UsageError('Not available here.');
  const path=files.join(files.home,'.cursor','mcp.json');
  let config:{mcpServers?:Record<string,unknown>}={};
  const raw=await files.read(path);
  if(raw&&raw.trim()){try{const parsed:unknown=JSON.parse(raw);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();config=parsed as typeof config;}catch{io.err(`${path} isn't valid JSON, so it was left unchanged. Fix it or add OPIKey from https://opikey.ai/developers?tab=mcp.`);return 1;}}
  config.mcpServers={...(config.mcpServers&&typeof config.mcpServers==='object'?config.mcpServers:{}),opikey:{url:mcpUrl,headers:{Authorization:`Bearer ${k}`}}};
  await files.write(path,JSON.stringify(config,null,2)+'\n');
  io.err(`Connected. Added OPIKey to ${path}. Restart Cursor to use it.`);return 0;}

 async function call():Promise<number>{
  const [api,methodRaw,path]=[args[1],args[2],args[3]];const method=methodRaw?.toUpperCase();
  if(!api||!method||!path||!METHODS.has(method)||!path.startsWith('/'))throw new UsageError('opi call API METHOD PATH [--data JSON], e.g. opi call openai GET /v1/models');
  const data=flag(args,'--data');let body:unknown;
  if(data!==undefined){try{body=JSON.parse(data);}catch{throw new UsageError('--data must be valid JSON.');}}
  const opi=new OpiKey({key:await key(),baseUrl:base});
  const r=await opi.call({api,method:method as HttpMethod,path,...(body!==undefined?{body}:{}),...(io.signal?{signal:io.signal}:{})});
  if(r.approvalId){io.err(`Held for approval. Approve it at ${base}/approvals (approval ${r.approvalId}).`);return 2;}
  const text=await r.response.text();if(text)io.out(text);
  io.err(`${r.status}`);return r.ok?0:1;}

 try{
  if(command===undefined||command==='help'||command==='--help'||command==='-h'){io.out(HELP);return 0;}
  if(command==='version'||command==='--version'||command==='-v'){io.out(VERSION);return 0;}
  if(command==='login')return await login();
  if(command==='logout')return await logout();
  if(command==='setup')return await setup();
  if(command==='call')return await call();
  const removed=REMOVED[command];if(removed){io.err(`opi ${command} was removed. ${removed}`);return 64;}
  io.err(`Unknown command "${command}".`);io.out(HELP);return 64;
 }catch(error){
  if(error instanceof UsageError){io.err(error.message);return 64;}
  if(error instanceof OpiError){io.err(error.fix?`${error.message} ${error.fix}`:error.message);return 1;}
  throw error;
 }
}
