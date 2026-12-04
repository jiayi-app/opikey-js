/** `opi init`: adds Leak protection to an app. Pure planning here (no file or network access); core.ts writes the files. */
import {OPIKEY_CODES_SQL} from '@opikey/sdk';
import {looksLikeProviderSecret} from './envfile.js';

export type Stack='edge-functions'|'next'|'express'|'cloudflare'|'unknown';
/** The code list is always a table in a Postgres database, reached with a plain connection URL (OPIKEY_DATABASE_URL). */
export type Store='postgres';
export type PlannedFile={path:string;text:string;append?:boolean};
export type InitPlan={stack:Stack;store:Store;files:PlannedFile[];install:string[];doorbellUrl:string;env:{name:string;hint:string}[];steps:string[];notes:string[]};
export type Project={packageJson:Record<string,unknown>|null;has:(path:string)=>boolean;read:(path:string)=>string|null};

export const DOORBELL_ROUTE='opikey-doorbell';
export const SDK_RANGE='^0.6.0';
const deps=(pkg:Record<string,unknown>|null)=>({...(pkg?.['dependencies']as Record<string,string>|undefined),...(pkg?.['devDependencies']as Record<string,string>|undefined)});

/** Which kind of app this is. Apps built in Lovable, Bolt and similar keep their server code as Deno edge functions under supabase/functions. */
export function detectStack(p:Project):Stack{
 const d=deps(p.packageJson);
 if(d['next'])return 'next';
 if(p.has('supabase/config.toml'))return 'edge-functions';
 if(d['express'])return 'express';
 if(p.has('wrangler.toml')||p.has('wrangler.jsonc')||p.has('wrangler.json'))return 'cloudflare';
 return 'unknown';
}
/** The project id in the edge-functions config, used only to fill in the doorbell's public URL. */
export function edgeProjectRef(config:string|null){const m=/^\s*project_id\s*=\s*"([a-z0-9]{20})"\s*$/m.exec(config??'');return m?.[1]??null;}

const HEADER='// OPIKey doorbell: OPIKey rings this route to confirm each call made with your OPI Key. Keep it public (no login): OPIKey signs every ring.\n';
const DB_ENV='OPIKEY_DATABASE_URL';
export const EDGE_DOORBELL=`${HEADER}import postgres from "npm:postgres@3";
import { createDoorbell, postgresStore } from "npm:@opikey/sdk@0.6";
const sql = postgres(Deno.env.get("${DB_ENV}")!, { prepare: false });
Deno.serve(createDoorbell({ store: postgresStore({ sql }) }));
`;
const adoptLine=(adopt:string[])=>adopt.length?`, adopt: [${adopt.map(a=>JSON.stringify(a)).join(', ')}]`:'';
/** The edge-functions client. `adopt` lists provider keys the app used before: the app moves them into your Vault on its next start. */
export function edgeHelper(adopt:string[]=[]){return `// OPIKey client for your edge functions. Use it for every API call, e.g. await opi.call("stripe", "GET", "/v1/balance").
import postgres from "npm:postgres@3";
import { OpiKey, postgresStore, databaseUrl } from "npm:@opikey/sdk@0.6";
const sql = postgres(databaseUrl(), { prepare: false });
export const opi = new OpiKey({ store: postgresStore({ sql })${adoptLine(adopt)} });
`;}
export const EDGE_HELPER=edgeHelper();
function nodeHelper(ts:boolean,adopt:string[]=[]){
 return `// OPIKey client. Server-side only. Use it for every API call, e.g. await opi.call("stripe", "GET", "/v1/balance").
import postgres from "postgres";
import { OpiKey, postgresStore, databaseUrl } from "@opikey/sdk";
const sql = postgres(databaseUrl(), { prepare: false });
export const store = postgresStore({ sql });
export const opi = new OpiKey({ store${adoptLine(adopt)} });
`;
}
const DB_HINT='your Postgres connection string (the database that holds the opikey_codes table)';
const rel=(from:string,to:string)=>{const a=from.split('/').slice(0,-1);const b=to.split('/');let i=0;while(i<a.length&&a[i]===b[i])i++;const up=a.slice(i).map(()=>'..');const out=[...up,...b.slice(i)].join('/');return out.startsWith('.')?out:'./'+out;};

/** Everything `opi init` will add for this app. Existing files are never overwritten (core.ts checks). */
export function planInit(p:Project,options:{timestamp:string;adopt?:string[]}):InitPlan{
 const adopt=options.adopt??[];
 const stack=detectStack(p);const store:Store='postgres';const files:PlannedFile[]=[];const install:string[]=[];const env:{name:string;hint:string}[]=[];const steps:string[]=[];const notes:string[]=[];let doorbellUrl='';
 const ts=p.has('tsconfig.json');const ext=ts?'ts':'js';const d=deps(p.packageJson);
 const key={name:'OPI_KEY',hint:'your project\'s OPI Key (OPIKey → Integrations can install it)'};const db={name:DB_ENV,hint:DB_HINT};
 if(stack==='edge-functions'){
  files.push({path:`supabase/functions/${DOORBELL_ROUTE}/index.ts`,text:EDGE_DOORBELL},{path:'supabase/functions/_shared/opikey.ts',text:edgeHelper(adopt)},{path:`supabase/migrations/${options.timestamp}_opikey_codes.sql`,text:OPIKEY_CODES_SQL});
  const config=p.read('supabase/config.toml')??'';
  if(!config.includes(`[functions.${DOORBELL_ROUTE}]`))files.push({path:'supabase/config.toml',text:`\n[functions.${DOORBELL_ROUTE}]\n# OPIKey signs every ring; the doorbell must not require a login.\nverify_jwt = false\n`,append:true});
  const ref=edgeProjectRef(config);doorbellUrl=`https://${ref??'<project-ref>'}.supabase.co/functions/v1/${DOORBELL_ROUTE}`;
  env.push({name:'OPIKEY_DOORBELL_URL',hint:doorbellUrl},db,key);
  steps.push('Create the opikey_codes table: apply the new migration (or run its SQL once in your database)',`Set ${DB_ENV} and OPIKEY_DOORBELL_URL=${doorbellUrl} as server secrets`,`Deploy the ${DOORBELL_ROUTE} function with login checks off (it's already in config.toml)`);
 }else if(stack==='next'){
  const base=p.has('src/app')||p.has('src/app/layout.tsx')||p.has('src/app/layout.jsx')||p.has('src/app/layout.js')?'src/':'';
  const helper=`${base}lib/opikey.${ext}`;const route=`${base}app/api/${DOORBELL_ROUTE}/route.${ext}`;
  files.push({path:helper,text:nodeHelper(ts,adopt)},{path:route,text:`${HEADER}import { createDoorbell } from "@opikey/sdk";\nimport { store } from "${rel(route,helper).replace(/\.(ts|js)$/,'')}";\nexport const runtime = "nodejs";\nexport const dynamic = "force-dynamic";\nexport const POST = createDoorbell({ store });\n`},{path:'opikey/opikey_codes.sql',text:OPIKEY_CODES_SQL});
  doorbellUrl=`https://<your-domain>/api/${DOORBELL_ROUTE}`;env.push({name:'OPIKEY_DOORBELL_URL',hint:doorbellUrl},db,key);
  steps.push('Run opikey/opikey_codes.sql once in your database','Deploy',`Set ${DB_ENV} and OPIKEY_DOORBELL_URL=${doorbellUrl} in your hosting provider's environment settings`);
 }else if(stack==='express'){
  const helper=`opikey.${ext}`;
  files.push({path:helper,text:nodeHelper(ts,adopt)+`import { createDoorbell, doorbellExpress } from "@opikey/sdk";\n/** Mount BEFORE express.json(): app.post("/${DOORBELL_ROUTE}", express.raw({ type: "*/*" }), doorbell); */\nexport const doorbell = doorbellExpress(createDoorbell({ store }));\n`},{path:'opikey/opikey_codes.sql',text:OPIKEY_CODES_SQL});
  doorbellUrl=`https://<your-domain>/${DOORBELL_ROUTE}`;env.push({name:'OPIKEY_DOORBELL_URL',hint:doorbellUrl},db,key);
  steps.push(`Add to your server, before app.use(express.json()): app.post("/${DOORBELL_ROUTE}", express.raw({ type: "*/*" }), doorbell) (import { doorbell } from "./opikey.${ext==='ts'?'js':ext}")`,'Run opikey/opikey_codes.sql once in your database','Deploy',`Set ${DB_ENV} and OPIKEY_DOORBELL_URL=${doorbellUrl}`);
 }else{
  files.push({path:'opikey/opikey_codes.sql',text:OPIKEY_CODES_SQL});
  doorbellUrl=`https://<your-domain>/${DOORBELL_ROUTE}`;env.push({name:'OPIKEY_DOORBELL_URL',hint:doorbellUrl},db,key);
  steps.push(stack==='cloudflare'?'Add a route that serves createDoorbell({ store: postgresStore({ sql }) }) (Workers: connect Postgres through Hyperdrive). See opikey.ai/docs/doorbell-setup':`Add a POST route at /${DOORBELL_ROUTE} that serves createDoorbell() from @opikey/sdk (it reads ${DB_ENV}). See opikey.ai/docs/doorbell-setup`,'Run opikey/opikey_codes.sql once in your database','Deploy',`Set ${DB_ENV} and OPIKEY_DOORBELL_URL=${doorbellUrl}`);
  notes.push(stack==='cloudflare'?'Cloudflare Workers detected: the doorbell needs a Postgres code list reachable from the Worker.':'Couldn\'t tell which framework this app uses, so only the SQL was added.');
 }
 if(stack!=='edge-functions'){if(!d['@opikey/sdk'])install.push(`@opikey/sdk@${SDK_RANGE}`);if(!d['postgres'])install.push('postgres');}
 steps.push('Your app\'s first call sends the doorbell to OPIKey: approve it in OPIKey → your project → OPI Key → Leak protection','opi ringback test');
 return {stack,store,files,install,doorbellUrl,env,steps,notes};
}

const CODE_FILE=/\.(m?[jt]sx?|cjs)$/;
const ENV_READ=/process\.env\.([A-Z][A-Z0-9_]*)|process\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]|Deno\.env\.get\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)|import\.meta\.env\.([A-Z][A-Z0-9_]*)/g;
/** Places where code reads a provider API key from env. These calls should move to opi.call(...). */
export function findProviderKeyReads(files:{path:string;text:string}[]){
 const out:{file:string;line:number;name:string}[]=[];
 for(const f of files){if(!CODE_FILE.test(f.path)||f.path.includes('opikey'))continue;const lines=f.text.split(/\r?\n/);
  lines.forEach((line,i)=>{for(const m of line.matchAll(ENV_READ)){const name=m[1]??m[2]??m[3]??m[4]??'';if(name&&looksLikeProviderSecret(name))out.push({file:f.path,line:i+1,name});}});
  if(out.length>=200)break;}
 return out;
}
