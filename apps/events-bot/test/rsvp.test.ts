import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { saveEvent } from "@/lib/events-store"
import { findMember, findRsvp } from "@/lib/rsvp-store"
import {
  autocomplete,
  button,
  command,
  createDiscordSigner,
  formSubmission,
  MEMBER,
} from "./support/discord-requests"
import {
  LOG_CHANNEL,
  NOW,
  setupInteractions,
  storedEvent,
} from "./support/interaction-harness"

const FORM = "rsvp-form:an-1"
const ROSA = {
  first_name: "Rosa",
  last_name: "Parks",
  email: "rosa@example.com",
  phone: "",
}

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

const withEvent = async (options?: Parameters<typeof setupInteractions>[1]) => {
  const harness = setupInteractions(signer, options)
  await saveEvent(harness.db, storedEvent())
  return harness
}

describe("RSVP button", () => {
  it("opens the form for someone the bot doesn't remember", async () => {
    const { send } = await withEvent()

    const body = await (await send(button("rsvp:an-1"))).json()

    expect(body.type).toBe(9)
    expect(body.data.custom_id).toBe(FORM)
    expect(body.data.components).toHaveLength(5)
    // Discord itself blocks sending the form without these.
    const required = body.data.components
      .filter(
        (label: { component: { required?: boolean } }) =>
          label.component.required
      )
      .map(
        (label: { component: { custom_id: string } }) =>
          label.component.custom_id
      )
    expect(required).toEqual(["first_name", "last_name", "email"])
    const remember = body.data.components[4]
    expect(remember.component).toEqual({ type: 23, custom_id: "remember" })
  })

  it("won't take RSVPs for an event that's been taken down", async () => {
    const { db, send } = setupInteractions(signer)
    await saveEvent(db, storedEvent({ state: "removed" }))

    const body = await (await send(button("rsvp:an-1"))).json()
    expect(body.data.content).toBe("This event isn't taking RSVPs any more.")
  })

  it("tells someone who's already going, with a way to cancel", async () => {
    const { send, sendAndSettle } = await withEvent()
    await sendAndSettle(formSubmission(FORM, ROSA, false))

    const body = await (await send(button("rsvp:an-1"))).json()

    expect(body.data.content).toContain("already going")
    expect(JSON.stringify(body.data.components)).toContain("cancel-rsvp:an-1")
  })
})

describe("RSVP form", () => {
  it("sends the RSVP to Action Network and keeps no contact details", async () => {
    const { apis, db, sendAndSettle } = await withEvent()

    const body = await sendAndSettle(
      formSubmission(FORM, { ...ROSA, phone: "(757) 555-1234" }, false)
    )

    expect(body).toEqual({ type: 5, data: { flags: 64 } })
    expect(apis.attendancePosts).toEqual([
      {
        eventId: "an-1",
        body: {
          person: {
            given_name: "Rosa",
            family_name: "Parks",
            email_addresses: [{ address: "rosa@example.com" }],
            phone_numbers: [{ number: "7575551234" }],
          },
          triggers: { autoresponse: { enabled: true } },
        },
      },
    ])
    expect(apis.replyEdits[0].content).toContain(
      "You're going to **Chapter meeting**"
    )
    expect(await findRsvp(db, MEMBER, "an-1")).toMatchObject({
      an_person_id: "person-rosa@example.com",
      an_attendance_id: "attendance-1",
    })
    expect(await findMember(db, MEMBER)).toBeNull()
  })

  it("remembers someone who ticks Remember me, then RSVPs them in one click", async () => {
    const { apis, db, sendAndSettle } = await withEvent()
    await saveEvent(db, storedEvent({ an_id: "an-2", title: "Reading group" }))

    await sendAndSettle(formSubmission(FORM, ROSA, true))
    expect(apis.replyEdits[0].content).toContain("Next time it's one click")

    const body = await sendAndSettle(button("rsvp:an-2"))

    expect(body).toEqual({ type: 5, data: { flags: 64 } })
    expect(apis.attendancePosts[1]).toMatchObject({
      eventId: "an-2",
      body: {
        person: {
          given_name: "Rosa",
          email_addresses: [{ address: "rosa@example.com" }],
        },
      },
    })
    expect(apis.replyEdits[1].content).toContain("Reading group")
  })

  it("requires an email, even with a phone number", async () => {
    const { apis, send } = await withEvent()

    const body = await (
      await send(
        formSubmission(
          FORM,
          { ...ROSA, email: "", phone: "757-555-1234" },
          false
        )
      )
    ).json()

    expect(body.data.content).toContain("needs your email address")
    expect(JSON.stringify(body.data.components)).toContain("Try again")
    expect(apis.attendancePosts).toHaveLength(0)
  })

  it("rejects a phone number that isn't 10 digits", async () => {
    const { send } = await withEvent()

    const body = await (
      await send(formSubmission(FORM, { ...ROSA, phone: "555-1234" }, false))
    ).json()
    expect(body.data.content).toContain("10 digits")
  })

  it("never sends anything to Action Network from staging", async () => {
    const { apis, db, sendAndSettle } = await withEvent({
      environment: "staging",
    })

    await sendAndSettle(formSubmission(FORM, ROSA, false))

    expect(apis.attendancePosts).toHaveLength(0)
    expect(apis.replyEdits[0].content).toContain("Staging")
    expect(await findRsvp(db, MEMBER, "an-1")).not.toBeNull()
  })

  it("points to the event page if Action Network fails", async () => {
    const { apis, sendAndSettle } = await withEvent()
    apis.failActionNetwork(500)

    await sendAndSettle(formSubmission(FORM, ROSA, false))

    expect(apis.replyEdits[0].content).toContain(
      "Couldn't reach Action Network"
    )
    expect(apis.replyEdits[0].content).toContain(
      "https://actionnetwork.org/events/chapter-meeting"
    )
  })
})

describe("Cancel", () => {
  it("drops the RSVP and posts a card for organizers to act on", async () => {
    const { apis, db, sendAndSettle } = await withEvent({
      logChannel: LOG_CHANNEL,
    })
    await sendAndSettle(formSubmission(FORM, ROSA, false))

    const body = await sendAndSettle(button("cancel-rsvp:an-1"))

    expect(body).toEqual({ type: 6 })
    expect(await findRsvp(db, MEMBER, "an-1")).toBeNull()
    const notice = [...apis.messages.values()].find((message) =>
      message.embeds?.[0]?.title?.includes("Remove an RSVP")
    )
    expect(notice?.content).toBeUndefined()
    expect(notice?.allowed_mentions).toEqual({ parse: [] })
    expect(notice?.embeds?.[0].description).toContain(
      `<@${MEMBER}> (Rosa Parks) cancelled their RSVP for **Chapter meeting**`
    )
    const buttons = JSON.stringify(notice?.components)
    expect(buttons).toContain(
      '"url":"https://admin.actionnetwork.org/events/chapter-meeting/manage#tab_delivery"'
    )
    expect(buttons).toContain('"custom_id":"rsvp-removed:an-1"')
    expect(apis.replyEdits.at(-1)?.content).toContain(
      "An organizer will take you off"
    )
  })

  it("pings the organizer role when one is set, and only that role", async () => {
    const { apis, sendAndSettle } = await withEvent({
      logChannel: LOG_CHANNEL,
      organizerRole: "role-organizers",
    })
    await sendAndSettle(formSubmission(FORM, ROSA, false))

    await sendAndSettle(button("cancel-rsvp:an-1"))

    const notice = [...apis.messages.values()].find((message) => message.embeds)
    expect(notice?.content).toBe(
      "<@&role-organizers> An RSVP needs removing in Action Network."
    )
    expect(notice?.allowed_mentions).toEqual({ roles: ["role-organizers"] })
  })

  it("greys the card out and says who handled it when Done is pressed", async () => {
    const { send } = await withEvent({ logChannel: LOG_CHANNEL })
    const notice = {
      id: "notice-1",
      embeds: [
        {
          title: "🚫 Remove an RSVP in Action Network",
          description: `<@member-2> cancelled their RSVP for **Chapter meeting**.\nOn the event's RSVPs tab, tick their name…`,
        },
      ],
    }

    const body = await (
      await send(button("rsvp-removed:an-1", { userId: "organizer-1" }, notice))
    ).json()

    expect(body.type).toBe(7)
    expect(body.data.components).toEqual([])
    const [card] = body.data.embeds
    expect(card.title).toBe("✅ RSVP removed in Action Network")
    expect(card.color).toBe(0x80848e)
    expect(card.description).toBe(
      `<@member-2> cancelled their RSVP for **Chapter meeting**.\nRemoved by <@organizer-1> <t:${NOW.getTime() / 1000}:R>.`
    )
  })

  it("tells the member to ask an organizer when there's no log channel", async () => {
    const { apis, sendAndSettle } = await withEvent()
    await sendAndSettle(formSubmission(FORM, ROSA, false))

    await sendAndSettle(button("cancel-rsvp:an-1"))

    expect(apis.messages.size).toBe(0)
    expect(apis.replyEdits.at(-1)?.content).toContain("let an organizer know")
  })
})

describe("/myrsvps and /forgetme", () => {
  it("lists upcoming RSVPs with a cancel button for each", async () => {
    const { send, sendAndSettle } = await withEvent()
    await sendAndSettle(formSubmission(FORM, ROSA, true))

    const body = await (await send(command("myrsvps"))).json()

    expect(body.data.flags).toBe(64)
    expect(body.data.content).toContain("Chapter meeting")
    expect(body.data.content).toContain("One-click RSVP is on")
    expect(JSON.stringify(body.data.components)).toContain("cancel-rsvp:an-1")
  })

  it("forgets the member and their RSVPs", async () => {
    const { db, send, sendAndSettle } = await withEvent()
    await sendAndSettle(formSubmission(FORM, ROSA, true))

    const body = await (await send(command("forgetme"))).json()

    expect(body.data.content).toContain("One-click RSVP is off")
    expect(await findMember(db, MEMBER)).toBeNull()
    expect(await findRsvp(db, MEMBER, "an-1")).toBeNull()
  })
})

describe("/rsvp", () => {
  it("suggests matching events as the member types", async () => {
    const { send } = await withEvent()

    const body = await (await send(autocomplete("rsvp", "chap"))).json()

    expect(body).toEqual({
      type: 8,
      data: {
        choices: [{ name: "Chapter meeting · Wed Dec 9", value: "an-1" }],
      },
    })
  })

  it("opens the form for the chosen event", async () => {
    const { send } = await withEvent()

    const body = await (
      await send(command("rsvp", [{ name: "event", type: 3, value: "an-1" }]))
    ).json()
    expect(body.type).toBe(9)
  })
})
