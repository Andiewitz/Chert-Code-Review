// Registering chert's review tools with the running opencode service.
//
// opencode has no config flag for "add this MCP server for one run", but its
// background service exposes a runtime MCP API. The registration is scoped to a
// project directory and removed when the walk ends, so the user's opencode.json
// is never touched.

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { tryOr } from "../best-effort"
import { isRecord } from "./json"
import { resolveServerUrl } from "./opencode-server"

export interface OpencodeService {
  url: string
  /** Basic-auth password for the service. Empty when it needs none. */
  password: string
}

export interface McpRegistration {
  name: string
  remove(): Promise<void>
}

export interface RegisterMcpOptions {
  service: OpencodeService
  directory: string
  name: string
  /** chert's MCP endpoint. */
  url: string
  token: string
}

function serviceFile(): string {
  const state = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")
  return join(state, "opencode", "service.json")
}

/**
 * The service chert should talk to: an explicit CHERT_OPENCODE_SERVER when set,
 * otherwise opencode's own background service from service.json.
 */
export function readOpencodeService(): OpencodeService | null {
  const configured = resolveServerUrl(process.env.CHERT_OPENCODE_SERVER)
  if (configured !== null) {
    return { url: configured, password: process.env.OPENCODE_PASSWORD ?? "" }
  }
  const raw = tryOr(() => JSON.parse(readFileSync(serviceFile(), "utf8")) as unknown, null)
  if (!isRecord(raw)) return null
  const url = typeof raw.url === "string" ? raw.url : ""
  if (url === "") return null
  return { url, password: typeof raw.password === "string" ? raw.password : "" }
}

export function authHeaders(service: OpencodeService): Record<string, string> {
  const encoded = Buffer.from(`opencode:${service.password}`).toString("base64")
  return { authorization: `Basic ${encoded}` }
}

async function serviceAlive(service: OpencodeService): Promise<boolean> {
  try {
    const response = await fetch(`${service.url}/api/mcp`, {
      headers: authHeaders(service),
      signal: AbortSignal.timeout(2000),
    })
    return response.ok
  } catch {
    return false
  }
}

interface McpStatus {
  status: string
  error?: string
}

async function mcpStatus(
  service: OpencodeService,
  name: string,
  directory: string,
): Promise<McpStatus | null> {
  const query = new URLSearchParams({ "location[directory]": directory })
  const response = await fetch(`${service.url}/api/mcp?${query}`, { headers: authHeaders(service) })
  if (!response.ok) return null
  const body = (await response.json().catch(() => null)) as unknown
  if (!isRecord(body) || !Array.isArray(body.data)) return null
  for (const entry of body.data) {
    if (!isRecord(entry) || entry.name !== name || !isRecord(entry.status)) continue
    return {
      status: typeof entry.status.status === "string" ? entry.status.status : "",
      error: typeof entry.status.error === "string" ? entry.status.error : undefined,
    }
  }
  return null
}

/** opencode connects asynchronously; a run only sees tools that are ready. */
async function waitForConnection(
  service: OpencodeService,
  name: string,
  directory: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const status = await mcpStatus(service, name, directory)
    if (status?.status === "connected") return
    if (status?.status === "failed") {
      throw new Error(`opencode could not connect the review tools${status.error ? `: ${status.error}` : ""}`)
    }
    await Bun.sleep(150)
  }
  throw new Error("opencode did not connect the review tools in time")
}

/**
 * Read the service, starting opencode's background service when there is no
 * live one. Returns null when the service cannot be reached; the walk then
 * continues without the tools.
 */
export async function ensureOpencodeService(command = "opencode"): Promise<OpencodeService | null> {
  const found = readOpencodeService()
  if (found !== null && (await serviceAlive(found))) return found
  tryOr(() => {
    Bun.spawnSync([command, "service", "start"], {
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      env: { ...process.env },
    })
  }, null)
  const started = readOpencodeService()
  if (started === null) return null
  return (await serviceAlive(started)) ? started : null
}

/**
 * Add the MCP server for one project directory. Throws with opencode's answer
 * when the runtime API refuses it, so the caller can report or ignore it.
 */
export async function registerReviewMcpServer(options: RegisterMcpOptions): Promise<McpRegistration> {
  const query = new URLSearchParams({ "location[directory]": options.directory })
  const endpoint = `${options.service.url}/api/experimental/mcp/${encodeURIComponent(options.name)}?${query}`
  const remove = async (): Promise<void> => {
    await fetch(endpoint, { method: "DELETE", headers: authHeaders(options.service) }).catch(() => undefined)
  }
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: { ...authHeaders(options.service), "content-type": "application/json" },
    body: JSON.stringify({
      config: {
        type: "remote",
        url: options.url,
        headers: { authorization: `Bearer ${options.token}` },
        // chert speaks the initialize handshake, up to 2025-11-25.
        protocol: "legacy",
      },
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => "")
    const detail = body.trim() === "" ? "" : `: ${body.trim().slice(0, 200)}`
    throw new Error(`opencode refused the review tools (${response.status})${detail}`)
  }
  try {
    await waitForConnection(options.service, options.name, options.directory)
  } catch (error) {
    await remove()
    throw error
  }
  return {
    name: options.name,
    remove,
  }
}
