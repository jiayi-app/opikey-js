/**
 * Code stores: where your app writes one-time codes and where your doorbell checks them.
 * The app and the doorbell must use the SAME store: the same opikey_codes table in the same Postgres database.
 */
import {OpiStoreError} from './errors.js';

export type CodePurpose='call'|'child'|'test';
/** What the doorbell found: "mine" (there, not expired), "expired" (there, too old) or "unknown" (never written, or already used). */
export type TakeResult='mine'|'expired'|'unknown';
export type CodeEntry={hash:string;expiresAt:Date;purpose:CodePurpose};
export interface CodeStore{
 /** Write code hashes. Must finish before the call is sent. */
 put(entries:CodeEntry[]):Promise<void>;
 /** Find a code hash and delete it in ONE atomic step, so two rings can never both get "mine". */
 take(hash:string):Promise<TakeResult>;
 /** Delete rows that expired before `before`. */
 sweep?(before:Date):Promise<void>;
 /** "memory" stores only work when the app and the doorbell run in the same long-running process. */
 readonly kind:'memory'|'postgres'|'custom';
}

/** The table every store uses. Create it once (opi init does this for you). Server access only: no RLS policies. */
export const OPIKEY_CODES_SQL=`create table if not exists public.opikey_codes (
  code_hash text primary key,
  purpose text not null default 'call' check (purpose in ('call','child','test')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.opikey_codes enable row level security; -- no policies: server only
create index if not exists opikey_codes_expires on public.opikey_codes(expires_at);
`;

const TABLE=/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
function table(name:string){if(!TABLE.test(name))throw new OpiStoreError('store_unavailable',0,'Invalid code table name.');return name;}
function fail(cause:unknown):never{const e=new OpiStoreError('store_unavailable',0,'Couldn\'t use the code list (opikey_codes).');(e as {cause?:unknown}).cause=cause;throw e;}
const result=(expiresAt:unknown,now:number):TakeResult=>{const t=expiresAt instanceof Date?expiresAt.getTime():Date.parse(String(expiresAt));return Number.isFinite(t)&&t>now?'mine':'expired';};

/** In-memory store, for tests and for one long-running server that runs both your app and the doorbell. Never for serverless. */
export function memoryStore():CodeStore{
 const rows=new Map<string,number>();
 return {kind:'memory',
  async put(entries){for(const e of entries)rows.set(e.hash,e.expiresAt.getTime());},
  async take(hash){const exp=rows.get(hash);if(exp===undefined)return 'unknown';rows.delete(hash);return exp>Date.now()?'mine':'expired';},
  async sweep(before){for(const [h,exp]of rows)if(exp<before.getTime())rows.delete(h);},
 };
}

type QueryResult={rows:Record<string,unknown>[]}|Record<string,unknown>[];
type Query=(text:string,params:unknown[])=>Promise<QueryResult>;
/** A postgres.js client (`postgres(url)`), or anything with the same `unsafe(text, params)` method. */
type SqlClient={unsafe:(text:string,params:never[])=>PromiseLike<unknown>};
type Env=Record<string,string|undefined>;
const env=():Env=>(globalThis as {process?:{env?:Env}}).process?.env??(()=>{try{return (globalThis as {Deno?:{env?:{toObject?:()=>Env}}}).Deno?.env?.toObject?.()??{};}catch{return {};}})();
/** Names hosting platforms use for the app's own database address, in the order the SDK checks them. */
export const DATABASE_URL_NAMES=['OPIKEY_DATABASE_URL','DATABASE_URL','POSTGRES_URL','SUPABASE_DB_URL'] as const;
/** The app's database address: the first of DATABASE_URL_NAMES that is set (OPIKEY_DATABASE_URL wins). The SDK only reads it. */
export function databaseUrl(){const e=env();for(const name of DATABASE_URL_NAMES)if(e[name])return e[name]!;return '';}
async function loadPostgres(url:string):Promise<Query>{
 // postgres.js is an optional peer dependency: `npm install postgres` (Deno: imported as npm:postgres).
 let mod:{default?:unknown}|undefined;
 for(const name of ['postgres','npm:postgres@3']){try{mod=await import(/* @vite-ignore */ name as string) as {default?:unknown};break;}catch{/* Try the next way of loading it. */}}
 const make=(mod?.default??mod) as ((url:string,options?:object)=>SqlClient)|undefined;
 if(typeof make!=='function')throw new OpiStoreError('store_unavailable',0,'Install the database driver: npm install postgres (or pass { query } or { sql }).');
 const sql=make(url,{max:3,idle_timeout:20,prepare:false});
 return async(text,params)=>await sql.unsafe(text,params as never[]) as QueryResult;
}
/**
 * The code list in any Postgres database. Pick one way to connect:
 * - nothing: uses OPIKEY_DATABASE_URL (or DATABASE_URL) with the postgres.js driver (`npm install postgres`)
 * - `{ url }`: the same, with this address
 * - `{ sql }`: your own postgres.js client, e.g. `postgresStore({ sql: postgres(url) })`
 * - `{ query }`: any driver, e.g. node-postgres: `postgresStore({ query: (t, p) => pool.query(t, p) })`
 */
export function postgresStore(options:{url?:string;sql?:SqlClient;query?:Query;table?:string}={}):CodeStore{
 const t=table(options.table??'public.opikey_codes');const rowsOf=(r:QueryResult)=>Array.isArray(r)?r:r.rows;
 let ready:Promise<Query>|null=null;
 const run:Query=async(text,params)=>{
  if(options.query)return options.query(text,params);
  if(options.sql)return await options.sql.unsafe(text,params as never[]) as QueryResult;
  const url=options.url??databaseUrl();if(!url)throw new OpiStoreError('store_missing',0,'Set OPIKEY_DATABASE_URL to your Postgres connection string, or pass { url }, { sql } or { query }.');
  ready??=loadPostgres(url);ready.catch(()=>{ready=null;});return (await ready)(text,params);
 };
 return {kind:'postgres',
  async put(entries){if(!entries.length)return;const params:unknown[]=[];const values=entries.map((e,i)=>{params.push(e.hash,e.purpose,e.expiresAt.toISOString());return `($${i*3+1},$${i*3+2},$${i*3+3})`;});
   try{await run(`insert into ${t} (code_hash,purpose,expires_at) values ${values.join(',')}`,params);}catch(e){if(e instanceof OpiStoreError)throw e;fail(e);}},
  async take(hash){let r:QueryResult;try{r=await run(`delete from ${t} where code_hash=$1 returning expires_at`,[hash]);}catch(e){if(e instanceof OpiStoreError)throw e;fail(e);}const row=rowsOf(r)[0];return row?result(row['expires_at'],Date.now()):'unknown';},
  async sweep(before){try{await run(`delete from ${t} where expires_at < $1`,[before.toISOString()]);}catch{/* Best effort. */}},
 };
}
