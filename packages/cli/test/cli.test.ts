import {describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {cli,VERSION,type CliIO} from '../src/core';

const KEY='opi_synthetic_fixture_key';
function harness(saved:string|null=null,extra:Partial<CliIO>={}){
 const out:string[]=[];const err:string[]=[];let store=saved;const files=new Map<string,string>();
 const io:CliIO={out:t=>out.push(t),err:t=>err.push(t),read:async()=>store,save:async v=>{store=v;},clear:async()=>{store=null;},
  files:{home:'/home/u',join:(...p)=>p.join('/'),read:async p=>files.get(p)??null,write:async(p,t)=>{files.set(p,t);}},...extra};
 return {io,out,err,files,get saved(){return store;}};
}
describe('opi CLI',()=>{
 it('prints help and the version',async()=>{const h=harness();expect(await cli([],h.io,{})).toBe(0);expect(h.out.join()).toContain('opi setup');expect(await cli(['--version'],h.io,{})).toBe(0);expect(h.out).toContain(VERSION);});
 it('keeps VERSION in step with package.json',()=>{expect(VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);});
 it('login saves a verified key without printing it',async()=>{
  const h=harness(null,{secret:async()=>KEY});const send=vi.fn(async()=>new Response('',{status:404}));
  expect(await cli(['login'],h.io,{},send as unknown as typeof fetch)).toBe(0);expect(h.saved).toBe(KEY);
  expect(String(send.mock.calls[0]?.[0])).toBe('https://opikey.ai/api/public/approvals/00000000-0000-4000-8000-000000000000');
  expect([...h.out,...h.err].join(' ')).not.toContain(KEY);
 });
 it('login refuses an unknown key',async()=>{const h=harness(null,{secret:async()=>KEY});expect(await cli(['login'],h.io,{},(async()=>new Response('',{status:401})) as unknown as typeof fetch)).toBe(1);expect(h.saved).toBeNull();});
 it('login refuses something that is not an OPI key',async()=>{const h=harness(null,{secret:async()=>'sk-live-123'});expect(await cli(['login'],h.io,{})).toBe(1);expect(h.saved).toBeNull();});
 it('logout clears the key',async()=>{const h=harness(KEY);expect(await cli(['logout'],h.io,{})).toBe(0);expect(h.saved).toBeNull();});
 it('setup cursor merges into ~/.cursor/mcp.json',async()=>{
  const h=harness(KEY);h.files.set('/home/u/.cursor/mcp.json',JSON.stringify({mcpServers:{other:{url:'x'}}}));
  expect(await cli(['setup','cursor'],h.io,{})).toBe(0);
  const config=JSON.parse(h.files.get('/home/u/.cursor/mcp.json')!);expect(config.mcpServers.other).toEqual({url:'x'});
  expect(config.mcpServers.opikey).toEqual({url:'https://opikey.ai/mcp',headers:{Authorization:'Bearer '+KEY}});
 });
 it('setup cursor leaves invalid JSON alone',async()=>{const h=harness(KEY);h.files.set('/home/u/.cursor/mcp.json','{oops');expect(await cli(['setup','cursor'],h.io,{})).toBe(1);expect(h.files.get('/home/u/.cursor/mcp.json')).toBe('{oops');});
 it('setup claude-code runs claude mcp add',async()=>{const run=vi.fn(async()=>0);const h=harness(KEY,{run});expect(await cli(['setup','claude-code'],h.io,{})).toBe(0);
  expect(run).toHaveBeenCalledWith('claude',['mcp','add','--transport','http','--scope','user','opikey','https://opikey.ai/mcp','--header','Authorization: Bearer '+KEY]);});
 it('setup claude-code explains when Claude Code is missing, without printing the key',async()=>{const h=harness(KEY,{run:async()=>127});expect(await cli(['setup','claude-code'],h.io,{})).toBe(1);expect(h.err.join(' ')).toContain('$OPI_KEY');expect(h.err.join(' ')).not.toContain(KEY);});
 it('setup other prints a config with a placeholder',async()=>{const h=harness();expect(await cli(['setup','other'],h.io,{})).toBe(0);expect(h.out.join()).toContain('<your OPI key>');});
 it('setup needs a key for tools it configures',async()=>{const h=harness();expect(await cli(['setup','cursor'],h.io,{})).toBe(64);});
 it('uses OPI_KEY when nothing is saved',async()=>{const h=harness();expect(await cli(['setup','cursor'],h.io,{OPI_KEY:KEY})).toBe(0);});
 it('call goes through the gateway',async()=>{const h=harness(KEY);const send=vi.fn(async()=>Response.json({data:[]}));vi.stubGlobal('fetch',send);
  expect(await cli(['call','openai','GET','/v1/models'],h.io,{})).toBe(0);expect(send.mock.calls[0]?.[0]).toBe('https://opikey.ai/v1/openai/v1/models');expect(h.out.join()).toContain('"data"');vi.unstubAllGlobals();});
 it('call reports a held write',async()=>{const h=harness(KEY);vi.stubGlobal('fetch',async()=>Response.json({status:'awaiting_approval',approval_id:'00000000-0000-4000-8000-000000000001'},{status:202}));
  expect(await cli(['call','stripe','POST','/v1/refunds','--data','{"charge":"ch_1"}'],h.io,{})).toBe(2);expect(h.err.join()).toContain('approvals');vi.unstubAllGlobals();});
 it('explains removed commands',async()=>{const h=harness();expect(await cli(['ai','hello'],h.io,{})).toBe(64);expect(h.err.join()).toContain('removed');});
});
