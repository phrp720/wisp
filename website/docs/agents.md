---
outline: [2, 2]
---

# For AI agents

Wisp is built to be driven by coding agents. Point yours at it:

```bash
wisp help agents     # or: wisp spec
```

It prints the complete reference below: the file format, every command, JSON output and
exit codes, and a check, dry run, run, read logs loop, written for an agent reading it cold.
Commands never prompt without a terminal, `--json` makes every result machine-readable, and
`--inline` puts command output where the agent can read it.

An agent can write and run pipelines, but **it cannot approve its own commands**: `wisp trust`
stays yours.

## Watching what agents run

What an agent starts through Wisp, you see: live in Running with its output, and in History
afterwards, marked with the agent that started it.

```bash
wisp agents setup    # tell this project's agents to run their commands through Wisp
```

It adds a short section to the project's `AGENTS.md` (created if there's none) and to
`CLAUDE.md` when there is one, so agents use `wisp exec` and `wisp run` instead of their own
shell. Run it again and it updates the section; `wisp agents remove` takes it out.
`wisp init --agents`, or the checkbox when the dashboard sets up a folder, does it too.

Wisp recognises Claude Code, Codex, Gemini CLI, Copilot CLI, Amp, Cursor and OpenCode, and
records each conversation as a **session**. Any other agent names itself with
`WISP_AGENT=<name>`, and its session with `WISP_AGENT_SESSION=<id>`.

- **Started by**, in the [web dashboard](./web-dashboard) and the terminal one (`w` on
  Running), shows only what you, an agent or one of its sessions started. History groups runs
  **By session**.
- **Stop all** (or `x` on the agent's group in the terminal) stops everything it started.
  Agents do it themselves before they finish, with `wisp stop --session`.

Agents work in [git worktrees](./workspaces#git-worktrees) too: each one shows with its branch.

## The Wisp skill

Wisp's skill is in [`skills/wisp`](https://github.com/phrp720/wisp/tree/main/skills/wisp).
Agents that support skills load it whenever a task involves Wisp.

The complete reference is also on the web as [llms-full.txt](/llms-full.txt), with an index at
[llms.txt](/llms.txt).

---

<!--@include: ../../docs/SPEC.md-->
