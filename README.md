# OPIKey SDK and CLI

Official JavaScript/TypeScript tools for [OPIKey](https://opikey.ai), the AI-native API Gateway. Put every API key in one Vault, then call any API with one OPI Key: directly, or in plain language with AI mode. The AI Firewall checks every request and response.

| Package | What it does |
|---|---|
| [`@opikey/sdk`](packages/sdk) | `opi.ai()` for plain-language requests, `opi.call()` for exact calls, `opi.usage()` for credits, `opi.whoami()` and `opi.importSecrets()`. |
| [`@opikey/cli`](packages/cli) | `opi login` (creates a revocable OPI Key for this computer), `opi "request"` (AI mode), `opi call`, `opi apis`, `opi usage` and `opi import` (moves the keys in your `.env` files into your Vault). The binary is `opi`, also available as `opikey`. |

```bash
npm install @opikey/sdk
npm install --global @opikey/cli
```

Everything authenticates with an OPI Key: from `opi login` in the CLI, or the `OPI_KEY` environment variable (the older `OPIKEY_KEY` still works). Never put an OPI Key in browser code.

Documentation: https://opikey.ai/docs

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

Then install the CLI and sign in: `npm install --global @opikey/cli` and `opi login`.

## Security

Releases are published from this repository by GitHub Actions using npm trusted publishing, with no stored npm tokens. Every release carries an npm provenance attestation linking it to the exact commit and workflow that built it. Releases require maintainer approval.

To report a vulnerability, email agent@opikey.ai. Please don't open a public issue.

## License

MIT
