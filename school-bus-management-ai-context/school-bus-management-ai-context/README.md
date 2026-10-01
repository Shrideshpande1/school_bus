# AI Coding Context — School Bus Management SaaS

Use `CLAUDE.md` as the primary coding contract.

The `docs/` directory contains focused context files. Load only the file relevant to the current task to reduce context/token usage.

Recommended prompt pattern:

> Read CLAUDE.md and docs/<relevant>.md. Inspect the existing implementation. Implement <task>. Do not change unrelated modules. Run relevant tests and report changed files, tests, security/tenant checks and limitations.

Do not paste the entire docs directory into every prompt.
