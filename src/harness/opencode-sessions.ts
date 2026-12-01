// Reading opencode's session list. The walk continues the developer's own
// conversation, so this is how chert finds the newest one for a project and how
// the conversation picker sees sessions started from other directories.

import { tryOr } from "../best-effort"
import { MAX_HARNESS_SESSIONS } from "../limits"
import { isRecord } from "./json"
import { authHeaders, readOpencodeService } from "./opencode-mcp"
import type { SessionInfo } from "./types"

/** opencode reports `updated` in seconds, milliseconds, or an ISO string. */
function toMillis(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value
  }
  if (typeof value === "string") return tryOr(() => Date.parse(value), 0)
  return 0
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function sessionFrom(raw: unknown): SessionInfo | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id).trim()
  if (id === "") return null
  const directory = text(raw.directory)
  return {
    id,
    title: text(raw.title),
    updatedAt: toMillis(raw.updated),
    ...(directory === "" ? {} : { directory }),
  }
}

/** One entry from the service API, which carries location, model and status. */
function serviceSessionFrom(raw: unknown): SessionInfo | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id).trim()
  if (id === "") return null
  // Subagent sessions and archived sessions are not conversations to continue.
  if (text(raw.parentID) !== "") return null
  const time = isRecord(raw.time) ? raw.time : {}
  if (typeof time.archived === "number" && time.archived > 0) return null
  const location = isRecord(raw.location) ? raw.location : {}
  const model = isRecord(raw.model) ? raw.model : {}
  const provider = text(model.providerID)
  const modelId = text(model.id)
  const busy = typeof time.busy === "number" ? time.busy : 0
  const idle = typeof time.idle === "number" ? time.idle : 0
  const directory = text(location.directory)
  return {
    id,
    title: text(raw.title),
    updatedAt: toMillis(time.updated ?? raw.updated),
    ...(directory === "" ? {} : { directory }),
    ...(provider === "" || modelId === "" ? {} : { model: `${provider}/${modelId}` }),
    running: busy > idle,
  }
}

function newest(sessions: SessionInfo[], runningFirst = false): SessionInfo[] {
  const rank = (session: SessionInfo): number => (session.running === true ? 1 : 0)
  return sessions
    .sort((a, b) =>
      runningFirst ? rank(b) - rank(a) || b.updatedAt - a.updatedAt : b.updatedAt - a.updatedAt,
    )
    .slice(0, MAX_HARNESS_SESSIONS)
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
  return newest(sessions)
}

/** The service's `/api/session` answer: running conversations first. */
export function parseServiceSessionList(raw: unknown): SessionInfo[] {
  const entries = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.data)
      ? raw.data
      : []
  const sessions: SessionInfo[] = []
  for (const entry of entries) {
    const session = serviceSessionFrom(entry)
    if (session !== null) sessions.push(session)
  }
  return newest(sessions, true)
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

/**
 * Every conversation opencode knows, across project directories, so the picker
 * can offer the conversation the user is actually in. Falls back to the CLI's
 * project-scoped list when the service is not reachable.
 */
export async function listOpencodeConversations(
  command: string,
  projectRoot: string,
): Promise<SessionInfo[]> {
  const service = readOpencodeService()
  if (service !== null) {
    const query = new URLSearchParams({
      // No limit: the local sort puts running conversations first, and a
      // server-side cap would drop an older one before we see it. The parser
      // trims to MAX_HARNESS_SESSIONS.
      order: "desc",
      parentID: "null",
      archived: "false",
    })
    try {
      const response = await fetch(`${service.url}/api/session?${query}`, {
        headers: authHeaders(service),
        signal: AbortSignal.timeout(2500),
      })
      if (response.ok) {
        const sessions = parseServiceSessionList(await response.json())
        if (sessions.length > 0) return sessions
      }
    } catch {
      // The service may be starting; the CLI list is still useful.
    }
  }
  return listOpencodeSessions(command, projectRoot)
}
