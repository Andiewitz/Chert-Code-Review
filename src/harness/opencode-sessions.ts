// Reading opencode's session list. The walk continues the developer's own
// conversation, so this is how chert finds the newest one for a project.

import { tryOr } from "../best-effort"
import { MAX_HARNESS_SESSIONS } from "../limits"
import { isRecord } from "./json"
import type { SessionInfo } from "./types"

/** opencode reports `updated` in seconds, milliseconds, or an ISO string. */
function toMillis(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value
  }
  if (typeof value === "string") return tryOr(() => Date.parse(value), 0)
  return 0
}

function sessionFrom(raw: unknown): SessionInfo | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === "string" ? raw.id.trim() : ""
  if (id === "") return null
  return {
    id,
    title: typeof raw.title === "string" ? raw.title : "",
    updatedAt: toMillis(raw.updated),
  }
}

/** `session list --format json` may print a bare array or wrap it in an object. */
export function parseSessionList(stdout: string): SessionInfo[] {
  const parsed = tryOr(() => JSON.parse(stdout) as unknown, null)
  const raw = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.sessions)
      ? parsed.sessions
      : []
  const sessions: SessionInfo[] = []
  for (const entry of raw) {
    const session = sessionFrom(entry)
    if (session !== null) sessions.push(session)
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_HARNESS_SESSIONS)
}

export function listOpencodeSessions(command: string, projectRoot: string): SessionInfo[] {
  const argv = [command, "session", "list", "--format", "json", "--max-count", String(MAX_HARNESS_SESSIONS)]
  const stdout = tryOr(() => {
    const proc = Bun.spawnSync(argv, {
      cwd: projectRoot,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      env: { ...process.env },
    })
    return proc.exitCode === 0 ? proc.stdout.toString() : ""
  }, "")
  return parseSessionList(stdout)
}
