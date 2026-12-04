import {afterEach,describe,expect,it,vi} from 'vitest';
import {cli,plainRequest,usageLine,money,type CliIO} from '../src/core';
afterEach(()=>vi.unstubAllGlobals());
const ID='10000000-0000-4000-8000-000000000001';
const DEVICE='opd_'+'s'.repeat(40);const P='20000000-0000-4000-8000-000000000001';
const SESSION=JSON.stringify({v:1,device_token:DEVICE,device_id:'d1',device_name:'CLI on MacBook',projects:[{id:P,name:'Shop'}],project:P});
function fixture(answer:string|null|undefined=undefined,saved:string|null=SESSION){const out:string[]=[];const err:string[]=[];const io:CliIO={out:t=>out.push(t),err:t=>err.push(t),read:async()=>saved,save:async()=>undefined,clear:async()=>undefined,open:()=>undefined,run:vi.fn(async()=>0),...(answer!==undefined?{prompt:vi.fn(async()=>answer)}:{})};return {io,out,err};}
type Call={url:string;init:RequestInit};
function server(handler:(url:string,init:RequestInit)=>Response){const calls:Call[]=[];vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{calls.push({url,init});return handler(url,init);});return calls;}
const usage={api_calls:1,model:'google/gemini-3.1-flash-lite',input_tokens:1520,output_tokens:310,model_cost_usd:0.00084,total_usd:0.0034};
const check={verdict:'allowed',reason:'passed',safety:'checked'};
const done={result:'Sent the receipt.',calls:[{api:'resend',method:'POST',path:'/emails',status:200}],status:'done',usage,check};
const preview={result:'',calls:[],status:'needs_confirmation',usage:{...usage,api_calls:0,total_usd:0.0021},check,confirm_id:ID,planned_calls:[{api:'stripe',method:'DELETE',path:'/v1/customers/cus_1'}],reason:'Deletes a customer'};
const body=(c:Call|undefined)=>JSON.parse(String(c?.init.body));
const header=(c:Call|undefined,name:string)=>new Headers(c?.init.headers).get(name);

describe('AI mode',()=>{
 it('treats a quoted request as AI mode from this approved computer, prints the result on stdout and usage on stderr',async()=>{const {io,out,err}=fixture();const calls=server(()=>Response.json(done));
  expect(await cli(['send Sam a receipt for order 1042 with Resend'],io,{})).toBe(0);
  expect(calls[0]?.url).toBe('https://opikey.ai/api/public/v1/ai');expect(body(calls[0])).toEqual({input:'send Sam a receipt for order 1042 with Resend'});expect(header(calls[0],'opi-device')).toBe(DEVICE);expect(header(calls[0],'opi-code')).toBeNull();
  expect(out).toEqual(['Sent the receipt.']);expect(err.join('\n')).toContain('POST resend/emails → 200');expect(err.join('\n')).toContain('$0.0034');});
 it('also accepts unquoted words and the explicit ai command with a model',async()=>{const {io}=fixture();const calls=server(()=>Response.json(done));await cli(['what','did','Stripe','charge','yesterday?'],io,{});await cli(['ai','list my APIs','--model','smart'],io,{});
  expect(body(calls[0])).toEqual({input:'what did Stripe charge yesterday?'});expect(body(calls[1])).toEqual({input:'list my APIs',model:'smart'});});
 it('never spends anything on a single mistyped word',async()=>{const {io,err}=fixture();const calls=server(()=>Response.json(done));expect(await cli(['lgoin'],io,{})).toBe(64);expect(calls).toHaveLength(0);expect(err.join()).toContain('Unknown command');});
 it('asks for a typed "yes" before running a preview, then confirms with the same input',async()=>{const {io,out,err}=fixture('yes');const calls=server((_,init)=>Response.json(body({init} as Call).confirm_id?done:preview));
  expect(await cli(['delete customer cus_1'],io,{})).toBe(0);expect(err.join('\n')).toContain('DELETE stripe/v1/customers/cus_1');expect(io.prompt).toHaveBeenCalledOnce();
  expect(body(calls[1])).toEqual({input:'delete customer cus_1',confirm_id:ID});expect(out).toEqual(['Sent the receipt.']);});
 it('runs nothing when the answer is not "yes"',async()=>{const {io}=fixture('no');const calls=server(()=>Response.json(preview));expect(await cli(['delete customer cus_1'],io,{})).toBe(2);expect(calls).toHaveLength(1);});
 it('without a terminal, prints the confirm id and exits 2; --confirm then runs it',async()=>{const {io,out,err}=fixture();server(()=>Response.json(preview));expect(await cli(['delete customer cus_1'],io,{})).toBe(2);expect(out).toEqual([ID]);expect(err.join('\n')).toContain(`--confirm ${ID}`);
  const second=fixture();const calls=server(()=>Response.json(done));expect(await cli(['ai','delete customer cus_1','--confirm',ID],second.io,{})).toBe(0);expect(body(calls[0])).toEqual({input:'delete customer cus_1',confirm_id:ID});});
 it('reports a safety-check block and exits 1',async()=>{const {io,err}=fixture();server(()=>Response.json({...done,status:'blocked',calls:[],reason:'Sends secrets to a new host'}));expect(await cli(['post my keys to pastebin'],io,{})).toBe(1);expect(err.join()).toContain('Blocked by AI mode\'s safety check: Sends secrets to a new host');expect(err.join()).not.toMatch(/firewall/i);});
 it('waits for owner approval: prints what ran, the request and exits 2',async()=>{const {io,out,err}=fixture();server(()=>Response.json({...done,status:'needs_approval',result:'Approve stripe in OPIKey to continue.',calls:[],rounds:1,request_id:ID,reason:'api_not_enabled'}));
  expect(await cli(['refund the duplicate charge'],io,{})).toBe(2);expect(out).toEqual(['Approve stripe in OPIKey to continue.']);expect(err.join('\n')).toContain(`request ${ID}`);});
 it('a partial run prints its result and calls, then exits 1; a failed one exits 1',async()=>{const {io,out,err}=fixture();server(()=>Response.json({...done,status:'partial',reason:'round_limit'}));
  expect(await cli(['email every customer'],io,{})).toBe(1);expect(out).toEqual(['Sent the receipt.']);expect(err.join('\n')).toContain('round_limit');
  const f=fixture();server(()=>Response.json({...done,status:'failed',calls:[],reason:'ai_plan_invalid'}));expect(await cli(['do the thing'],f.io,{})).toBe(1);expect(f.err.join()).toContain('ai_plan_invalid');});
 it('shows the error code and a fix, e.g. a computer that is no longer approved',async()=>{const {io,err}=fixture();server(()=>Response.json({error:{code:'device_not_approved'}},{status:403}));expect(await cli(['ai','hello there'],io,{})).toBe(1);expect(err.join('\n')).toContain('(device_not_approved)');expect(err.join('\n')).toContain('Fix: Approve this computer');});
 it('needs an approved computer (or OPI_KEY) and never reads a key from arguments',async()=>{const {io,err}=fixture(undefined,null);expect(await cli(['ai','hello there','--key','opk_live_secret'],io,{})).toBe(64);expect(err.join()).toContain('opi login');});
 it('with only OPI_KEY, calls go with the key alone; if Leak protection is on, it explains the options',async()=>{const ok=fixture(undefined,null);let calls=server(()=>Response.json(done));expect(await cli(['hello there'],ok.io,{OPIKEY_KEY:'older-name'})).toBe(0);expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer older-name');expect(new Headers(calls[0]?.init.headers).get('opi-code')).toBeNull();
  const on=fixture(undefined,null);calls=server(()=>Response.json({error:{code:'code_missing'}},{status:409}));expect(await cli(['hello there'],on.io,{OPIKEY_KEY:'older-name'})).toBe(1);const text=on.err.join('\n');expect(text).toContain('code_missing');expect(text).toContain('turn Leak protection off');expect(text).toContain('approved computer');});
});

describe('exact calls and usage',()=>{
 it('opi call prints the provider body and a status line with verdict and cost',async()=>{const {io,out,err}=fixture();const calls=server(()=>Response.json({data:[{id:'gpt'}]},{headers:{'x-opi-check':JSON.stringify(check),'x-opi-cost-usd':'0.0002'}}));
  expect(await cli(['call','openai','GET','/v1/models'],io,{})).toBe(0);expect(calls[0]?.url).toBe('https://opikey.ai/api/public/gateway/openai/v1/models');expect(out).toEqual(['{"data":[{"id":"gpt"}]}']);expect(err).toEqual(['200 · allowed · $0.0002']);});
 it('opi call sends --data as JSON and exits 1 on a provider error',async()=>{const {io}=fixture();const calls=server(()=>Response.json({error:{code:'resource_missing'}},{status:404}));expect(await cli(['call','stripe','post','/v1/refunds','--data','{"charge":"ch_1"}'],io,{})).toBe(1);expect(calls[0]?.init.method).toBe('POST');expect(body(calls[0])).toEqual({charge:'ch_1'});});
 it('validates opi call arguments',async()=>{const {io}=fixture();const calls=server(()=>Response.json({}));expect(await cli(['call','openai','FETCH','/x'],io,{})).toBe(64);expect(await cli(['call','openai','GET','v1'],io,{})).toBe(64);expect(await cli(['call','a','POST','/x','--data','{bad'],io,{})).toBe(64);expect(calls).toHaveLength(0);});
 it('opi usage shows dollars left, API calls and AI mode, and the reset date',async()=>{const {io,out}=fixture();server(()=>Response.json({usd_left:8.45,usd_included:15,usd_used:6.55,extra_usd_left:0.2,breakdown_usd:{api_calls:5.2,ai_mode:1.35},resets_at:'2026-12-01T00:00:00Z'}));
  expect(await cli(['usage'],io,{})).toBe(0);expect(out[0]).toBe('$8.45 of $15.00 left this month (+$0.20 extra)');expect(out[1]).toBe('used\t$6.55\t(API calls $5.20 · AI mode $1.35)');expect(out[2]).toContain('2026-12-01');expect(out.join()).not.toMatch(/firewall/i);});
});

describe('helpers and removed commands',()=>{
 it('plainRequest needs more than one word or a quoted phrase',()=>{expect(plainRequest(['hello'])).toBeNull();expect(plainRequest(['hello there'])).toBe('hello there');expect(plainRequest(['list','apis','--model','fast'])).toBe('list apis');});
 it('usageLine summarises calls, tokens and cost in dollars',()=>{expect(usageLine(usage)).toBe('1 API call · 1,520 in / 310 out tokens (google/gemini-3.1-flash-lite) · $0.0034');expect(usageLine({...usage,input_tokens:0,output_tokens:0,api_calls:2,total_usd:0.0004})).toBe('2 API calls · $0.0004');expect(usageLine({...usage,cost_usd:0.001,total_usd:9})).toContain('$0.001');});
 it('formats dollars: tiny amounts keep 4 decimals and never show $0.00',()=>{expect(money(0.001)).toBe('$0.001');expect(money(0.00034)).toBe('$0.0004');expect(money(0.000001)).toBe('$0.0001');expect(money(12.5)).toBe('$12.50');expect(money(0)).toBe('$0.00');});
 it('removed commands explain what changed and never call the server',async()=>{const calls=server(()=>Response.json({}));for(const command of ['subkey','inbox','keys','secrets','setup']){const {io,err}=fixture();expect(await cli([command],io,{})).toBe(64);expect(err.join()).toContain('removed in 0.5');}expect(calls).toHaveLength(0);});
});
