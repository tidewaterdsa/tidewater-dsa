import type { EventsPage } from "@/lib/action-network"
import type {
  ActionNetworkEvent,
  ActionNetworkPerson,
  CommandAccess,
  CommandsBody,
  GuildEvent,
  MessageBody,
  ScheduledEventBody,
} from "@/types"

interface FakeScheduledEvent {
  guildEvent: GuildEvent
  /** Last body the bot sent; unset for events that were already there. */
  body?: ScheduledEventBody
}

interface AttendancePost {
  eventId: string
  body: {
    person: ActionNetworkPerson & {
      email_addresses?: { address: string }[]
      phone_numbers?: { number: string }[]
    }
    triggers?: { autoresponse?: { enabled?: boolean } }
  }
}

interface ExistingEvent {
  description: string
  userCount: number
  byBot: boolean
}

const creator = (bot: boolean) => ({
  id: bot ? "old-bot" : "organizer",
  username: bot ? "Old bot" : "Organizer",
  discriminator: "0",
  global_name: null,
  avatar: null,
  bot,
})

const notFound = () =>
  Response.json({ code: 10070, message: "Unknown" }, { status: 404 })

const noContent = () => new Response(null, { status: 204 })

/** Stands in for discord.com and actionnetwork.org behind a stubbed `fetch`. */
const createFakeApis = (initialEvents: ActionNetworkEvent[]) => {
  let nextId = 1
  let actionNetworkEvents = initialEvents
  let actionNetworkStatus = 200
  let commandAccess: CommandAccess[] = []
  let commandAccessStatus = 200
  let discordFailure: { method: string; path: RegExp; status: number } | null =
    null
  const events = new Map<string, FakeScheduledEvent>()
  const messages = new Map<string, MessageBody>()
  /** "METHOD /path" for every request, in order. */
  const calls: string[] = []
  /** Bodies sent to the bulk-overwrite commands endpoint. */
  const commandPuts: CommandsBody[] = []
  /** Edits to deferred interaction replies. */
  const replyEdits: MessageBody[] = []
  /** RSVPs sent to Action Network. */
  const attendancePosts: AttendancePost[] = []
  /** Action Network people, by ID. RSVPs add to it. */
  const people = new Map<string, ActionNetworkPerson>()

  const newId = () => String(nextId++)

  const toGuildEvent = (id: string, body: ScheduledEventBody): GuildEvent => ({
    id,
    description: body.description ?? null,
    entity_metadata: { location: body.entity_metadata?.location ?? "" },
    creator: creator(true),
    user_count: events.get(id)?.guildEvent.user_count ?? 0,
  })

  const scheduledEvents = (
    method: string,
    id: string | undefined,
    body: string
  ) => {
    if (method === "GET") {
      return Response.json([...events.values()].map((e) => e.guildEvent))
    }
    if (method === "POST") {
      const created = newId()
      const parsed = JSON.parse(body) as ScheduledEventBody
      events.set(created, {
        guildEvent: toGuildEvent(created, parsed),
        body: parsed,
      })
      return Response.json({ id: created })
    }
    if (!id || !events.has(id)) return notFound()
    if (method === "DELETE") {
      events.delete(id)
      return noContent()
    }
    const parsed = JSON.parse(body) as ScheduledEventBody
    events.set(id, { guildEvent: toGuildEvent(id, parsed), body: parsed })
    return Response.json({ id })
  }

  const channelMessages = (
    method: string,
    id: string | undefined,
    body: string
  ) => {
    if (method === "POST") {
      const created = newId()
      messages.set(created, JSON.parse(body) as MessageBody)
      return Response.json({ id: created })
    }
    if (!id || !messages.has(id)) return notFound()
    if (method === "DELETE") {
      messages.delete(id)
      return noContent()
    }
    messages.set(id, JSON.parse(body) as MessageBody)
    return Response.json({ id })
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? init.body : "{}"
    calls.push(`${method} ${url.pathname}`)

    if (url.hostname === "actionnetwork.org") {
      if (actionNetworkStatus !== 200) {
        return new Response("unavailable", { status: actionNetworkStatus })
      }

      const attendance = url.pathname.match(/\/events\/([^/]+)\/attendances$/)
      if (attendance && method === "POST") {
        const post: AttendancePost = {
          eventId: attendance[1],
          body: JSON.parse(body) as AttendancePost["body"],
        }
        attendancePosts.push(post)
        const { person } = post.body
        // Matches people by email or phone, like Action Network does.
        const personId = `person-${person.email_addresses?.[0]?.address ?? person.phone_numbers?.[0]?.number}`
        people.set(personId, person)
        return Response.json({
          identifiers: [`action_network:attendance-${attendancePosts.length}`],
          "action_network:person_id": personId,
        })
      }

      const personRoute = url.pathname.match(/\/people\/([^/]+)$/)
      if (personRoute) {
        const person = people.get(decodeURIComponent(personRoute[1]))
        return person ? Response.json(person) : notFound()
      }

      const page: EventsPage = {
        _embedded: { "osdi:events": actionNetworkEvents },
      }
      return Response.json(page)
    }

    if (
      discordFailure &&
      method === discordFailure.method &&
      discordFailure.path.test(url.pathname)
    ) {
      return Response.json(
        { message: "Forced failure" },
        { status: discordFailure.status }
      )
    }
    if (/\/applications\/[^/]+\/guilds\/[^/]+\/commands$/.test(url.pathname)) {
      const commands = JSON.parse(body) as CommandsBody
      commandPuts.push(commands)
      // Discord keeps a command's ID across overwrites; derive it from the name.
      return Response.json(
        commands.map(({ name }) => ({ id: `command-${name}`, name }))
      )
    }
    if (url.pathname.endsWith("/commands/permissions")) {
      return commandAccessStatus === 200
        ? Response.json(commandAccess)
        : Response.json(
            { message: "Missing Access" },
            { status: commandAccessStatus }
          )
    }
    if (/\/webhooks\/[^/]+\/[^/]+\/messages\/@original$/.test(url.pathname)) {
      replyEdits.push(JSON.parse(body) as MessageBody)
      return Response.json({ id: "reply" })
    }

    const eventRoute = url.pathname.match(/\/scheduled-events(?:\/(\w+))?$/)
    if (eventRoute) return scheduledEvents(method, eventRoute[1], body)
    const messageRoute = url.pathname.match(/\/messages(?:\/(\w+))?$/)
    if (messageRoute) return channelMessages(method, messageRoute[1], body)
    return Response.json({ message: "No such route" }, { status: 400 })
  }

  /** An event that was on the server before the bot, e.g. from the old bot. */
  const addExisting = ({ description, userCount, byBot }: ExistingEvent) => {
    const id = newId()
    events.set(id, {
      guildEvent: {
        id,
        description,
        entity_metadata: { location: "Somewhere" },
        creator: creator(byBot),
        user_count: userCount,
      },
    })
    return id
  }

  const setActionNetworkEvents = (next: ActionNetworkEvent[]) => {
    actionNetworkEvents = next
  }

  const failActionNetwork = (status: number) => {
    actionNetworkStatus = status
  }

  /** What admins set under Server Settings → Integrations. */
  const setCommandAccess = (next: CommandAccess[]) => {
    commandAccess = next
  }

  /** Makes matching Discord requests fail, e.g. posting to a channel. */
  const failDiscord = (method: string, path: RegExp, status: number) => {
    discordFailure = { method, path, status }
  }

  const failCommandAccess = (status: number) => {
    commandAccessStatus = status
  }

  return {
    addExisting,
    attendancePosts,
    calls,
    commandPuts,
    events,
    failActionNetwork,
    failCommandAccess,
    failDiscord,
    fetch,
    messages,
    people,
    replyEdits,
    setActionNetworkEvents,
    setCommandAccess,
  }
}

export { createFakeApis }
