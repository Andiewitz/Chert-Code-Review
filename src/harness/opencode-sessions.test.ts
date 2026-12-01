import { describe, expect, test } from "bun:test"
import { parseSessionList, parseServiceSessionList } from "./opencode-sessions"

describe("parseSessionList", () => {
  test("sorts newest first and accepts a wrapped list", () => {
    const stdout = JSON.stringify({
      sessions: [
        { id: "a", title: "A", updated: 1 },
        { id: "b", title: "B", updated: 3 },
        { id: "c", title: "C", updated: 2 },
      ],
    })
    expect(parseSessionList(stdout).map((session) => session.id)).toEqual(["b", "c", "a"])
  })

  test("caps the list and drops entries without an id", () => {
    const sessions = Array.from({ length: 25 }, (_unused, index) => ({
      id: `ses_${index}`,
      title: "",
      updated: index,
    }))
    sessions.push({ id: "", title: "nameless", updated: 99 })
    const parsed = parseSessionList(JSON.stringify(sessions))
    expect(parsed).toHaveLength(20)
    expect(parsed[0].id).toBe("ses_24")
  })

  test("returns nothing for output that is not a list", () => {
    expect(parseSessionList("")).toEqual([])
    expect(parseSessionList("[]")).toEqual([])
  })
})

describe("parseServiceSessionList", () => {
  test("keeps running conversations first, then the most recent", () => {
    const sessions = parseServiceSessionList({
      data: [
        {
          id: "ses_idle_new",
          title: "idle new",
          time: { created: 1000, updated: 5000, busy: 1000, idle: 5000 },
          location: { directory: "/repo" },
        },
        {
          id: "ses_running_old",
          title: "running old",
          time: { created: 1000, updated: 2000, busy: 3000, idle: 2000 },
          location: { directory: "/other" },
          model: { providerID: "opencode", id: "beam-free" },
        },
        {
          id: "ses_idle_old",
          title: "idle old",
          time: { created: 1000, updated: 3000, busy: 1000, idle: 3000 },
          location: { directory: "/repo" },
        },
      ],
    })
    expect(sessions.map((session) => session.id)).toEqual([
      "ses_running_old",
      "ses_idle_new",
      "ses_idle_old",
    ])
    expect(sessions[0]).toMatchObject({
      directory: "/other",
      model: "opencode/beam-free",
      running: true,
    })
  })

  test("drops subagent and archived sessions", () => {
    const sessions = parseServiceSessionList([
      { id: "ses_top", title: "top", time: { updated: 10 } },
      { id: "ses_child", title: "child", parentID: "ses_top", time: { updated: 20 } },
      { id: "ses_archived", title: "archived", time: { updated: 30, archived: 40 } },
    ])
    expect(sessions.map((session) => session.id)).toEqual(["ses_top"])
  })

  test("tolerates a bare array and missing fields", () => {
    expect(parseServiceSessionList([{ id: "ses_a" }])).toEqual([
      { id: "ses_a", title: "", updatedAt: 0, running: false },
    ])
    expect(parseServiceSessionList(null)).toEqual([])
    expect(parseServiceSessionList({ data: "nope" })).toEqual([])
  })
})

