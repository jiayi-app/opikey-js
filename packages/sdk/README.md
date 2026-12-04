# @opikey/sdk

The SDK for OPIKey: one key for every key. Call any API in your Vault with one OPI Key, in plain language with AI mode or with exact calls. The real API keys never reach your code.

No dependencies or telemetry. Node 20+, Deno, Bun and Cloudflare Workers.

```bash
npm install @opikey/sdk
```

## Use it

Set `OPI_KEY` on your server (never in browser or mobile code), then:

```ts
import { OpiKey } from '@opikey/sdk';
const opi = new OpiKey(); // reads OPI_KEY

const { response } = await opi.call('stripe', 'GET', '/v1/balance');
```

OPI Keys belong on servers and in agents. The constructor refuses to run in browser code.

## Approved computers

On your laptop, in scripts and in coding agents, approve the computer once with `opi login` instead of using a key. The CLI and MCP bridge then use that approval; in your own code, pass it as `new OpiKey({ device, project })` (or set `OPI_DEVICE` and `OPI_PROJECT`).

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
const { response, status, check, usage, costUsd } = await opi.call({
  api: 'stripe', method: 'POST', path: '/v1/refunds', body: { charge: 'ch_123' },
});
await opi.call('openai', 'GET', '/v1/models');          // short form
await opi.batch([{ api: 'openai', path: '/v1/models' }, { api: 'stripe', path: '/v1/balance' }]); // up to 20 at once
```

The provider's response comes back unchanged, including its own error responses. OPIKey's own errors throw. `opi.fetch(api, path, init)` returns the raw `Response` and throws on any non-2xx. Safe calls (GET, HEAD) are retried twice after a network failure; writes are never retried.

## Usage, this key and the Vault

```ts
await opi.usage();       // { usd_left, usd_included, usd_used, extra_usd_left, resets_at, breakdown_usd: { api_calls, ai_mode } }
await opi.whoami();      // { id, name, prefix, access, apis, ai_writes, expires_at, project }
await opi.listSecrets(); // names and metadata only, never values
await opi.importSecrets([{ name: 'OPENAI_API_KEY', value: '…', service: 'openai' }], { onConflict: 'skip' });
await opi.revokeThisKey();
```

## Errors

Every error extends `OpiError` (also exported as `OpiKeyError`), with a safe `code`, HTTP `status`, `details` (numbers and short identifiers only) and, for some errors, a plain `fix`.

| Error | Codes | What to do |
|---|---|---|
| `OpiDeviceError` | `device_not_approved`, `device_invalid` | `opi login` |
| `OpiKeyPausedError` | `key_paused` | Resume the key in OPIKey |
| `OpiAuthError` | 401 `invalid_key`, `missing_key` | |
| `OpiInsufficientCreditsError` | 402 | |
| `OpiApprovalRequiredError` | `approval_required`, `check_held` | `opi.waitForApproval(error.approvalId, { timeoutMs })` |
| `OpiSecurityBlockedError` | `security_blocked`, `safety_check_blocked` | Blocked by OPIKey's built-in rules or AI mode's safety check |
| `OpiConfirmationError`, `OpiFeaturePausedError`, `OpiBudgetExhaustedError`, `OpiRateLimitError`, `OpiAiUnavailableError`, `OpiEncryptionUnavailableError`, `OpiTimeoutError` | | |

Never log native fetch errors, request or response bodies or keys. Base URLs require HTTPS, except `http://localhost` for development.

## New in 0.6 (breaking)

- New: `batch` (up to 20 exact calls at once), `devices`, `removeDevice`, `mcp`, approved-computer sessions (`device`, `project`), and the `call(api, method, path, body)` short form.
- AI Firewall is gone: `check` is `{ verdict, reason, safety }`, `usage().breakdown_usd` is `{ api_calls, ai_mode }`, and `whoami()` has `project` instead of `firewall_level`.
- Removed: `credits()`, the `*_credits` fields and `creditsCharged`. Use dollars (`costUsd`, `usage()`).
- Node 20+.
