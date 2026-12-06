# @opikey/sdk

The SDK for OPIKey: one OPI key for every API key. Call any API key in your OPIKey account through one OPI key. The real API keys never reach your code.

No dependencies. Node 20+, Deno, Bun and Cloudflare Workers.

```bash
npm install @opikey/sdk
```

## Use it

Create an OPI key at https://opikey.ai, give it access to the API keys it needs, and set it as `OPI_KEY` on your server (never in browser or mobile code):

```ts
import { OpiKey } from '@opikey/sdk';
const opi = new OpiKey(); // reads OPI_KEY

const { response, status } = await opi.call({ api: 'openai', method: 'GET', path: '/v1/models' });
console.log(status, await response.json());
```

`api` is the name of the API key in your OPIKey account. `path` is the path on that API. OPIKey adds the real key and forwards the request to `https://opikey.ai/v1/<api>/<path>`.

- `call(api, method, path, body)` also works.
- OPIKey's own errors (unknown or revoked key, no access, limits, balance) throw a typed `OpiError` with a stable `code`. The provider's own responses, including its errors, come back unchanged.
- `fetch(api, path, init)` returns the raw `Response`, like `fetch`.

## Approvals

If the OPI key requires approval for a call, `call()` returns status `202` with `approvalId`. Approve it at https://opikey.ai/approvals, or wait in code:

```ts
const r = await opi.call('stripe', 'POST', '/v1/refunds', { charge: 'ch_123' });
if (r.approvalId) await opi.waitForApproval(r.approvalId, { timeoutMs: 120_000 });
```

## License

MIT
