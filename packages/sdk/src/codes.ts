/** One-time codes for Leak protection. Uses only Web Crypto, so it runs in Node 20+, Deno, Bun and Cloudflare Workers. */

/** A code: "opc_" + 43 base64url characters (32 random bytes). */
export const CODE_PATTERN=/^opc_[A-Za-z0-9_-]{43}$/;
/** How long a call code stays valid after it is written. */
export const CODE_TTL_MS=60_000;
/** Expired rows are kept this long so the doorbell can still say "expired" instead of "unknown". */
export const SWEEP_AFTER_MS=10*60_000;

export function base64url(bytes:Uint8Array){let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
export function fromBase64url(text:string){const pad=text.length%4?'='.repeat(4-text.length%4):'';const raw=atob(text.replace(/-/g,'+').replace(/_/g,'/')+pad);const out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);return out;}

/** A fresh, random one-time code. */
export function makeCode(){const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);return 'opc_'+base64url(bytes);}
export function isCode(value:unknown):value is string{return typeof value==='string'&&CODE_PATTERN.test(value);}
/** sha256 of the code, as lowercase hex. Only this hash is ever stored. */
export async function hashCode(code:string){const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code)));let hex='';for(const b of digest)hex+=b.toString(16).padStart(2,'0');return hex;}
