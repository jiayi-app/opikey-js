# @opikey/cli

The command line for OPIKey: one OPI key for every API key. Node 20+.

```bash
npm install --global @opikey/cli
opi login     # paste an OPI key from https://opikey.ai (hidden, never printed)
opi setup     # connect Claude Code or Cursor
```

The binary is `opi`, also available as `opikey`.

## Commands

| Command | What it does |
|---|---|
| `opi login` | Saves an OPI key on this computer, in your OS keychain (or `~/.config/opikey/credentials`, mode 0600). The key is checked with OPIKey first. |
| `opi logout` | Removes the saved key from this computer. |
| `opi setup claude-code` | Adds OPIKey's MCP server to Claude Code. |
| `opi setup cursor` | Adds OPIKey's MCP server to `~/.cursor/mcp.json`. |
| `opi setup other` | Prints an MCP config to paste into any other tool. |
| `opi call API METHOD PATH [--data JSON]` | One call through OPIKey, e.g. `opi call openai GET /v1/models`. |

Without `opi login`, the CLI uses the `OPI_KEY` environment variable. Keys are never read from arguments or printed.

Assistants like Claude and ChatGPT don't need the CLI: add `https://opikey.ai/mcp` as a custom connector and sign in.

## License

MIT
