// The harness interface: what chert needs from a coding CLI in order to open
// the developer's session and ask structured questions through the protocol.
// Every adapter owns exactly one CLI, so there is one place that spawns it.

/**
 * No harness has a prompt flag for "open a session", so the session starts with
 * a trivial request. One wording for both adapters keeps them comparable.
 */
export const OPENING_PROMPT = "Reply with the single word: ready."

export interface SessionInfo {
  id: string
  title: string
  /** Unix milliseconds of the last update. */
  updatedAt: number
  /** The directory opencode records for the session, when known. */
  directory?: string
  /** `provider/model`, when opencode reports it. */
  model?: string
  /** The session is mid-run rather than idle. */
  running?: boolean
}

export interface HarnessDetection {
  available: boolean
  /** The CLI's version string, when it printed one. */
  version: string | null
  /** Why it is unavailable, in words the TUI can show. Absent when available. */
  reason?: string
}

export type HarnessMode = "author-context" | "fresh"

export interface StartOptions {
  projectRoot: string
  /**
   * The directory opencode records for a resumed session. Defaults to
   * `projectRoot`; a conversation started elsewhere keeps its own directory so
   * runtime MCP tools stay visible to it.
   */
  sessionDirectory?: string
  /** Session to open. Without one the review starts a fresh session. */
  baseSessionId?: string
  /**
   * Continue `baseSessionId` in place instead of forking it. The review's turns
   * become part of the developer's conversation, which is the point of `/walk`.
   */
  resume?: boolean
  /** Title for a session chert creates. Ignored when resuming. */
  title?: string
}

/** A live conversation chert can keep asking. */
export interface ReviewSession {
  /** The id every later call resumes. */
  id: string
  mode: HarnessMode
  /** Send one protocol request; resolves with the harness's text answer. */
  ask(request: string, schema?: Record<string, unknown>): Promise<string>
  /** Stop any process this session owns. Safe to call twice. */
  close(): void
}

export interface HarnessAdapter {
  id: string
  label: string
  /**
   * Whether the harness can be used right now. The opencode adapter also needs
   * its server, so this can be a network probe and is not cached forever.
   */
  detect(): Promise<HarnessDetection>
  /** Recent sessions for this project, newest first. Empty when unsupported. */
  listSessions(projectRoot: string): SessionInfo[]
  /** Sessions across projects, for the conversation picker. Optional. */
  listConversations?(projectRoot: string): Promise<SessionInfo[]>
  /** Open `baseSessionId` (forked or resumed), or start fresh. */
  start(options: StartOptions): Promise<ReviewSession>
  /** A single request that keeps no session, for plain prompts. */
  askOnce(projectRoot: string, request: string): Promise<string>
  /** Ids this CLI can run, for pinning a model. Empty when unsupported. */
  listModels?(): string[]
  /** One real call with `model`, so a pinned model is checked before it is saved. */
  probeModel?(model: string, projectRoot: string): Promise<string>
}
