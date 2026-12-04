# @opikey/cli

The command line for OPIKey: one OPIKey for every key. Approve this computer, add Leak protection to your app, ask any API in plain language, make exact calls and move your API keys into your Vault. Node 20+.

```bash
npm install --global @opikey/cli
opi login              # approve this computer for your projects (browser + authenticator)
opi init               # in your app's folder: add the Leak protection doorbell, code list and client
opi "what APIs can I use?"
```

The binary is `opi`, also available as `opikey`. Every command also works with `npx -y @opikey/cli@latest …`.

## Leak protection in one paragraph

Every call to OPIKey carries a fresh one-time code that your app writes to its own code list. Before answering, OPIKey rings your app's doorbell to confirm the code; only then does the answer come back. A stolen OPI Key can't put codes on your list, so it does nothing, and OPIKey pauses it and emails you. Approved computers (this CLI, `opi dev`, local MCP) skip the ring because the computer itself was approved with your authenticator.

## Sign in: approve this computer

- `opi login` opens your browser with the code filled in. Check the code, choose which projects this computer may use, and approve with your authenticator. **No new OPI Key is created**, so it doesn't use up a key on your plan. The approval is saved in your OS keychain and never printed. If the keychain is unavailable, the CLI warns and uses `~/.config/opikey/credentials` with mode 0600.
- `opi project [NAME]` lists this computer's projects or sets the default. Any command also takes `--project NAME` (or `OPI_PROJECT`).
- `opi logout` removes this computer's approval. `opi devices` lists approved computers; `opi devices remove ID` removes one.
- `opi whoami` shows the project, where the identity comes from, its APIs and its Leak protection status.

If this computer isn't approved, the CLI falls back to `OPI_KEY` (the older `OPIKEY_KEY` and `OPIKEY` also work). If the project has Leak protection turned on, an OPI Key alone can read settings and usage but can't make calls (the CLI has no code list), so use `opi login` on your own computer.

## Add Leak protection to your app: `opi init`

Run it in your app's folder. It works out the stack and adds, without overwriting anything:

| Stack | What it adds |
|---|---|
| Edge functions (Lovable, Bolt and similar) | the `opikey-doorbell` function, a shared `_shared/opikey.ts` client, a migration for `opikey_codes`, and the login check turned off for the doorbell in `config.toml` |
| Next.js | `app/api/opikey-doorbell/route.ts`, `lib/opikey.ts`, `opikey/opikey_codes.sql` |
| Express | `opikey.js|ts` exporting a raw-body `doorbell`, plus the line to mount it, and the SQL |
| Other | The SQL and the steps |

The code list is a table in your own Postgres database, reached with `OPIKEY_DATABASE_URL` (its connection string). It installs `@opikey/sdk` and the `postgres` driver with your package manager, lists the places where your code reads provider keys from env (switch those to `opi.call(...)`), and prints the doorbell URL to set as `OPIKEY_DOORBELL_URL`, next to `OPIKEY_DATABASE_URL`. `--dry-run` writes nothing; `--json` prints the plan for agents; `--yes` also imports the API keys in your `.env` files; `--no-install` skips the package install. It never touches `.env` values.

Then deploy and make one call from your app: the doorbell is sent to OPIKey, you approve it in OPIKey → your project → OPI Key → Leak protection, and calls work from then on.

```bash
opi ringback            # status: not set up, waiting for your approval, working, not answering, paused
opi ringback test       # ✓ Reached your app  ✓ Signature accepted  ✓ Code saved  ✓ Code confirmed and crossed off
opi ringback register https://your-app.example.com/opikey-doorbell
```

## Run your app locally: `opi dev`

```bash
opi dev -- npm run dev
```

Your app runs as this approved computer (`OPI_DEVICE` and `OPI_PROJECT` are set in its environment and never printed), so calls work locally without a doorbell.

## Commands

| Command | What it does |
|---|---|
| `opi "send Sam a receipt for order 1042 with Resend"` | **AI mode.** OPIKey checks the plan for safety, makes the calls and prints the result on stdout. The calls and their cost go to stderr. |
| `opi ai "REQUEST" [--model fast\|smart] [--confirm ID]` | The same, explicitly. `smart` costs much more per request. |
| `opi call API METHOD PATH [--data JSON]` | Exact call, e.g. `opi call openai GET /v1/models`. Prints the provider's body and a status line with the check and the cost. |
| `opi apis` | The APIs this project can use (names only). |
| `opi usage` | This month's usage in dollars: left, used (API calls and AI mode) and the reset date. |
| `opi import [FILE] [--dry-run] [--json] [--yes] [--remove] [--replace] [--all]` | Brings the API keys in your `.env` files into your Vault. See below. |
| `opi mcp [--config]` | MCP bridge (stdio) for Claude Desktop, Cursor and Claude Code, using this computer's approval. `--config` prints the client config; Claude Code: `claude mcp add opikey -- npx -y @opikey/cli@latest mcp`. |
| `opi skill install --agent claude-code\|codex\|openclaw\|hermes\|agents` | Teaches an AI agent to use OPIKey. `opi skill show` prints the skill. |
| `opi prompt` | Prints the setup prompt for AI coding agents (the same one OPIKey's "Set up with AI" button copies). |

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

- **Leak protection.** `opi init`, `opi ringback`, `opi dev`, `opi devices`, `opi project`, `opi mcp` and `opi prompt`.
- **`opi login` approves this computer for projects instead of creating an OPI Key.** Run it again after upgrading; a key saved by an older CLI is ignored.
- AI Firewall is gone: `opi usage` shows API calls and AI mode; blocks come from AI mode's safety check.
- Removed: `opi credits` (use `opi usage`). `opi run` is replaced by `opi dev`.
- Requires `@opikey/sdk` 0.6.
