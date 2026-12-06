---
name: opikey
description: Use the user's API keys through OPIKey with one OPI key, without ever seeing the real keys. Use when a task needs a third-party API such as email, payments, search or AI models.
---
# OPIKey

The user keeps their API keys in OPIKey. You call APIs through OPIKey; it adds the real key on its side. Never ask for raw API keys and never print keys or .env values.

- If OPIKey's MCP tools are available, use them: `list_apis` shows which API key names you may use, and `call_api` makes one request.
- Otherwise use the CLI: `opi call <api> <METHOD> <path> --data '<json>'`, for example `opi call openai GET /v1/models`.
- If the CLI says there is no OPI key, ask the user to run `opi login`. To connect Claude Code itself, they can run `opi setup claude-code`.
- In an app, use `@opikey/sdk` on the server with `OPI_KEY` set as a secret, and call `opi.call({ api, method, path, body })` instead of using provider keys.

If a call is held for approval, tell the user to approve it at https://opikey.ai/approvals and continue only after they say so.
