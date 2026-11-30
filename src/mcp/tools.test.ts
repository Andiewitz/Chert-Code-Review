import { describe, expect, test } from "bun:test"
import { TOOLS, callTool } from "./tools"
import type { ReviewToolSource } from "./tools"

const source: ReviewToolSource = {
  snapshot: () => ({
    projectRoot: "/repo",
    sourceLabel: "working tree",
    sourceKind: "working",
    sessionId: "ses_author",
    mode: "author-context",
    files: [
      { path: "a.ts", status: "modified", additions: 1, deletions: 1 },
      { path: "b.ts", status: "added", additions: 3, deletions: 0 },
    ],
    approvals: [{ path: "a.ts", approvedAt: 123 }],
    plan: [{ path: "b.ts", reason: "start with the new file" }],
    position: 0,
  }),
  diff: (path) => (path === "a.ts" ? "diff --git a/a.ts b/a.ts\n+const b = 20\n" : null),
}

describe("chert MCP tools", () => {
  test("lists the three read-only tools", () => {
    expect(TOOLS.map((tool) => tool.name)).toEqual([
      "chert_review_state",
      "chert_file_diff",
      "chert_guidelines",
    ])
  })

  test("review state reports files, approvals and the plan", () => {
    const answer = callTool(source, "chert_review_state", {})
    expect(answer.isError).toBe(false)
    const state = JSON.parse(answer.text) as {
      project: string
      session: { id: string; mode: string }
      counts: { total: number; approved: number }
      plan: { position: number; order: { path: string; reason: string }[] }
      files: { path: string; approved: boolean; approvedAt: number | null }[]
    }
    expect(state.project).toBe("/repo")
    expect(state.session).toEqual({ id: "ses_author", mode: "author-context" })
    expect(state.counts).toEqual({ total: 2, approved: 1 })
    expect(state.plan).toEqual({ position: 0, order: [{ path: "b.ts", reason: "start with the new file" }] })
    expect(state.files[0]).toMatchObject({ path: "a.ts", approved: true, approvedAt: 123 })
    expect(state.files[1]).toMatchObject({ path: "b.ts", approved: false, approvedAt: null })
  })

  test("file diff returns the patch for a changed path", () => {
    const answer = callTool(source, "chert_file_diff", { path: "a.ts" })
    expect(answer.isError).toBe(false)
    expect(JSON.parse(answer.text)).toMatchObject({
      path: "a.ts",
      truncated: false,
      patch: "diff --git a/a.ts b/a.ts\n+const b = 20\n",
    })
  })

  test("file diff refuses a path outside the review", () => {
    const answer = callTool(source, "chert_file_diff", { path: "../secret" })
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain("No changed file at ../secret")
  })

  test("file diff requires a path", () => {
    expect(callTool(source, "chert_file_diff", {}).isError).toBe(true)
    expect(callTool(source, "chert_file_diff", null).isError).toBe(true)
  })

  test("guidelines expose the protocol and the review contract", () => {
    const answer = callTool(source, "chert_guidelines", {})
    expect(answer.isError).toBe(false)
    const guidelines = JSON.parse(answer.text) as { protocol: string; guidelines: string[] }
    expect(guidelines.protocol).toBe("chert-review/1")
    expect(guidelines.guidelines.length).toBeGreaterThan(4)
    expect(guidelines.guidelines.join("\n")).toContain("never approve")
    expect(guidelines.guidelines.join("\n")).toContain("exact text")
  })

  test("an unknown tool is a tool error, not a crash", () => {
    const answer = callTool(source, "chert_write_file", {})
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain("Unknown chert tool")
  })
})
