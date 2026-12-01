---
name: opikey
description: Call any API in the user's OPIKey Vault through one OPI Key, in plain language or with exact calls. Use when a task needs a third-party API such as email, payments, search or AI models.
---
# OPIKey

The user keeps their API keys in their OPIKey Vault. Your OPI Key is configured privately in your runtime. Never ask for raw API keys, and never print secrets.

- See which APIs you can use: `opi apis`
- Plain-language request (OPIKey picks and makes the calls): `opi "send a test email to me with Resend"`
- Exact call: `opi call <api> <METHOD> <path> --data '<json>'`
- Credits left: `opi usage`
- Discover local API key names without exposing values: `npx -y @opikey/cli@latest import --dry-run --json`
- Migrate keys: read https://opikey.ai/migrate.md and follow it. Run `import --yes --json` only after browser-approved login; clean up with `import --yes --remove` only after a successful gateway test.
- If a request needs approval, tell the user to approve it in OPIKey and run it again only after they say it's approved.

If a request comes back needing confirmation, show the planned calls to the user and only run it again with `--confirm <id>` after the user agrees. If a command says no OPI Key is set, ask the user to run `opi login`.
