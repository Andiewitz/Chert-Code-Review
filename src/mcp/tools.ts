// The read-only tools chert exposes to the review session. They read a live
// snapshot supplied by the TUI; nothing here can approve, edit or persist.

import type { ReviewFile, ReviewSource } from "../git"
import { MAX_MCP_DIFF_CHARS } from "../limits"
import { reviewGuidelines } from "../review/guidelines"
import type { WalkMode } from "../review/state"

export interface ReviewApproval {
  path: string
  approvedAt: number
}

export interface ReviewPlanEntry {
  path: string
  reason: string
}

/** What the tools may read at the moment of a call. */
export interface ReviewSnapshot {
  projectRoot: string
  sourceLabel: string
  sourceKind: ReviewSource["kind"]
  sessionId: string | null
  mode: WalkMode | null
  files: ReviewFile[]
  approvals: ReviewApproval[]
  plan: ReviewPlanEntry[]
  position: number
}

/** The TUI provides this; `diff` returns null for a path outside the review. */
export interface ReviewToolSource {
  snapshot(): ReviewSnapshot
  diff(path: string): string | null
}

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface ToolResult {
  text: string
  isError: boolean
}

const NO_INPUT = {
  type: "object",
  properties: {},
  additionalProperties: false,
} as const

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: "chert_review_state",
    description:
      "Current chert review: source, changed files, which files the human approved, and the agent's reading order.",
    inputSchema: NO_INPUT,
  },
  {
    name: "chert_file_diff",
    description:
      "The unified diff for one changed file in the current review. Use a path returned by chert_review_state.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Repository-relative path from chert_review_state." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "chert_guidelines",
    description: "The review contract: read-only, anchors must match the diff, approvals belong to the human.",
    inputSchema: NO_INPUT,
  },
]

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function error(text: string): ToolResult {
  return { text, isError: true }
}

function reviewState(source: ReviewToolSource): ToolResult {
  const snapshot = source.snapshot()
  const approved = new Map(snapshot.approvals.map((entry) => [entry.path, entry.approvedAt]))
  const files = snapshot.files.map((file) => ({
    path: file.path,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    approved: approved.has(file.path),
    approvedAt: approved.get(file.path) ?? null,
  }))
  return {
    text: json({
      project: snapshot.projectRoot,
      source: { label: snapshot.sourceLabel, kind: snapshot.sourceKind },
      session: { id: snapshot.sessionId, mode: snapshot.mode },
      counts: {
        total: files.length,
        approved: files.filter((file) => file.approved).length,
      },
      plan: { position: snapshot.position, order: snapshot.plan },
      files,
    }),
    isError: false,
  }
}

function fileDiff(source: ReviewToolSource, args: unknown): ToolResult {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return error("Expected an object with a path.")
  }
  const path = (args as Record<string, unknown>).path
  if (typeof path !== "string" || path.trim() === "") {
    return error("Expected a non-empty path.")
  }
  const wanted = path.trim()
  const patch = source.diff(wanted)
  if (patch === null) return error(`No changed file at ${wanted} in this review.`)
  const truncated = patch.length > MAX_MCP_DIFF_CHARS
  return {
    text: json({
      path: wanted,
      truncated,
      patch: truncated ? `${patch.slice(0, MAX_MCP_DIFF_CHARS)}\n… diff clipped` : patch,
    }),
    isError: false,
  }
}

/** Dispatch one tools/call. Unknown tools and bad input are tool errors. */
export function callTool(source: ReviewToolSource, name: string, args: unknown): ToolResult {
  switch (name) {
    case "chert_review_state":
      return reviewState(source)
    case "chert_file_diff":
      return fileDiff(source, args)
    case "chert_guidelines":
      return { text: json(reviewGuidelines()), isError: false }
    default:
      return error(`Unknown chert tool: ${name}`)
  }
}
