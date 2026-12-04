# @opikey/sdk

The SDK for OPIKey: one OPIKey for every key. Call any API in your Vault with one OPI Key, in plain language with AI mode or with exact calls. The real API keys never reach your code.

**Leak protection** (optional, turned on per app) makes the key two-factor: every call carries a fresh one-time code that your app writes to its own code list first. Before OPIKey answers, it rings your app's doorbell to confirm the code. A stolen OPI Key has no way to put codes on your list, so it does nothing, and OPIKey pauses it and emails you.

No telemetry. Node 20+, Deno (edge functions), Bun and Cloudflare Workers. The code list lives in any Postgres database you already have, reached by its connection URL; the only extra package is the `postgres` driver.

```bash
npm install @opikey/sdk postgres
```

## Set up in three steps

The fastest way is `npx -y @opikey/cli@latest init` in your app's folder, or the setup prompt in OPIKey for AI app builders (Lovable, Bolt, Base44, Replit, v0). By hand:

**1. Create the code list** (once, in your Postgres database). The SQL ships as `OPIKEY_CODES_SQL`:

```sql
create table if not exists public.opikey_codes (
  code_hash text primary key,
  purpose text not null default 'call' check (purpose in ('call','child','test')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.opikey_codes enable row level security; -- no policies: server only
create index if not exists opikey_codes_expires on public.opikey_codes(expires_at);
```

**2. Add the doorbell route** and the client. Both use the same code list: set `OPIKEY_DATABASE_URL` to your database's connection string.

```ts
// Next.js: app/api/opikey-doorbell/route.ts
import { createDoorbell } from '@opikey/sdk';
import { store } from '@/lib/opikey';
export const POST = createDoorbell({ store });

// lib/opikey.ts (server only)
import postgres from 'postgres';
import { OpiKey, postgresStore } from '@opikey/sdk';
export const store = postgresStore({ sql: postgres(process.env.OPIKEY_DATABASE_URL!, { prepare: false }) });
export const opi = new OpiKey({ store }); // reads OPI_KEY and OPIKEY_DOORBELL_URL
```

```ts
// Deno edge function (Lovable, Bolt and similar): opikey-doorbell/index.ts. Turn off the platform's login check for this one function.
import postgres from "npm:postgres@3";
import { createDoorbell, postgresStore } from "npm:@opikey/sdk@0.6";
const sql = postgres(Deno.env.get("OPIKEY_DATABASE_URL")!, { prepare: false });
Deno.serve(createDoorbell({ store: postgresStore({ sql }) }));
```

On plain Node you can skip the wiring: `createDoorbell()` and `new OpiKey()` use `OPIKEY_DATABASE_URL` (or `DATABASE_URL`) on their own. Express: `app.post('/opikey-doorbell', express.raw({ type: '*/*' }), doorbellExpress(createDoorbell({ store })))`, mounted before `express.json()` so the signed body arrives unchanged. Already using node-postgres? `postgresStore({ query: (text, params) => pool.query(text, params) })`.

**3. Deploy, set `OPIKEY_DOORBELL_URL`** to the doorbell's public https address, and make a call. The first call sends your doorbell to OPIKey and throws `OpiRingbackSetupError`; approve the doorbell in OPIKey → your project → OPI Key → Leak protection, and calls work from then on. `opi ringback test` checks it end to end.

```ts
const { response } = await opi.call('stripe', 'GET', '/v1/balance');
```

OPI Keys belong on servers and in agents. The constructor refuses to run in browser code.

## How a call works

1. The SDK makes a code (`opc_` + 43 characters) and **waits** until its sha256 is written to your code list, valid for 60 seconds. If the write fails, nothing is sent (`store_unavailable`).
2. It sends the call with your OPI Key and the code (`OPI-Code`).
3. OPIKey rings your doorbell, signed with Ed25519 (public keys at `https://opikey.ai/.well-known/opikey-ring-keys.json`). The doorbell checks the signature, finds and deletes the code in one step, and answers `mine`, `expired` or `unknown`.
4. Only on `mine` does OPIKey return the provider's answer. Reads ring while the provider works; writes ring first.

Every call gets a new code, and retries always use a new one. The SDK retries only when OPIKey says nothing was sent (`doorbell_unreachable` up to twice, `code_expired` once), and a network failure only for reads. A write is never sent twice.

If your code list is down, the doorbell answers 503, not `unknown`, so OPIKey refuses the call without pausing your key. Only a well-formed `unknown` pauses a key.

## Approved computers

On your laptop, in scripts and coding agents, there's no doorbell. Approve the computer once with `opi login` and run your app with `opi dev -- npm run dev`: the SDK then reads `OPI_DEVICE` and `OPI_PROJECT` and sends an approved-computer session instead of a code. No store needed.

```ts
new OpiKey({ device, project }); // what opi dev sets up for you
```

## AI mode

```ts
const r = await opi.ai('send Sam a receipt for order 1042 with Resend');
r.status;  // 'done' | 'partial' | 'failed' | 'needs_confirmation' | 'needs_approval' | 'blocked'
r.result;  // the answer
r.calls;   // [{ api, method, path, status }]
r.usage;   // { api_calls, model, input_tokens, output_tokens, model_cost_usd, cost_usd, … }
r.check;   // { verdict, reason, safety: 'checked' | 'skipped' | 'unchecked' }

if (r.status === 'needs_confirmation') {
  await opi.ai('send Sam a receipt for order 1042 with Resend', { confirmId: r.confirm_id });
}
```

AI mode checks its planned calls and their results for safety before acting; the check is part of AI mode's price. `blocked` means the safety check stopped it.

## Exact calls

```ts
const { response, status, check, usage, costUsd, ringback } = await opi.call({
  api: 'stripe', method: 'POST', path: '/v1/refunds', body: { charge: 'ch_123' },
});
await opi.call('openai', 'GET', '/v1/models');          // short form
await opi.batch([{ api: 'openai', path: '/v1/models' }, { api: 'stripe', path: '/v1/balance' }]); // up to 20, one ring
```

The provider's response comes back unchanged, including its own error responses. OPIKey's own errors throw. `ringback` is `"confirmed"` or `"device"`. `opi.fetch(api, path, init)` returns the raw `Response` and throws on any non-2xx.

## Sandbox keys

Give an agent sandbox (E2B, Daytona, OpenClaw…) its own short-lived key that still rings your app:

```ts
// In your app:
const { key, codes } = await opi.sandboxKey({ name: 'agent', apis: ['openai'], ttlMinutes: 60, codes: 200 });
// In the sandbox:
const child = new OpiKey({ key, codes }); // one code per call; OpiCodesExhaustedError when they run out
```

The codes are written to your code list, so OPIKey rings your doorbell for each sandbox call. Sandbox keys are read-only unless you pass `writes: true`, and last at most 24 hours.

## Leak protection helpers

```ts
await opi.ringback();         // { status: 'working' | 'waiting' | …, doorbells: [...] }
await opi.testRingback();     // { ok, steps: [reached, signature, saved, confirmed] }
await opi.registerDoorbell(); // send OPIKEY_DOORBELL_URL to OPIKey now
await opi.doctor();           // checks credentials, code list round trip, doorbell address, signing keys and status, with fixes
```

## Usage, this key and the Vault

```ts
await opi.usage();       // { usd_left, usd_included, usd_used, extra_usd_left, resets_at, breakdown_usd: { api_calls, ai_mode } }
await opi.whoami();      // { id, name, prefix, access, apis, ai_writes, expires_at, ringback, project }
await opi.listSecrets(); // names and metadata only, never values
await opi.importSecrets([{ name: 'OPENAI_API_KEY', value: '…', service: 'openai' }], { onConflict: 'skip' });
await opi.revokeThisKey();
```

## Errors

Every error extends `OpiError` (also exported as `OpiKeyError`), with a safe `code`, HTTP `status`, `details` (numbers and short identifiers only) and, for Leak protection errors, a plain `fix` and a `docs` link.

| Error | Codes | What to do |
|---|---|---|
| `OpiRingbackSetupError` | `ringback_not_set_up` | Deploy the doorbell, set `OPIKEY_DOORBELL_URL`, approve the doorbell in OPIKey |
| `OpiRingbackWaitingError` | `ringback_waiting` | Approve the doorbell in OPIKey → OPI Key → Leak protection |
| `OpiCodeError` | `code_missing`, `code_invalid`, `code_expired`, `code_reused` | Nothing was sent; retry (the SDK makes a new code) |
| `OpiRingbackRejectedError` | `ringback_rejected` | Your doorbell didn't know the code and the key was paused. Check `opi ringback test`, or rotate the key |
| `OpiDoorbellUnreachableError` | `doorbell_unreachable` | Nothing was sent or charged. Check the app is deployed |
| `OpiDeviceError` | `device_not_approved`, `device_invalid` | `opi login` |
| `OpiDoorbellUrlError` | `doorbell_url_missing`, `invalid_doorbell_url` | Set a public https `OPIKEY_DOORBELL_URL` |
| `OpiStoreError` | `store_missing`, `store_unavailable` | Pass `{ store }`; check the `opikey_codes` table |
| `OpiCodesExhaustedError` | `codes_exhausted` | Create a new sandbox key |
| `OpiKeyPausedError` | `key_paused` | Resume the key in OPIKey |
| `OpiAuthError` | 401 `invalid_key`, `missing_key` | |
| `OpiInsufficientCreditsError` | 402 | |
| `OpiApprovalRequiredError` | `approval_required`, `check_held` | `opi.waitForApproval(error.approvalId, { timeoutMs })` |
| `OpiSecurityBlockedError` | `security_blocked`, `safety_check_blocked` | Blocked by OPIKey's built-in rules or AI mode's safety check |
| `OpiConfirmationError`, `OpiFeaturePausedError`, `OpiBudgetExhaustedError`, `OpiRateLimitError`, `OpiAiUnavailableError`, `OpiEncryptionUnavailableError`, `OpiTimeoutError` | | |

Never log native fetch errors, request or response bodies, keys or codes. Base URLs require HTTPS, except `http://localhost` for development.

## New in 0.6 (breaking)

- **Leak protection.** Calls that reach a provider (`call`, `fetch`, `batch`, `ai`, `sandboxKey`) need a code store or an approved-computer session. With only an OPI Key (and no `OPIKEY_DATABASE_URL`) they throw `store_missing` before sending anything.
- New: `createDoorbell`, `doorbellExpress`, `postgresStore` (any Postgres, by connection URL), `databaseUrl`, `memoryStore`, `OPIKEY_CODES_SQL`, `batch`, `sandboxKey`, `ringback`, `testRingback`, `registerDoorbell`, `doctor`, `devices`, `removeDevice`, `mcp`, and the Leak protection error classes.
- `call(api, method, path, body)` short form; `CallResult.ringback`.
- AI Firewall is gone: `check` is `{ verdict, reason, safety }`, `usage().breakdown_usd` is `{ api_calls, ai_mode }`, and `whoami()` has `ringback` and `project` instead of `firewall_level`.
- Removed: `credits()`, the `*_credits` fields and `creditsCharged`. Use dollars (`costUsd`, `usage()`).
- Node 20+.
