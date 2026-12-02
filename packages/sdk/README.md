# @opikey/sdk

The SDK for OPIKey, the AI-native API Gateway. One OPI Key for every API in your Vault: ask in plain language with AI mode, or make exact calls. The real API keys never reach your code, and the AI Firewall checks every request and response.

No runtime dependencies or telemetry. Node 18+, Bun, Deno and edge fetch runtimes.

```bash
npm install @opikey/sdk
```

```ts
import { OpiKey } from '@opikey/sdk';
const opi = new OpiKey(); // reads OPI_KEY; or new OpiKey({ key })
```

OPI Keys belong on servers and in agents. The constructor refuses to run in browser code unless you pass `allowBrowser: true` for a key that allows your site's origin.

## AI mode

Ask for what you need. OPIKey's AI picks the right APIs this key may use, makes the calls and returns the result.

```ts
const r = await opi.ai('send Sam a receipt for order 1042 with Resend');
r.status;  // 'done' | 'partial' | 'failed' | 'needs_confirmation' | 'needs_approval' | 'blocked'
r.result;  // the answer
r.calls;   // [{ api, method, path, status }]
r.usage;   // { api_calls, model, input_tokens, output_tokens, model_cost_usd, cost_usd, … } (cost_usd = what it cost you, in dollars)
r.check;   // the AI Firewall's verdict
r.rounds;  // planning rounds used: each round reads the previous round's results

// Risky writes (deletes, mass sends, payments…) come back as a preview first:
if (r.status === 'needs_confirmation') {
  console.log(r.reason, r.planned_calls);
  await opi.ai('send Sam a receipt for order 1042 with Resend', { confirmId: r.confirm_id });
}
```

`confirm_id` works once, for the same input, within 15 minutes. `needs_approval` means the owner must approve something in OPIKey first (`r.request_id`); send the same input again once they have. `partial` means some calls ran before a limit or failure stopped it (`r.reason` says which). Use `{ model: 'smart' }` for harder requests: it costs much more per request than the default `fast` model.

## Exact calls

```ts
const { response, check, usage, costUsd } = await opi.call({
  api: 'stripe', method: 'POST', path: '/v1/refunds', body: { charge: 'ch_123' },
});
```

`api` is the name of the API in your Vault. The provider's response comes back unchanged, including its own error responses. OPIKey errors (balance, key limits, the AI Firewall) throw. `costUsd` is what the call cost in dollars. `opi.fetch(api, path, init)` returns the raw `Response` and throws on any non-2xx.

## Usage

```ts
await opi.usage();
// { usd_left, usd_included, usd_used, extra_usd_left, resets_at,
//   breakdown_usd: { api_calls, ai_mode, ai_firewall }, … }
```

## This key

```ts
await opi.whoami();        // { id, name, prefix, access, apis, firewall_level, ai_writes, expires_at }
await opi.revokeThisKey(); // revoke the key in use; it stops working immediately
```

A key can revoke only itself. It can't create keys, change billing or manage your account; those stay in the dashboard.

## Import API keys into the Vault

```ts
const result = await opi.importSecrets(
  [{ name: 'OPENAI_API_KEY', value: process.env.OPENAI_API_KEY!, service: 'openai' }],
  { onConflict: 'skip' }, // or 'replace'
);
// { imported: [{ name, service, gateway_ready }], skipped: [{ name, reason: 'exists' | 'invalid' | 'not_allowed' }] }
```

Up to 200 per call. Names use letters, numbers, `_`, `.` and `-` (64 characters at most). The key needs the "Can add APIs to the Vault" permission; otherwise it throws `vault_write_not_allowed`. Values are sent once over HTTPS and never returned. From the terminal, `opi import` does this for a whole `.env` file.

## The APIs this key can use

```ts
const apis = await opi.listSecrets(); // names and metadata only, never values
```

## Errors

Every error extends `OpiError` (also exported as `OpiKeyError`), with a safe `code`, HTTP `status` and `details` (numbers and short identifiers only, never response content).

| Error | When |
|---|---|
| `OpiAuthError` | 401 `invalid_key`: missing, wrong or revoked OPI Key |
| `OpiInsufficientCreditsError` (also `InsufficientCreditsError`) | 402 `insufficient_credits` |
| `OpiForbiddenError` | 403, including `browser_origin_blocked` |
| `OpiApprovalRequiredError` | 403 `approval_required` / `check_held`: the owner must approve. Wait with `opi.waitForApproval(error.approvalId, { timeoutMs })` |
| `OpiSecurityBlockedError` | 403 `security_blocked`: blocked by the AI Firewall |
| `OpiConfirmationError` | 409 `confirmation_invalid`: the confirm_id is unknown, used, expired or for another input |
| `OpiFeaturePausedError` | 410 `feature_paused` |
| `OpiBudgetExhaustedError` | 429 `call_limit_reached`: this key's own limit is used up |
| `OpiRateLimitError` | 429 `rate_limited` |
| `OpiAiUnavailableError` | 503 `ai_mode_unavailable`: nothing was charged |
| `OpiEncryptionUnavailableError` | Encryption is temporarily unavailable |
| `OpiTimeoutError` | A wait timed out |

Never log native fetch errors, request or response bodies, or credentials. Base URLs require HTTPS, except `http://localhost` for development.

## New in 0.5.1

- The key variable is now `OPI_KEY`. `OPIKEY_KEY` and `OPIKEY` still work.
- Costs are in dollars: `usage.cost_usd`, `call().costUsd` and the `*_usd` fields of `opi.usage()`. The older credit fields still come back (1 credit = $0.0001) and are deprecated.

## Upgrading from 0.4

- **Removed: `loadSecrets()`, `envEntries()` and `toEnvName()`.** OPIKey no longer hands secret values to your code. Call the API through the gateway with `opi.call()` or `opi.ai()` instead.
- AI mode can now return `partial`, `failed` and `needs_approval`, plus `rounds` and `request_id`.

## Upgrading from 0.3

- `Opi` is now `OpiKey`. `Opi` still works as an alias.
- The key is read from `OPIKEY_KEY`. `OPIKEY` still works.
- `opi.ai.run()` / `runAndWait()` are replaced by `opi.ai(input)`.
- Removed with the features they used: `opi.keys` (sub-keys) and `opi.inbox`.
- `opi.credits()` is deprecated. Use `opi.usage()`.

Publish only through the pinned GitHub OIDC workflow; no npm token belongs in this repository.
