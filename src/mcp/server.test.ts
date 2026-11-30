import { afterEach, describe, expect, test } from "bun:test"
import { startReviewMcpServer } from "./server"
import type { ReviewMcpServer } from "./server"
import type { ReviewToolSource } from "./tools"

const source: ReviewToolSource = {
  snapshot: () => ({
    projectRoot: "/repo",
    sourceLabel: "working tree",
    sourceKind: "working",
    sessionId: "ses_author",
    mode: "author-context",
    files: [{ path: "a.ts", status: "modified", additions: 1, deletions: 1 }],
    approvals: [],
    plan: [{ path: "a.ts", reason: "only file" }],
    position: 0,
  }),
  diff: (path) => (path === "a.ts" ? "diff --git a/a.ts b/a.ts\n+const b = 20\n" : null),
}

let server: ReviewMcpServer | null = null

afterEach(() => {
  server?.close()
  server = null
})

function start(): ReviewMcpServer {
  server = startReviewMcpServer(source, { token: "test-token" })
  return server
}

async function rpc(
  target: ReviewMcpServer,
  body: unknown,
  token = target.token,
): Promise<{ status: number; headers: Headers; json: unknown }> {
  const response = await fetch(target.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    json: text === "" ? null : (JSON.parse(text) as unknown),
  }
}

describe("chert MCP server", () => {
  test("initializes with the client's protocol and names itself", async () => {
    const target = start()
    const answer = await rpc(target, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "opencode" } },
    })
    expect(answer.status).toBe(200)
    expect(answer.headers.get("mcp-session-id")).toStartWith("chert-")
    const message = answer.json as {
      result: { protocolVersion: string; capabilities: { tools: object }; serverInfo: { name: string } }
    }
    expect(message.result.protocolVersion).toBe("2025-11-25")
    expect(message.result.capabilities.tools).toEqual({})
    expect(message.result.serverInfo.name).toBe("chert")
  })

  test("lists tools and calls one", async () => {
    const target = start()
    const listed = await rpc(target, { jsonrpc: "2.0", id: 2, method: "tools/list" })
    const tools = (listed.json as { result: { tools: { name: string }[] } }).result.tools
    expect(tools.map((tool) => tool.name)).toContain("chert_review_state")

    const called = await rpc(target, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "chert_file_diff", arguments: { path: "a.ts" } },
    })
    const result = (called.json as { result: { content: { text: string }[]; isError: boolean } }).result
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.content[0].text)).toMatchObject({ path: "a.ts" })
  })

  test("answers notifications with 202 and no body", async () => {
    const target = start()
    const answer = await rpc(target, { jsonrpc: "2.0", method: "notifications/initialized" })
    expect(answer.status).toBe(202)
    expect(answer.json).toBeNull()
  })

  test("rejects a missing or wrong token", async () => {
    const target = start()
    const response = await fetch(target.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
    expect(response.status).toBe(401)
  })

  test("accepts the token header used by the registration", async () => {
    const target = start()
    const response = await fetch(target.url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chert-token": target.token },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    })
    expect(response.status).toBe(200)
  })

  test("answers GET for liveness and DELETE for shutdown", async () => {
    const target = start()
    const live = await fetch(target.url, { headers: { authorization: `Bearer ${target.token}` } })
    expect(live.status).toBe(200)
    const closed = await fetch(target.url, {
      method: "DELETE",
      headers: { authorization: `Bearer ${target.token}` },
    })
    expect(closed.status).toBe(204)
  })

  test("handles a JSON-RPC batch", async () => {
    const target = start()
    const answer = await rpc(target, [
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ])
    expect(Array.isArray(answer.json)).toBe(true)
    expect((answer.json as unknown[]).length).toBe(2)
  })
})
