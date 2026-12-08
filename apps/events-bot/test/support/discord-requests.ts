const GUILD = "guild-1"
const MEMBER = "member-1"

interface TestInteraction {
  type: number
  guild_id?: string
  application_id: string
  token: string
  member?: { user: { id: string }; roles: string[]; permissions: string }
  data?: object
  message?: object
}

interface InteractionOptions {
  guildId?: string
  userId?: string
  roles?: string[]
  /** Permissions bitfield; "8" is Administrator. */
  permissions?: string
}

const toHex = (bytes: ArrayBuffer): string => Buffer.from(bytes).toString("hex")

const generateKeys = async (): Promise<CryptoKeyPair> =>
  (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair

/** Signs requests the way Discord does: Ed25519 over timestamp + body. */
const createDiscordSigner = async () => {
  const keys = await generateKeys()
  const strangerKeys = await generateKeys()
  const publicKey = toHex(await crypto.subtle.exportKey("raw", keys.publicKey))

  const sign = async (
    interaction: object,
    key: CryptoKey
  ): Promise<Request> => {
    const body = JSON.stringify(interaction)
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body)
    )
    return new Request("https://bot.test/interactions", {
      method: "POST",
      body,
      headers: {
        "X-Signature-Ed25519": toHex(signature),
        "X-Signature-Timestamp": timestamp,
      },
    })
  }

  return {
    publicKey,
    signed: (interaction: object) => sign(interaction, keys.privateKey),
    forged: (interaction: object) => sign(interaction, strangerKeys.privateKey),
  }
}

const base = (
  type: number,
  data: object,
  {
    guildId = GUILD,
    userId = MEMBER,
    roles = [],
    permissions = "0",
  }: InteractionOptions = {}
): TestInteraction => ({
  type,
  guild_id: guildId,
  application_id: "app-1",
  token: "interaction-token",
  member: { user: { id: userId }, roles, permissions },
  data,
})

const command = (
  name: string,
  options: { name: string; type: number; value: string }[] = [],
  context?: InteractionOptions
) => base(2, { type: 1, name, options }, context)

const autocomplete = (name: string, typed: string) =>
  base(4, {
    type: 1,
    name,
    options: [{ name: "event", type: 3, value: typed, focused: true }],
  })

const button = (
  customId: string,
  context?: InteractionOptions,
  message: object = { id: "message-1", embeds: [] }
) => ({
  ...base(3, { component_type: 2, custom_id: customId }, context),
  message,
})

/** A submitted RSVP form, shaped like Discord's Label-wrapped components. */
const formSubmission = (
  customId: string,
  text: Record<string, string>,
  remember: boolean
) =>
  base(5, {
    custom_id: customId,
    components: [
      ...Object.entries(text).map(([id, value]) => ({
        type: 18,
        component: { type: 4, custom_id: id, value },
      })),
      {
        type: 18,
        component: { type: 23, custom_id: "remember", value: remember },
      },
    ],
  })

export {
  autocomplete,
  button,
  command,
  createDiscordSigner,
  formSubmission,
  GUILD,
  MEMBER,
}
