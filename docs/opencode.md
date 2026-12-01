# Continuing an opencode session in chert

`/walk` continues the opencode session that wrote the code, so the review keeps
the session's model and context and its turns join that same conversation. This
page covers the connection: which opencode install chert calls, which session it
continues, and how to point it at a server.

Verified against opencode `2.4.2`.

## What chert needs

1. The `opencode` CLI on `PATH` (`opencode --version` must work).
2. A conversation to continue. `/walk` lists conversations across projects
   through opencode's service API, so a session started from another directory
   (including the one you are chatting in) can be chosen. A conversation keeps
   its recorded directory for the walk, which is what keeps its project-scoped
   tools visible.
3. Nothing else. The session already carries a model, so `/walk` neither asks
   for one nor overrides it. The `/connect` pin still applies to plain prompts;
   it never changes the model of a continued session.

## Default: let opencode start its own service

Nothing to start. Every call is a plain `opencode run`:

```
opencode run --format json --agent plan --session <id> …
```

The CLI talks to its own background service (that is opencode's default; a
private per-call server is the opt-in `--standalone`). One process still owns
sessions and tool state, and there is no password to manage. This is the
recommended setup for a single user on one machine.

Start a review in chert:

```
/walk            # pick a conversation (running first), or start fresh
/walk <id>       # continue a specific session
/walk fresh      # no author context; start a new session
```

## Read-only review tools

For the duration of a walk, chert starts a loopback MCP server and registers it
with the running opencode service under the project directory. The session can
call `chert_review_state`, `chert_file_diff` and `chert_guidelines`; all three
are read-only, and approvals stay with the human. Registration uses opencode's
runtime API, so the user's `opencode.json` is untouched, and chert removes the
server when the walk ends.

Each CLI call runs with the project root as both its working directory and its
`PWD`, because opencode resolves the session location from `PWD`. A mismatch
would leave the runtime-registered tools invisible to the run.

## Pin a model

The walk inherits the session's model, but plain prompts and other opencode
calls use opencode's remembered default unless you pin one:

```
/models opencode              # built-in opencode/* models are listed first
/models opencode sonnet       # filter the list
/connect opencode opencode/big-pickle
```

`/connect opencode <model>` runs one real call with `--model <model>` and saves
the pin only if it answers. A failure reports the harness message plus a
concrete `try /connect opencode <model>` drawn from `opencode models`; the failed
model is not saved. `/connect opencode` activates opencode and reuses the saved
pin, `/use opencode <model>` switches without the probe, and
`/disconnect opencode` forgets the pin and returns to opencode's default.
`/walk` does not take a model argument: the session already chose one.

## Explicit: attach to a server you run

Use this when you already keep `opencode serve` running, or want the review and
another client to share one process.

```
# terminal 1
OPENCODE_PASSWORD=chert-dev opencode serve --port 4096

# terminal 2 (the one that runs chert)
export OPENCODE_PASSWORD=chert-dev
export CHERT_OPENCODE_SERVER=http://127.0.0.1:4096
bun dev
```

With `CHERT_OPENCODE_SERVER` set, every call becomes:

```
opencode run --format json --agent plan --server http://127.0.0.1:4096 …
```

`CHERT_OPENCODE_SERVER` accepts a full URL or a bare `host:port`; chert adds
`http://` when the scheme is missing. A standalone `opencode serve` prints a
random password on startup, so either start it with a known `OPENCODE_PASSWORD`
(as above) or copy the printed one into chert's environment. Without the
password, opencode answers `Server at … requires a password`.

Before continuing, chert probes the configured address. If nothing answers,
`/walk` stops before touching the session and reports `No opencode server at …`.

## Continue a specific author session

The picker reads `GET /api/session` from opencode's service, which returns
sessions across project directories. Running conversations sort first, then the
most recently updated; the picker shows each session's directory and model and
marks the session you are currently in. Subagent and archived sessions are not
offered.

The CLI's project-scoped list is the fallback when the service is not reachable:

```
opencode session list --format json --max-count 5
```

Each entry has `id`, `title`, `updated`, `created`, `projectId` and `directory`.
Use the id with `/walk <id>` to skip the picker.

The session is continued in place with `--session <id>` and no `--fork`. Chert
checks that opencode returned the same id and refuses to continue otherwise.
Every later request uses that id, so the plan, each file's explanation and each
question are ordinary turns in the developer's conversation. Nothing is forked;
`/walk fresh` is the escape hatch when you do not want to add to an existing
conversation.

## Verify the connection by hand

```
# 1. the CLI works
opencode --version

# 2. a session exists for this directory
opencode session list --format json --max-count 1

# 3. the exact call shape chert uses (continue the session, read-only agent)
opencode run --format json --agent plan --session <id> "Reply with exactly: CONNECTED"
```

The last command must print a `sessionID` equal to `<id>`. In chert, a
successful `/walk` prints `Continuing opencode session …`, then the agent's
reading order, and the done screen shows the session id.

## Gotchas

- **Resuming writes into the conversation by design.** That is how the review
  keeps the same context and model. Use `/walk fresh` for a clean session.
- **Listing is not authentication.** `opencode models` lists ids even when the
  provider behind one has no credentials, which is why `/connect opencode <model>`
  probes before saving. The pin is passed to plain prompts and the probe itself,
  never to `/walk`.
- **No `--attach`.** opencode 2.x uses `--server <url>` for an explicit server;
  `--attach` is rejected as an unknown flag.
- **Password is per server.** A standalone server is not authenticated by
  `~/.config/opencode/service.json`; that file belongs to the default background
  service. Set `OPENCODE_PASSWORD` for both processes.
- **Writes are denied, not trusted.** The review runs `--agent plan`, which
  denies edits, and a tree guard hashes the working tree around every call.
  Never add `--auto` or an equivalent.
