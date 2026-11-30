// /walk: hand the review to the developer's opencode session. The command
// itself only parses the argument; the TUI owns the session and the harness.

import type { CommandContext } from "./context"

/** What a /walk argument asks for. No argument means the newest session. */
export interface WalkRequest {
  /** Continue this session instead of the project's newest. */
  sessionId?: string
  /** Start without author context. */
  fresh?: boolean
}

/**
 * `/walk` with no argument continues the newest session for this project;
 * `fresh` starts clean; anything else is a session id. The session keeps its
 * own model and conversation, so there is nothing else to choose.
 */
export function parseWalkArg(arg: string): WalkRequest {
  const trimmed = arg.trim()
  if (trimmed === "") return {}
  if (trimmed === "fresh") return { fresh: true }
  return { sessionId: trimmed }
}

export function walkCommand(ctx: CommandContext): void {
  if (!ctx.hasProject()) {
    ctx.showError("Open a project first: /cd <name or path>")
    return
  }
  ctx.startWalk(ctx.args)
}
