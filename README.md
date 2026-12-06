# OPIKey SDK and CLI

Official JavaScript/TypeScript tools for [OPIKey](https://opikey.ai): one OPI key for every API key. Store your API keys once, then use them all through one OPI key.

| Package | What it does |
|---|---|
| [`@opikey/sdk`](packages/sdk) | `opi.call()` through OPIKey with one OPI key. No dependencies. |
| [`@opikey/cli`](packages/cli) | `opi login`, `opi setup` (connects Claude Code or Cursor through MCP) and `opi call`. The binary is `opi`, also available as `opikey`. |

```bash
npm install @opikey/sdk
npm install --global @opikey/cli
```

Your app's server uses `OPI_KEY`. On your own computer, `opi login` saves a key. Never put an OPI key in browser or mobile code.

Assistants like Claude and ChatGPT connect to OPIKey's MCP server at `https://opikey.ai/mcp`.

Documentation: https://opikey.ai/docs

## Claude Code plugin

This repository is also a Claude Code plugin marketplace. The plugin teaches Claude Code to use your OPIKey API keys. In Claude Code, run:

```
/plugin install opikey --marketplace jiayi-app/opikey-js
```

On older Claude Code versions, add the marketplace first, then install:

```
/plugin marketplace add jiayi-app/opikey-js
/plugin install opikey@opikey
```

Then install the CLI and connect it: `npm install --global @opikey/cli`, `opi login`, then `opi setup claude-code`.

## Security

Releases are published from this repository by GitHub Actions using npm trusted publishing, with no stored npm tokens. Every release carries an npm provenance attestation linking it to the exact commit and workflow that built it. Releases require maintainer approval.

To report a vulnerability, email agent@opikey.ai. Please don't open a public issue.

## License

MIT
