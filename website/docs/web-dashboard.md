# The web dashboard

```bash
wisp ui                       # opens it in your browser
wisp ui --port 8080 --no-open # pick the port, print the address instead
```

The same Wisp as the [terminal dashboard](./dashboard), in a browser: your workspaces and
their pipelines, what's running with live logs, and History. It keeps serving until you stop
it with `Ctrl-C`, and the page follows along live, whoever started what: you, a script, a cron
job or an agent.

## Pipelines

Your workspaces are on the left. A workspace's page lists its pipelines with how each last
ran; a pipeline's page has:

- **Its diagram:** what each step waits for. A pipeline it runs opens in place with its arrow,
  or tick **Open all**. Click a step for what it runs and where.
- **Inputs:** what it asks for each run, those of the pipelines it needs included.
- **Recent runs:** how often it passes and how long it takes.
- **Run**, **Dry run** (what would happen, starting nothing) and **Edit**.

Editing needs no JSON: name, slug and notes, whether it asks first, its inputs, and its steps
and what each waits for. Changes save as you go. `wisp check`'s problems show on the
workspace, with what to fix.

A folder Wisp can set up shows its suggestions to keep or leave out, and can tell the
project's agents to run their commands through Wisp (see [For AI agents](./agents#watching-what-agents-run)).

## Running

What's running, as a tree: each pipeline, the commands and containers it started, and the
pipelines it needed under it. The selected one's live log is beside the list, with its
details: command, folder, PID, restarts. Stop or restart a command, a pipeline or a container
from its row. **Show stopped** brings back what ended, to read its log.

**Started by** shows only what you started, an agent, or one of an agent's sessions, and
**Stop all** stops everything they started.

## History

Every run, like a CI: its steps, each one's output, its commit, its inputs and who started
it. Each run has its diagram and a **timeline** of when each step ran. **Retry what failed**
runs only the failed steps again; **Run again** runs the whole pipeline.

Group runs **By pipeline** or **By session**, filter them by pipeline, step, branch or
`failed`, and pick who started them with **Started by**. What you choose stays in the
address, so a link opens the same view.

## Safe by default

- It listens on `127.0.0.1` only, and answers only with the token in the address it prints.
  Another site open in your browser can't talk to it.
- It runs pipelines by the same rules as the terminal. A file's commands run only once it's
  [trusted](./trust), and the page can trust one only when a person started `wisp ui` at a
  terminal, never when an agent did.

## On a server

Run `wisp ui --no-open` on the server and tunnel its port to your machine:

```bash
ssh -L 4777:127.0.0.1:4777 my-server   # then, on the server: wisp ui --no-open
```

Open the address it prints in your own browser. Any local port works, so `-L 9000:127.0.0.1:4777`
is fine too, as long as you keep the token.
