# @opikey/cli

The command line for OPIKey: one key for every key. Approve this computer, ask any API in plain language, make exact calls and move your API keys into your Vault. Node 20+.

```bash
npm install --global @opikey/cli
opi login              # approve this computer for your OPI keys (browser + authenticator)
opi "what APIs can I use?"
```

The binary is `opi`, also available as `opikey`. Every command also works with `npx -y @opikey/cli@latest …`.

## Sign in: approve this computer

- `opi login` opens your browser with the code filled in. Check the code, choose which OPI keys this computer may use, and approve with your authenticator. **No new OPI key is created**, so it doesn't use one up on your plan. The approval is saved in your OS keychain and never printed. If the keychain is unavailable, the CLI warns and uses `~/.config/opikey/credentials` with mode 0600.
- `opi key [NAME]` lists your OPI keys or sets the default. Any command also takes `--key NAME` (or `OPI_PROJECT`).
- `opi logout` removes this computer's approval. `opi devices` lists approved computers; `opi devices remove ID` removes one.
- `opi whoami` shows the OPI key, where the identity comes from and its APIs.

If this computer isn't approved, the CLI falls back to `OPI_KEY` (the older `OPIKEY_KEY` and `OPIKEY` also work).

## Commands

| Command | What it does |
|---|---|
| `opi "send Sam a receipt for order 1042 with Resend"` | **AI mode.** OPIKey checks the plan for safety, makes the calls and prints the result on stdout. The calls and their cost go to stderr. |
| `opi ai "REQUEST" [--model fast\|smart] [--confirm ID]` | The same, explicitly. `smart` costs much more per request. |
| `opi call API METHOD PATH [--data JSON]` | Exact call, e.g. `opi call openai GET /v1/models`. Prints the provider's body and a status line with the check and the cost. |
| `opi apis` | The APIs this OPI key can use (names only). |
| `opi usage` | This month's usage in dollars: left, used (API calls and AI mode) and the reset date. |
| `opi import [FILE] [--dry-run] [--json] [--yes] [--remove] [--replace] [--all]` | Brings the API keys in your `.env` files into your Vault. See below. |
| `opi mcp [--config]` | MCP bridge (stdio) for Claude Desktop, Cursor and Claude Code, using this computer's approval. `--config` prints the client config; Claude Code: `claude mcp add opikey -- npx -y @opikey/cli@latest mcp`. |
| `opi skill install --agent claude-code\|codex\|openclaw\|hermes\|agents` | Teaches an AI agent to use OPIKey. `opi skill show` prints the skill. |
| `opi prompt` | Prints the getting-started instructions for AI coding agents. |

**Previews before risky writes.** When AI mode wants to delete, send to many people, pay or change permissions, it shows the planned calls first. On a terminal it asks you to type `yes`; without one it prints the confirm id and exits 2. Run the same request again with `--confirm ID` (works once, within 15 minutes).

A single unknown word (a typo) is never sent to AI mode, so a mistyped command costs nothing. Quote your request.

**Errors say how to fix them.** OPIKey errors print the code and a `Fix:` line, e.g. `device_not_approved` → run `opi login`.

Exit codes: 0 success, 1 request failed, blocked or only partly done, 2 waiting for your confirmation or approval, 64 usage error, 130 stopped.

## Bring your API keys over: `opi import`

Without a file, `opi import` checks `.env`, `.env.local`, `.env.development`, `.env.production`, `supabase/functions/.env` and `.dev.vars`. It lists names, services and files, never values, and sends nothing until you type `yes` (or pass `--yes`). If this computer isn't approved yet, it approves it first: the approval page lists the key names, and approving there is the go-ahead.

```bash
opi import --dry-run --json   # names, files and warnings only; no sign-in, nothing sent
opi import --yes --json       # import, with a machine-readable report for agents
opi import --yes --remove     # after a test call through OPIKey works: delete the moved lines
```

- It skips settings (`NODE_ENV`, `PORT`, booleans, numbers), public variables (`NEXT_PUBLIC_`, `VITE_`…) and OPIKey's own settings. `--all` includes everything that isn't public.
- A real secret in a public variable is already shipped to browsers: it's flagged so you rotate it, not imported.
- One name with different values in two files is a conflict: never imported, exit 1. Choose the file.
- Keys already in your Vault are kept; `--replace` overwrites them. `--remove` deletes moved lines and leaves one comment.

Importing doesn't un-leak a key: rotate any key that was ever committed, shared or put in a frontend variable.

## New in 0.8 (breaking)

- **`opi login` approves this computer for your OPI keys instead of creating a new key.** Run it again after upgrading; a key saved by an older CLI is ignored. New: `opi key`, `opi devices`, `opi mcp`, `opi prompt`.
- AI Firewall is gone: `opi usage` shows API calls and AI mode; blocks come from AI mode's safety check.
- Removed: `opi credits` (use `opi usage`) and `opi run` (set `OPI_KEY` for your app instead).
- Requires `@opikey/sdk` 0.6.
