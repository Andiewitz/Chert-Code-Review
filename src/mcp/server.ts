// A local, read-only MCP server for one review. It binds to loopback on a
// random port and requires a per-run bearer token, so registering it with
// opencode never opens the review to another machine.
//
// The transport is the streamable-HTTP subset opencode uses: JSON-RPC over
// POST, an empty GET for liveness, and DELETE for shutdown. Responses are plain
// JSON rather than SSE because every tool answers immediately.

import { VERSION } from "../version"
import { TOOLS, callTool } from "./tools"
import type { ReviewToolSource } from "./tools"

export interface ReviewMcpServerOptions {
  /** Fixed token for tests; a random one is generated otherwise. */
  token?: string
  hostname?: string
}

export interface ReviewMcpServer {
  /** The URL to register, including `/mcp`. */
  url: string
  token: string
  close(): void
}

interface RpcMessage {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  params?: unknown
}

const DEFAULT_PROTOCOL = "2025-11-25"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function result(id: unknown, value: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id: id ?? null, result: value }
}

function rpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } }
}

/** One JSON-RPC message; null means "notification, no response". */
function handleMessage(source: ReviewToolSource, raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return rpcError(null, -32600, "Invalid Request")
  const message = raw as RpcMessage
  const id = message.id
  const method = typeof message.method === "string" ? message.method : ""
  if (method === "") {
    return id === undefined ? null : rpcError(id, -32600, "Invalid Request")
  }
  switch (method) {
    case "initialize": {
      const params = isRecord(message.params) ? message.params : {}
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : DEFAULT_PROTOCOL
      return result(id, {
        protocolVersion: requested,
        capabilities: { tools: {} },
        serverInfo: { name: "chert", version: VERSION },
        instructions:
          "Read-only chert review tools. Call chert_guidelines first, then chert_review_state, then chert_file_diff for a changed path. Approvals belong to the human.",
      })
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return null
    case "ping":
      return result(id, {})
    case "tools/list":
      return result(id, { tools: TOOLS })
    case "tools/call": {
      const params = isRecord(message.params) ? message.params : {}
      const name = typeof params.name === "string" ? params.name : ""
      if (name === "") return rpcError(id, -32602, "Missing tool name")
      const answer = callTool(source, name, params.arguments)
      return result(id, { content: [{ type: "text", text: answer.text }], isError: answer.isError })
    }
    default:
      // A notification must never receive a response, even if unknown.
      if (id === undefined) return null
      return rpcError(id, -32601, `Method not found: ${method}`)
  }
}

function authorized(request: Request, token: string): boolean {
  return (
    request.headers.get("authorization") === `Bearer ${token}` ||
    request.headers.get("x-chert-token") === token
  )
}

/**
 * Start the review's MCP server. The caller owns `close`; the TUI calls it when
 * the walk ends so the port and token do not outlive the review.
 */
export function startReviewMcpServer(
  source: ReviewToolSource,
  options: ReviewMcpServerOptions = {},
): ReviewMcpServer {
  const token = options.token ?? crypto.randomUUID()
  const sessionId = `chert-${crypto.randomUUID()}`
  const headers = {
    "mcp-session-id": sessionId,
    "cache-control": "no-store",
  }

  const server = Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname !== "/mcp") return new Response("not found", { status: 404 })
      if (!authorized(request, token)) {
        return Response.json({ error: "unauthorized" }, { status: 401, headers })
      }
      // opencode probes with GET; a short text answer is enough and avoids
      // keeping an idle SSE stream open for the life of the review.
      if (request.method === "GET") {
        return new Response("chert mcp server", { status: 200, headers: { ...headers, "content-type": "text/plain" } })
      }
      if (request.method === "DELETE") return new Response(null, { status: 204, headers })
      if (request.method !== "POST") return new Response("method not allowed", { status: 405, headers })

      let body: unknown
      try {
        body = await request.json()
      } catch {
        return Response.json(rpcError(null, -32700, "Parse error"), { status: 400, headers })
      }
      const batch = Array.isArray(body)
      const messages: unknown[] = batch ? (body as unknown[]) : [body]
      const replies: Record<string, unknown>[] = []
      for (const message of messages) {
        const reply = handleMessage(source, message)
        if (reply !== null) replies.push(reply)
      }
      if (replies.length === 0) return new Response(null, { status: 202, headers })
      return Response.json(batch ? replies : replies[0], { headers })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    token,
    close: () => {
      void server.stop(true)
    },
  }
}
