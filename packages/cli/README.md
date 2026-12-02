# @opikey/cli

The command line for OPIKey, the AI-native API Gateway. Ask any API in plain language, make exact calls and move your API keys into your Vault, all with one OPI Key. Node 20+.

Move your API keys in one line, from your project folder or from any coding agent with a terminal (Claude Code, Cursor, Codex…):

```bash
npx -y @opikey/cli import
```

It finds the API keys in your `.env` files, opens your browser to sign in (the page lists the key names it will import), then puts them in your Vault. Values are never printed.

To install it:

```bash
npm install --global @opikey/cli
opi login      # approve a new OPI Key for this computer in your browser
opi import     # bring the API keys in your .env files into your Vault
opi "what APIs can I use?"
```

The binary is `opi`, also available as `opikey`.

## Sign in

- `opi login` opens your browser. Check that the code matches, choose what the key can use (all APIs in your Vault by default), and approve. OPIKey creates a normal OPI Key named after this computer, like "CLI on MacBook". It's listed on your OPI Keys page, where you can change its access or revoke it. The key is saved in your OS keychain and never printed. If the keychain is unavailable, the CLI warns and uses `~/.config/opikey/credentials` with mode 0600.
- `opi logout` revokes that key and removes it from this computer.
- `opi whoami` shows which key is in use, where it came from, and what it can do.

For CI and scripts, set `OPI_KEY` instead (the older `OPIKEY_KEY` and `OPIKEY` also work). A key in the environment takes precedence over the one from `opi login`. The key is never read from an argument, so it stays out of your shell history.

## Commands

| Command | What it does |
|---|---|
| `opi "send Sam a receipt for order 1042 with Resend"` | **AI mode.** OPIKey's AI picks the APIs, makes the calls and prints the result on stdout. The calls made and what they cost go to stderr. |
| `opi ai "REQUEST" [--model fast\|smart] [--confirm ID]` | The same, explicitly. `smart` costs much more per request. |
| `opi call API METHOD PATH [--data JSON]` | Exact call through the gateway, e.g. `opi call openai GET /v1/models`. Prints the provider's body, plus a status line with the Firewall verdict and the cost. |
| `opi apis` | The APIs this key can use (names only, never values). |
| `opi usage` | This month's usage in dollars: left, used (API calls, AI mode, AI Firewall) and the reset date. |
| `opi import [FILE] [--dry-run] [--json] [--yes] [--remove] [--replace] [--all]` | Brings the API keys in your `.env` files into your Vault. See below. |
| `opi skill install --agent claude-code\|codex\|openclaw\|hermes\|agents` | Teaches an AI agent to use OPIKey by writing the OPIKey `SKILL.md` into its skills folder. `opi skill show` prints it. |

**Previews before risky writes.** When AI mode wants to delete, send to many people, pay or change permissions, it shows the planned calls first. On a terminal it asks you to type `yes`. Without a terminal (agents, scripts), it prints the confirm id and exits 2. Run the same request again with `--confirm ID` to go ahead. A confirm id works once, within 15 minutes.

A single unknown word (a typo) is never sent to AI mode, so a mistyped command doesn't cost anything. Quote your request.

**Approvals.** If AI mode needs the owner to approve something first (turning on an API for the key, or a request the AI Firewall held), it prints the request id and exits 2. Approve it in OPIKey, then run the same request again. If AI mode stops part-way (a limit, or some calls failed), it prints what it did and exits 1.

Exit codes: 0 success, 1 request failed, blocked or only partly done, 2 waiting for your confirmation or approval, 64 usage error, 130 stopped.

## Bring your API keys over: `opi import`

Without a file, `opi import` checks `.env`, `.env.local`, `.env.development`, `.env.production`, `supabase/functions/.env` and `.dev.vars` in the current folder. Give a file (`opi import config/.env.staging`) to use only that one. It picks out the API keys and lists their names, services and files. Values are never printed or put in JSON. Nothing is sent until you type `yes` (or pass `--yes`). If you aren't signed in yet, it signs you in first: the approval page in your browser lists the key names, and approving there is the go-ahead, so it doesn't ask again.

```bash
opi import --dry-run --json   # names, files and warnings only. Needs no sign-in and sends nothing
opi import --yes --json       # import, with a machine-readable report for agents
opi import --yes --remove     # after a test call through the gateway works: delete the moved lines
```

- It skips settings that aren't secrets (`NODE_ENV`, `PORT`, booleans, numbers), public variables (`NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_` and similar) and your OPI Key. `--all` includes everything that isn't public.
- **Frontend leaks are flagged.** A real secret in a public variable (say `VITE_STRIPE_KEY=sk_live_…`) is already shipped to browsers. It isn't imported; it's listed as a warning so you rotate it at the provider.
- **Conflicts are never guessed.** If one name has different values in two files (test vs live), it isn't imported and the command exits 1. Choose the file: `opi import .env.production --yes`.
- Keys already in your Vault are kept. `--replace` overwrites them.
- `--remove` deletes the lines of keys that are now in your Vault, in every file it read, and leaves one comment. Other lines, and conflicting keys, are left alone.
- Your key needs the "Can add APIs to the Vault" permission. Keys from `opi login` have it.

Then switch your code to call those APIs through the gateway, server-side only: `opi call`, [`@opikey/sdk`](https://www.npmjs.com/package/@opikey/sdk) or `https://opikey.ai/api/public/gateway/<api>/<path>`. An AI coding agent can do the whole move with the [migration prompt](https://opikey.ai/migrate.md). Importing doesn't un-leak a key: rotate any key that was ever committed, shared or put in a frontend variable.

## Use OPIKey from an AI agent: `opi skill install`

```bash
opi login
opi skill install --agent claude-code   # or codex, openclaw, hermes, agents
```

This writes `SKILL.md` to the agent's personal skills folder:

| Agent | Folder |
|---|---|
| Claude Code | `~/.claude/skills/opikey/` |
| Codex, and other agents that read `~/.agents/skills` | `~/.agents/skills/opikey/` |
| OpenClaw | `~/.openclaw/skills/opikey/` |
| Hermes Agent | `~/.hermes/skills/opikey/` |

Restart the agent. It then runs `opi` commands with the key from `opi login`, and stops for your confirmation before risky writes. The skill contains no key. Step-by-step setup for each tool, including app builders like Lovable, Replit and Base44, is at [opikey.ai/connect/integrations](https://opikey.ai/connect/integrations).

## New in 0.8

- One-line import: `npx -y @opikey/cli import` signs you in if needed, then imports. The approval page opens with the code filled in and lists the key names it will import.
- Costs are shown in dollars (an API call is $0.0013), matching opikey.ai.

## New in 0.7.1

- The key variable is now `OPI_KEY` (and `OPI_BASE_URL`). The older `OPIKEY_KEY`, `OPIKEY` and `OPIKEY_BASE_URL` still work.

## New in 0.7

- `opi import` finds your `.env` files by itself, adds `--dry-run` and `--json`, flags secrets in frontend variables, and never imports a name with conflicting values.
- AI mode handles multi-round results: it exits 2 when something needs the owner's approval, and 1 when it stopped part-way.
- `opi skill install --agent …` writes the OPIKey skill for Claude Code, Codex, OpenClaw and Hermes.
- **Removed: `opi run`.** OPIKey no longer hands secret values to programs. Call APIs through the gateway instead.
- Requires `@opikey/sdk` 0.5.

## Upgrading from 0.4

- New: AI mode as the default command, `opi call` and `opi usage`.
- The key variable is now `OPIKEY_KEY`. `OPIKEY` still works.
- `opi login` now creates a revocable OPI Key for this computer instead of a session. Run it again after upgrading.
- `opi vault` is now `opi apis` (the old name still works), and `opi whoami` shows the key in use.
- Removed: `opi keys`, `opi secrets`, `opi setup`, `opi subkey`, `opi inbox` and `opi run --subkey`. Manage keys on the OPI Keys page.
- `opi credits` now shows the same output as `opi usage`.
