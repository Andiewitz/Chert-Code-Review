// Start the review's MCP server and register it with opencode. Registration is
// best-effort: a service that is not reachable must not block the review.

import { ensureOpencodeService, registerReviewMcpServer } from "../harness/opencode-mcp"
import { startReviewMcpServer } from "./server"
import type { ReviewToolSource } from "./tools"

export interface ReviewToolsHandle {
  url: string
  close(): void
}

export interface ReviewToolsStart {
  tools: ReviewToolsHandle | null
  /** Why the tools are unavailable, in words the TUI can show. */
  reason: string
}

export async function startReviewTools(
  source: ReviewToolSource,
  directory: string,
  command = "opencode",
): Promise<ReviewToolsStart> {
  const server = startReviewMcpServer(source)
  const service = await ensureOpencodeService(command)
  if (service === null) {
    server.close()
    return { tools: null, reason: "opencode's service is not reachable" }
  }
  try {
    const registration = await registerReviewMcpServer({
      service,
      directory,
      name: "chert",
      url: server.url,
      token: server.token,
    })
    let closed = false
    return {
      tools: {
        url: server.url,
        close: () => {
          if (closed) return
          closed = true
          void registration.remove().finally(() => server.close())
        },
      },
      reason: "",
    }
  } catch (error) {
    server.close()
    return { tools: null, reason: error instanceof Error ? error.message : String(error) }
  }
}
