# Running pipelines

```bash
wisp run acme dev   # from any folder: the workspace, then the pipeline
wisp run dev        # inside the project, the pipeline is enough
wisp pick           # choose from a list
wisp                # the dashboard: ⏎ runs the selected one
```

Each step ticks off as it goes. Servers keep running in the background, and the command
returns once everything is up.

## How Wisp reads a name

- **After `wisp run`, one word is a pipeline of the project you're in,** and only of that project. When it
  isn't one there, nothing runs, and Wisp says what to type instead, like
  `Elsewhere: wisp run shop deploy`.
- **Two words are a workspace and one of its pipelines,** from any folder.
- **A name can be** the full label in quotes (`"Work on api"`), its slug (`work-on-api`), or
  any whole word of it that only one pipeline has (`api`). Never part of a word: `doc`
  doesn't run *Documentation*.
- **When several match,** Wisp lists them and runs nothing.
- **When two workspaces share a name,** like two projects called *Acme*, `wisp run acme dev` lists
  both files and runs nothing. Run one by its file, `wisp run ~/work/acme/.wisp.json dev`, or
  give one another name. `wisp list` and the dashboard point out shared names.
- **Every first word is a command,** so a pipeline can have any name, even `list` or
  `check`: `wisp run list`. `wisp dev` on its own is not a pipeline: Wisp says to type
  `wisp run dev`. `wisp use` still works the same as `wisp run`, for older scripts.

`wisp show acme` lists a workspace's pipelines with their slugs, and tab completion fills
them in.

## Choosing from a list

`wisp pick` lists the pipelines with what's running and their notes: type to filter, `⏎`
runs the selected one, `esc` cancels. `wisp pick acme` lists one workspace's.

## Before you run it

```bash
wisp run acme deploy --dry-run
```

Shows what it would do, and where each command would run, without changing anything.

## Where the output goes

By default, servers run in the background and commands that finish show their output here.
For one run:

| | |
|---|---|
| `--inline` | everything here, in this terminal |
| `--window` | each command in a terminal window (tmux windows, inside tmux) |
| `--detach` | everything in the background, even if your settings say windows |

To change the default, see [Settings](./settings).

## Running it again

A pipeline never runs on top of itself.

- **Still running** (its run hasn't finished): at a terminal and in the dashboard, Wisp asks
  whether to restart it or leave it. A script or an agent gets `ALREADY_RUNNING` and nothing runs.
- **Already up** (everything it keeps running is up): at a terminal and in the dashboard, Wisp asks
  the same. A script runs it as usual, and what's up is left alone.
- **Partly up**: it runs, and starts what isn't up.

`wisp run dev --restart` stops it, and the pipelines it needs, then runs it fresh, without asking.

## Stopping

```bash
wisp down dev            # stop what it started, child processes included
wisp down dev --deps     # and the pipelines it ran, like the database
wisp restart dev         # down, then up again
```

In the dashboard, `x` stops a pipeline. It asks whether to stop the pipelines it ran too, and
warns you if another running pipeline still uses them.

## Down steps

For teardown that isn't stopping a process, `down` lists steps to run after Wisp has stopped
what the pipeline started:

```json
{ "label": "Services", "steps": [{ "run": "./start.sh" }], "down": [{ "run": "./stop.sh" }] }
```
