import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { setState } from "@/lib/bot-state"
import { SYNC_COMMAND_ID_KEY } from "@/lib/commands"
import type { CommandAccess } from "@/types"
import {
  command,
  createDiscordSigner,
  GUILD,
  MEMBER,
} from "./support/discord-requests"
import {
  LOG_CHANNEL,
  NOW,
  setupInteractions,
} from "./support/interaction-harness"

const SYNC_ID = "command-sync"
const ORGANIZERS = "role-organizers"
const ROLE = 1
const USER = 2

let signer: Awaited<ReturnType<typeof createDiscordSigner>>

beforeAll(async () => {
  signer = await createDiscordSigner()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const allow = (id: string, type: number, permission = true) => ({
  id,
  type,
  permission,
})

/** /events-help for a member, with /sync's access as admins left it. */
const askForHelp = async (
  member: { roles?: string[]; permissions?: string },
  access: CommandAccess[] = []
) => {
  const harness = setupInteractions(signer, { logChannel: LOG_CHANNEL })
  await setState(harness.db, SYNC_COMMAND_ID_KEY, SYNC_ID)
  harness.apis.setCommandAccess(access)

  const body = await harness.sendAndSettle(command("events-help", [], member))
  const [help] = harness.apis.replyEdits
  return { ...harness, body, help, text: JSON.stringify(help) }
}

describe("/events-help", () => {
  it("walks a member through events, RSVPs and privacy, privately", async () => {
    const { body, help, text } = await askForHelp({})

    expect(body).toEqual({ type: 5, data: { flags: 64 } })
    const titles = help.embeds?.[0].fields?.map((field) => field.name)
    expect(titles).toEqual([
      "📅 What's coming up",
      "✋ RSVP",
      "📋 Your RSVPs",
      "🗓️ Calendars and reminders",
      "🔒 Your info",
    ])
    for (const name of ["/events", "/rsvp", "/myrsvps", "/forgetme"]) {
      expect(text).toContain(name)
    }
  })

  it("never mentions /sync to someone who can't run it", async () => {
    const { text } = await askForHelp({ roles: ["role-members"] }, [
      { id: SYNC_ID, permissions: [allow(ORGANIZERS, ROLE)] },
    ])
    expect(text).not.toContain("sync")
    expect(text).not.toContain("organizers")
  })

  it("explains /sync, and how to share it, to admins", async () => {
    const { apis, text } = await askForHelp({ permissions: "8" })

    expect(text).toContain("For organizers")
    expect(text).toContain("/sync")
    expect(text).toContain(`<#${LOG_CHANNEL}>`)
    expect(text).toContain("Server Settings → Integrations")
    expect(apis.calls.some((call) => call.endsWith("/permissions"))).toBe(false)
  })

  it("explains /sync to a role an admin granted it to", async () => {
    const { text } = await askForHelp({ roles: [ORGANIZERS] }, [
      { id: SYNC_ID, permissions: [allow(ORGANIZERS, ROLE)] },
    ])

    expect(text).toContain("/sync")
    expect(text).not.toContain("Server Settings → Integrations")
  })

  it("explains /sync to a member granted it individually", async () => {
    const { text } = await askForHelp({}, [
      { id: SYNC_ID, permissions: [allow(MEMBER, USER)] },
    ])
    expect(text).toContain("/sync")
  })

  it("follows app-wide access when /sync has none of its own", async () => {
    const { text } = await askForHelp({ roles: [ORGANIZERS] }, [
      { id: "app-1", permissions: [allow(ORGANIZERS, ROLE)] },
    ])
    expect(text).toContain("/sync")
  })

  it("lets /sync's own settings beat app-wide ones", async () => {
    const { text } = await askForHelp({ roles: [ORGANIZERS] }, [
      { id: "app-1", permissions: [allow(ORGANIZERS, ROLE)] },
      { id: SYNC_ID, permissions: [allow(ORGANIZERS, ROLE, false)] },
    ])
    expect(text).not.toContain("/sync")
  })

  it("lets a member's own setting beat their roles'", async () => {
    const { text } = await askForHelp({ roles: [ORGANIZERS] }, [
      {
        id: SYNC_ID,
        permissions: [allow(ORGANIZERS, ROLE), allow(MEMBER, USER, false)],
      },
    ])
    expect(text).not.toContain("/sync")
  })

  it("explains /sync when everyone was given it", async () => {
    const { text } = await askForHelp({}, [
      { id: SYNC_ID, permissions: [allow(GUILD, ROLE)] },
    ])
    expect(text).toContain("/sync")
  })

  it("leaves /sync out if Discord won't say who can use it", async () => {
    const harness = setupInteractions(signer)
    await setState(harness.db, SYNC_COMMAND_ID_KEY, SYNC_ID)
    harness.apis.setCommandAccess([
      { id: SYNC_ID, permissions: [allow(MEMBER, USER)] },
    ])
    harness.apis.failCommandAccess(403)

    await harness.sendAndSettle(command("events-help"))

    const text = JSON.stringify(harness.apis.replyEdits[0])
    expect(text).toContain("✋ RSVP")
    expect(text).not.toContain("/sync")
  })
})
