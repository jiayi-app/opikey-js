#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {hostname,homedir} from 'node:os';
import {join,dirname,relative} from 'node:path';
import {mkdir,readFile,writeFile,rename,lstat,stat,unlink,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {cli,type CliIO} from './core.js';
import {readCredential,saveCredential,clearCredential} from './credentials.js';
const io:CliIO={hostname:hostname(),out:text=>process.stdout.write(text+'\n'),err:text=>process.stderr.write(text+'\n'),read:readCredential,save:value=>saveCredential(value,text=>process.stderr.write(text+'\n')),clear:clearCredential,open:url=>{const executable=process.platform==='darwin'?'open':process.platform==='win32'?'rundll32':'xdg-open';const args=process.platform==='win32'?['url.dll,FileProtocolHandler',url]:[url];const child=spawn(executable,args,{stdio:'ignore',detached:true});child.on('error',()=>undefined);child.unref();}};
// Files for import, init and skill install. Writes are atomic, keep the file's mode, and refuse links.
const SKIP=new Set(['node_modules','.git','dist','build','.next','.vercel','.output','.turbo','coverage','.cache']);
io.files={cwd:process.cwd(),home:homedir(),join,
 read:async path=>{try{const s=await lstat(path);if(s.isSymbolicLink()||!s.isFile())return null;return await readFile(path,'utf8');}catch{return null;}},
 write:async(path,text)=>{await mkdir(dirname(path),{recursive:true});let mode=0o644;try{const s=await lstat(path);if(s.isSymbolicLink()||!s.isFile())throw new Error(`Refusing to write ${path}: it is a link or not a file.`);mode=(await stat(path)).mode&0o777;}catch(error){if(!(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'))throw error;}
  const temporary=join(dirname(path),'.opikey-'+randomUUID());try{await writeFile(temporary,text,{mode,flag:'wx'});await rename(temporary,path);}finally{await unlink(temporary).catch(()=>undefined);}},
 list:async dir=>{const out:string[]=[];async function walk(d:string,depth:number){if(depth>8||out.length>5000)return;let entries;try{entries=await readdir(d,{withFileTypes:true});}catch{return;}
  for(const e of entries){if(SKIP.has(e.name)||e.isSymbolicLink())continue;const p=join(d,e.name);if(e.isDirectory())await walk(p,depth+1);else if(e.isFile())out.push(relative(dir,p).split('\\').join('/'));}}
  await walk(dir,0);return out;}};
// Typed confirmations for AI mode previews. Only on an interactive terminal; otherwise the CLI prints the confirm id and exits 2.
io.prompt=async question=>{if(!process.stdin.isTTY||!process.stderr.isTTY)return null;const rl=createInterface({input:process.stdin,output:process.stderr});try{return await rl.question(question);}catch{return null;}finally{rl.close();}};
// opi dev and package installs: the child gets this terminal and the extra variables (never printed).
io.run=(command,args,env)=>new Promise(resolve=>{const child=spawn(command,args,{stdio:'inherit',env:{...process.env,...env},shell:process.platform==='win32'});child.on('error',()=>resolve(127));child.on('exit',(code,signal)=>resolve(code??(signal?130:1)));});
io.lines=()=>createInterface({input:process.stdin,crlfDelay:Infinity});
const argv=process.argv.slice(2);
// Requests that can take a while stop cleanly on Ctrl+C. opi dev and opi mcp handle their own lifetime.
const LOCAL=new Set(['login','logout','whoami','project','projects','apis','vault','import','init','ringback','devices','dev','mcp','skill','prompt','usage','help','--help','-h','version','--version','-v']);
if(argv[0]!==undefined&&!LOCAL.has(argv[0])){const controller=new AbortController();io.signal=controller.signal;process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());}
try{process.exitCode=await cli(argv,io,process.env);}catch{if(io.signal?.aborted){process.exitCode=130;}else{io.err('OPI command failed. Check this computer\'s approval (opi whoami) and your connection.');process.exitCode=1;}}
