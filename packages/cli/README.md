# @opikey/cli

The command line for OPIKey, the AI-native API Gateway. Ask any API in plain language, make exact calls and move your .env keys into your Vault, all with one OPI Key. Node 20+.

```bash
npm install --global @opikey/cli
opi login      # approve a new OPI Key for this computer in your browser
opi import     # bring the API keys in your .env files into your Vault
opi "what APIs can I use?"
```

The binary is `opi`, also available as `opikey`.

## Sign in

- `opi login` opens your browser. Check that the code matches, choose what the key can use (all APIs in your Vault by default), and approve. OPIKey creates a normal OPI Key named after this computer, like "CLI on MacBook". It's listed under Projects at opikey.ai/projects, where you can change its access or revoke it. The key is saved in your OS keychain and never printed. If the keychain is unavailable, the CLI warns and uses `~/.config/opikey/credentials` with mode 0600.
- `opi logout` revokes that key and removes it from this computer.
- `opi whoami` shows which key is in use, where it came from, and what it can do.

For CI and scripts, set `OPIKEY_KEY` instead (the older `OPIKEY` also works). A key in the environment takes precedence over the one from `opi login`. The key is never read from an argument, so it stays out of your shell history.

## Commands

| Command | What it does |
|---|---|
| `opi "send Sam a receipt for order 1042 with Resend"` | **AI mode.** OPIKey's AI picks the APIs, makes the calls and prints the result on stdout. The calls made and the credits used go to stderr. |
| `opi ai "REQUEST" [--model fast\|smart] [--confirm ID]` | The same, explicitly. `smart` costs much more per request. |
| `opi call API METHOD PATH [--data JSON]` | Exact call through the gateway, e.g. `opi call openai GET /v1/models`. Prints the provider's body, plus a status line with the Firewall verdict and credits. |
| `opi apis` | The APIs this key can use (names only, never values). |
| `opi usage` | This month's credits: left, used (API calls, AI mode, AI Firewall) and the reset date. |
| `opi import [FILE] [--yes] [--dry-run] [--json] [--remove] [--replace] [--all]` | Brings the API keys in your env files into your Vault. See below. |
| `opi skill install --agent claude-code\|codex\|openclaw\|hermes\|agents` | Teaches an AI agent to use OPIKey by writing the OPIKey `SKILL.md` into its skills folder. `opi skill show` prints it. |

**Previews before risky writes.** When AI mode wants to delete, send to many people, pay or change permissions, it shows the planned calls first. On a terminal it asks you to type `yes`. Without a terminal (agents, scripts), it prints the confirm id and exits 2. Run the same request again with `--confirm ID` to go ahead. A confirm id works once, within 15 minutes.

A single unknown word (a typo) is never sent to AI mode, so a mistyped command doesn't spend credits. Quote your request.

Exit codes: 0 success, 1 request failed or blocked, 2 waiting for your confirmation, 64 usage error, 130 stopped.

## Bring your API keys over: `opi import`

`opi import` reads your env files, picks out the API keys and shows you the list with masked values. Nothing is sent until you type `yes` (or pass `--yes`). Values are never printed.

- With no FILE it reads every common env file in the current folder: `.env`, `.env.local`, `.env.development`, `.env.development.local`, `.env.production`, `.env.production.local`, `supabase/functions/.env` and `.dev.vars` (Cloudflare). Pass a FILE to read only that one.
- If the same name has different values in two files (often a test key and a live key), it isn't imported. Run `opi import THAT_FILE` for the one you mean.
- It skips settings that aren't secrets (`NODE_ENV`, `PORT`, booleans, numbers), public variables (`NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_` and similar) and your OPI Key. `--all` includes everything that isn't public.
- **Leaked frontend keys.** A public variable holding a server-only key (for example `VITE_OPENAI_API_KEY=sk-...`) was shipped to browsers. It's imported without the prefix (`OPENAI_API_KEY`) with a warning to rotate it. Browser-safe keys, like Supabase URLs or Firebase keys, are left alone.
- `--dry-run` lists what would be imported and sends nothing. It doesn't need an OPI Key.
- `--json` prints one JSON object (names, services, files and statuses; never values) for agents and scripts. Without `--yes` it reports `needs_confirmation` and exits 2.
- Keys already in your Vault are kept. `--replace` overwrites them.
- `--remove` deletes the imported lines from each file afterwards and adds a comment saying where they went. Other lines are left alone.
- Your key needs the "Can add APIs to the Vault" permission. Keys from `opi login` have it.

Then call those APIs through the gateway with your project's `OPIKEY_KEY`, server-side only: `https://opikey.ai/api/public/gateway/<api>/<path>` with `Authorization: Bearer $OPIKEY_KEY`. Importing doesn't un-leak a key: rotate any key that was ever committed, shared or exposed in a frontend variable.

Keys stored in a hosting platform's settings (Vercel, Netlify, Supabase, Lovable, Cloudflare) can't be read back by anyone, so they can't be imported. Add them from Browse library on the Vault page instead.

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

## New in 0.7

- `opi import` reads every common env file when no file is named, and adds `--dry-run` and `--json`.
- Server keys found in frontend variables (`VITE_`, `NEXT_PUBLIC_`, …) are imported with a rotate warning.
- `opi run` was removed with fetch mode: secret values never leave OPIKey. Call APIs through the gateway with `OPIKEY_KEY` (`opi call`, the SDK, or HTTPS).
- Calls now identify the CLI and the agent driving it (Claude Code is detected automatically; set `OPIKEY_AGENT` for others), so they show up by name on the project's Live tab.
- Requires `@opikey/sdk` 0.6.

## New in 0.6

`opi import` and `opi skill install`. Requires `@opikey/sdk` 0.5.

## Upgrading from 0.4

- New: AI mode as the default command, `opi call` and `opi usage`.
- The key variable is now `OPIKEY_KEY`. `OPIKEY` still works.
- `opi login` now creates a revocable OPI Key for this computer instead of a session. Run it again after upgrading.
- `opi vault` is now `opi apis` (the old name still works), and `opi whoami` shows the key in use.
- Removed: `opi keys`, `opi secrets`, `opi setup`, `opi subkey`, `opi inbox` and `opi run --subkey`. Manage keys under Projects.
- `opi credits` now shows the same output as `opi usage`.
