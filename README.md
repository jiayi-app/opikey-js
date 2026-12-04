# OPIKey SDK and CLI

Official JavaScript/TypeScript tools for [OPIKey](https://opikey.ai): one OPIKey for every key. Put every API key in one Vault, then call any API with one OPI Key: directly, or in plain language with AI mode.

**Leak protection** (optional, turned on per app) makes the OPI Key two-factor. Every call carries a fresh one-time code that your app writes to its own code list; before answering, OPIKey rings your app's doorbell to confirm it. A stolen key does nothing, and OPIKey pauses it and emails you.

| Package | What it does |
|---|---|
| [`@opikey/sdk`](packages/sdk) | `opi.call()`, `opi.batch()`, `opi.ai()` with one-time codes; `createDoorbell()` for your app's doorbell route; `postgresStore` for the code list (any Postgres database, by connection URL); `opi.sandboxKey()` for agent sandboxes; `opi.doctor()`. |
| [`@opikey/cli`](packages/cli) | `opi login` (approves this computer), `opi init` (adds Leak protection to your app), `opi ringback`, `opi dev`, `opi "request"` (AI mode), `opi call`, `opi import` (moves your `.env` keys into your Vault), `opi mcp`. The binary is `opi`, also available as `opikey`. |

```bash
npm install @opikey/sdk
npm install --global @opikey/cli
```

Your app's server uses `OPI_KEY` with a code store and its doorbell. Your own computer uses `opi login` instead. Never put an OPI Key in browser or mobile code.

Documentation: https://opikey.ai/docs · Leak protection: https://opikey.ai/docs/ring-back

## Claude Code plugin

This repository is also a Claude Code plugin marketplace. The plugin teaches Claude Code to use the `opi` CLI with your Vault. In Claude Code, run:

```
/plugin install opikey --marketplace jiayi-app/opikey-js
```

On older Claude Code versions, add the marketplace first, then install:

```
/plugin marketplace add jiayi-app/opikey-js
/plugin install opikey@opikey
```

Then install the CLI and approve this computer: `npm install --global @opikey/cli` and `opi login`.

## Security

Releases are published from this repository by GitHub Actions using npm trusted publishing, with no stored npm tokens. Every release carries an npm provenance attestation linking it to the exact commit and workflow that built it. Releases require maintainer approval.

To report a vulnerability, email agent@opikey.ai. Please don't open a public issue.

## License

MIT
