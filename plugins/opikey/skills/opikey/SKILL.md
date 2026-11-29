---
name: opikey
description: Call any API in the user's OPIKey Vault through one OPI Key, in plain language or with exact calls. Use when a task needs a third-party API such as email, payments, search or AI models.
---
# OPIKey

The user's API keys live in their OPIKey Vault. Never ask for raw API keys, and never print secrets.

If the `opi` command is missing, ask the user to install it with `npm install -g @opikey/cli` and then run `opi login`.

- See which APIs you can use: `opi apis`
- Plain-language request (OPIKey picks and makes the calls): `opi "send a test email to me with Resend"`
- Exact call: `opi call <api> <METHOD> <path> --data '<json>'`
- Credits left: `opi usage`
- Run a program with the user's secrets as environment variables: `opi run -- <command>`

If a request comes back needing confirmation, show the planned calls to the user and only run it again with `--confirm <id>` after the user agrees. If a command says no OPI Key is set, ask the user to run `opi login`.
