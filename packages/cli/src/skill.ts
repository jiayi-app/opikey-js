/** The OPIKey agent skill (AgentSkills SKILL.md format). https://opikey.ai/skill.md serves the same instructions plus the account's live integrations. */
export const SKILL_MD=`---
name: opikey
description: Call any API in the user's OPIKey Vault with one key, in plain language or with exact calls. Use when a task needs a third-party API such as email, payments, search or AI models.
---
# OPIKey

The user keeps their API keys in their OPIKey Vault. On this computer you call APIs through the CLI, which uses this computer's approval (opi login). Never ask for raw API keys, never print keys or .env values.

- See which APIs you can use: \`opi apis\`
- Plain-language request (OPIKey checks the plan, then makes the calls): \`opi "send a test email to me with Resend"\`
- Exact call: \`opi call <api> <METHOD> <path> --data '<json>'\`
- Usage this month: \`opi usage\`
- Add OPIKey to an app: install \`@opikey/sdk\`, set OPI_KEY as a server-side secret, and call \`opi.call(...)\` on the server instead of using provider keys. Details: https://opikey.ai/get-started.md
- Discover local API key names without exposing values: \`npx -y @opikey/cli@latest import --dry-run --json\`

If a request comes back needing confirmation, show the planned calls to the user and only run it again with \`--confirm <id>\` after the user agrees. If a request needs approval, tell the user to approve it in OPIKey and continue only after they say so. If the CLI says this computer isn't approved, ask the user to run \`opi login\`.
`;

/** Where each agent reads personal skills, relative to the home folder. */
export const SKILL_TARGETS={
 'claude-code':{label:'Claude Code',path:['.claude','skills','opikey','SKILL.md']},
 codex:{label:'Codex',path:['.agents','skills','opikey','SKILL.md']},
 openclaw:{label:'OpenClaw',path:['.openclaw','skills','opikey','SKILL.md']},
 hermes:{label:'Hermes Agent',path:['.hermes','skills','opikey','SKILL.md']},
 agents:{label:'agents that read ~/.agents/skills',path:['.agents','skills','opikey','SKILL.md']},
} as const;
export type SkillTarget=keyof typeof SKILL_TARGETS;
export function isSkillTarget(value:string|undefined):value is SkillTarget{return value!==undefined&&Object.hasOwn(SKILL_TARGETS,value);}
