#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {mkdir,readFile,writeFile,rename,lstat,stat,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {cli,type CliIO} from './core.js';
import {readCredential,saveCredential,clearCredential} from './credentials.js';

const io:CliIO={out:text=>process.stdout.write(text+'\n'),err:text=>process.stderr.write(text+'\n'),
 read:readCredential,save:value=>saveCredential(value,text=>process.stderr.write(text+'\n')),clear:clearCredential};
// Atomic writes that keep the file's mode and refuse links.
io.files={home:homedir(),join,
 read:async path=>{try{const s=await lstat(path);if(s.isSymbolicLink()||!s.isFile())return null;return await readFile(path,'utf8');}catch{return null;}},
 write:async(path,text)=>{await mkdir(dirname(path),{recursive:true});let mode=0o600;try{const s=await lstat(path);if(s.isSymbolicLink()||!s.isFile())throw new Error(`Refusing to write ${path}: it is a link or not a file.`);mode=(await stat(path)).mode&0o777;}catch(error){if(!(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'))throw error;}
  const temporary=join(dirname(path),'.opikey-'+randomUUID());try{await writeFile(temporary,text,{mode,flag:'wx'});await rename(temporary,path);}finally{await unlink(temporary).catch(()=>undefined);}}};
io.prompt=async question=>{if(!process.stdin.isTTY||!process.stderr.isTTY)return null;const rl=createInterface({input:process.stdin,output:process.stderr});try{return await rl.question(question);}catch{return null;}finally{rl.close();}};
// Hidden input: nothing typed or pasted is echoed.
io.secret=question=>new Promise(resolve=>{
 const input=process.stdin;if(!input.isTTY||!process.stderr.isTTY){resolve(null);return;}
 process.stderr.write(question);input.setRawMode(true);input.resume();input.setEncoding('utf8');let value='';
 const done=(result:string|null)=>{input.setRawMode(false);input.pause();input.removeListener('data',onData);process.stderr.write('\n');resolve(result);};
 const onData=(chunk:string)=>{for(const ch of chunk){if(ch==='\r'||ch==='\n'){done(value);return;}if(ch==='\u0003'){done(null);return;}if(ch==='\u007f'||ch==='\b'){value=value.slice(0,-1);continue;}if(ch>=' ')value+=ch;}};
 input.on('data',onData);});
// The child gets this terminal. Its arguments are never printed by the CLI.
io.run=(command,args)=>new Promise(resolve=>{const child=spawn(command,args,{stdio:'inherit',shell:false});child.on('error',()=>resolve(127));child.on('exit',(code,signal)=>resolve(code??(signal?130:1)));});
const argv=process.argv.slice(2);
if(argv[0]==='call'){const controller=new AbortController();io.signal=controller.signal;process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());}
try{process.exitCode=await cli(argv,io,process.env);}catch{if(io.signal?.aborted){process.exitCode=130;}else{io.err('The command failed. Check your connection and run opi login if your key changed.');process.exitCode=1;}}
