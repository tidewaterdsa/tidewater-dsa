# Events bot

Posts Tidewater DSA's Action Network events to the chapter Discord and keeps them in step, and lets members RSVP from Discord. Runs on Cloudflare Workers, with no server and no always-on connection to Discord: an hourly schedule for the sync, and Discord calls the Worker when someone uses a command.

## Tech stack

- **[Cloudflare Workers](https://workers.cloudflare.com)** — hosting, with an hourly Cron Trigger
- **[Cloudflare D1](https://developers.cloudflare.com/d1/)** — remembers which Discord event and post belong to which Action Network event
- **[Action Network API](https://actionnetwork.org/docs/v2/events)** — source of truth for events
- **[Discord REST API](https://discord.com/developers/docs/reference)** — scheduled events and announcements
- **[Discord interactions](https://discord.com/developers/docs/interactions/overview)** — slash commands, delivered to the Worker over HTTP
- **[discord-api-types](https://discord-api-types.dev)** — Discord payload types
- **[Vitest](https://vitest.dev)** — tests

## Structure

```
apps/events-bot/
├── migrations/            # D1 schema
├── src/
│   ├── lib/               # Sync, slash commands, Action Network and Discord calls, post templates
│   ├── types/             # Action Network and Discord shapes, ChapterEvent
│   ├── env.d.ts           # Bindings, vars and secrets
│   └── worker.ts          # Worker entrypoint: interactions and the hourly cron
├── test/                  # Vitest, against SQLite and a fake Discord + Action Network
├── .env.example           # Secrets for local runs
└── wrangler.jsonc         # Workers config (EVENTS_DB binding, cron, Discord IDs)
```

## Environmental Setup

Local runs use the `staging` settings in `wrangler.jsonc` and a local D1. Copy `.env.example` to `.env` and fill in the staging bot's token and the Action Network key. Deployed Workers use Cloudflare secrets instead; see [Secrets](#secrets).

## Running the app

From the repo root:

```bash
npm run db:migrate:local --workspace=events-bot   # first time, and after new migrations
npm start --workspace=events-bot
curl "http://localhost:8787/__scheduled?cron=5+*+*+*+*"   # run a sync now
```

That posts real Action Network events to the staging test server. Root `npm run dev` starts only the website.

```bash
npm test --workspace=events-bot
npm run typecheck --workspace=events-bot
npm run lint --workspace=events-bot
```

Tests run in Node against SQLite with the real migrations. `fetch` is stubbed with a fake Discord and Action Network, so the real API code runs too.

## How syncing works

Every hour the bot reads the chapter's events from Action Network, starting a week back, and makes Discord match:

- **New event:** creates a Discord event and posts an announcement in the events channel. Announcements wait for 8am–9pm Eastern; the Discord event goes up straight away.
- **Changed time, title or place:** edits the Discord event and the announcement in place, so people who clicked Interested stay on it.
- **Cancelled:** deletes the Discord event and marks the announcement cancelled.
- **Hidden, deleted or not confirmed:** deletes both.

**Action Network is the source of truth.** To take an event down, hide or cancel it there. A Discord event deleted by hand comes back on the next run.

Times in announcements use Discord timestamps, which show in each reader's own time zone.

One sync runs at a time. If `/sync` lands while the hourly run is going, it says so instead of starting a second one.

## Reminders

Each hourly run also posts reminders in the events channel, with the old bot's wording and schedule:

- **A week before,** from 8am Eastern: "Comrades! ☭🌹 Reminder, **Event** is happening in a week on …, please RSVP if you plan on attending!"
- **On the day,** from 7am Eastern: "Comrades! ☭🌹 **Event** is happening today at …! Don't forget to RSVP if you are going!"

Each carries the same buttons as the announcement: RSVP, the event page, Add to Google Calendar and the Discord event. The old bot's markdown calendar link, which Discord showed as raw text, is gone.

- **Never twice:** each reminder sent is recorded in the `reminders` table.
- **Missed runs catch up** later the same day, until 9pm.
- **Skipped** for events with no announcement yet, and when the announcement went out in the last 24 hours, since a reminder would only repeat it.
- **Taken down with the event:** if an event is cancelled or hidden in Action Network, its reminders are deleted.
- A reminder isn't edited if the event changes afterwards. The announcement and Discord event are.

### Taking over from the old bot

On its first run in a server, the bot takes over existing Discord events that link to the same Action Network page instead of making new ones. It keeps the copy with the most Interested, deletes other copies made by bots, and leaves copies a person made.

### Fingerprints

Each Discord event and announcement stores a hash of what was last sent. Change a template in `src/lib/payloads.ts` and the following runs edit every upcoming post to match.

Discord allows only about one edit every 5 seconds to a channel's messages that are more than an hour old ("Maximum number of edits to messages older than 1 hour reached"). The bot waits these out within each run's time limit: the hourly run can spend 5 minutes, enough for dozens of posts, while `/sync` stops after 20 seconds, about 4 edits, and says so.

### Time zones

Action Network sends local time with a `Z` on the end. The bot reads it as New York time (`src/lib/time.ts`).

## Organizer log

`ORGANIZER_LOG_CHANNEL_ID` is a private channel for organizers. The bot posts there:

- **Every sync's result, as a heartbeat:** one message per run, hourly or `/sync`, changed or not. Only the latest "nothing changed" post is kept; each one deletes the one before, so they don't bury the rest. If the latest is more than an hour old, the bot isn't running.
  - "✅ **Sync** (hourly run): nothing changed"
  - "✅ **Sync** (/sync by @someone): 1 event changed", then a line per event, such as "• **Phone bank** (Sat Dec 12): new, announced"
  - "⚠️ **Sync** (hourly run): nothing changed, 1 event failed", with the reason for each failed event
  - "❌ **Sync failed** (hourly run): Action Network API 401: Unauthorized", when the whole sync failed
- **Cancelled RSVPs** to remove in Action Network (see [RSVPs](#rsvps)).

✅ posts are sent silently, so they never notify anyone; ⚠️ and ❌ notify as usual, and so do cancellation cards. Posts with changes, failures or ⏳ are never deleted. A run that finds another sync already going posts nothing; the one that's running reports.

Every run also logs its counts to the Worker logs (Cloudflare dashboard → Workers → the bot → Logs).

## Commands

| Command        | Who                             | Does                                                                            |
| -------------- | ------------------------------- | ------------------------------------------------------------------------------- |
| `/events`      | Everyone                        | Lists the next 10 events, visible only to whoever asked                         |
| `/events-help` | Everyone                        | Explains the bot privately; organizers who can run `/sync` also get its section |
| `/rsvp`        | Everyone                        | RSVPs to an event, picked by typing its name                                    |
| `/myrsvps`     | Everyone                        | Lists the member's upcoming RSVPs, with a Cancel button for each                |
| `/forgetme`    | Everyone                        | Turns off one-click RSVP and drops everything the bot keeps about the member    |
| `/sync`        | Admins, and anyone they appoint | Syncs with Action Network now and replies privately with what changed           |

**Finding them.** Typing `/` in Discord lists every command a member can use, with its description. `/sync` stays hidden from anyone who can't run it. The footer on each announcement points to `/events-help` and `/myrsvps`, the footer on `/events` to `/rsvp`, and the RSVP confirmation to `/myrsvps`.

**`/events-help`** walks through seeing events, RSVPing, `/myrsvps`, calendars and privacy. The "For organizers" section (`/sync`, Action Network as the source of truth, the cancellation channel) shows only to members who can run `/sync`: admins, plus whoever an admin allowed under Integrations, read from Discord's command permissions. Admins also see how to appoint organizers. Channel limits on `/sync` are ignored there, and if Discord won't say who has access, the section is left out. Discord itself still decides who can run `/sync`.

`/sync` replaces the old bot's `!sync` and `!refresh`. Since a sync never duplicates anything, there's nothing to wipe and redo.

**Appointing organizers.** `/sync` starts out admin-only. To let others use it, a server admin goes to Server Settings → Integrations → the bot → `/sync`, and adds a role (such as an organizer role) or individual members. Nobody else needs admin rights.

The bot registers its commands itself whenever their definitions change, during the hourly run or on `/sync`. After a deploy that changes them, run `/sync` to see them right away; otherwise they show up within the hour.

## RSVPs

Every announcement has an **RSVP** button, and `/rsvp` does the same from anywhere. The first time, a member gets a form: first and last name, email, an optional phone number, and a **Remember me** checkbox. Discord's form enforces the required fields itself. With Remember me ticked, later RSVPs take one click.

The RSVP goes straight to Action Network, the same as signing up on the event page:

- Action Network sends the event's confirmation email, if the event has one turned on.
- **New email addresses join the chapter's email list.** Action Network's API has no way to RSVP someone without that, so the form says so.
- Phone numbers aren't signed up for texts.

**What the bot keeps.** No names, emails or phone numbers. For each RSVP, it keeps the Discord user, the event and Action Network's IDs for the person and the RSVP, and deletes them 30 days after the event. Remember me adds the Discord user's Action Network person ID, kept until `/forgetme` or a year without use. The person's details are looked up fresh from Action Network for each one-click RSVP.

**Cancelling.** Action Network's API can't remove an RSVP; setting its status to "declined" is accepted but ignored. So Cancel removes the bot's record and posts an orange card in the private organizer channel (`ORGANIZER_LOG_CHANNEL_ID`) naming the member. Its **Open RSVPs tab** button goes to the event's admin page (`admin.actionnetwork.org/events/<event>/manage`), where an organizer ticks the member's name and clicks **Remove Submissions**. Then they press **Done** on the card, which turns it grey and records who handled it. Without that channel set, the member is told to contact an organizer.

**Pinging organizers.** Set `ORGANIZER_ROLE_ID` to a role (such as Events Organizer) and each card pings it. The bot can only ping a role it's allowed to mention. In the log channel's permissions, give the bot **Mention @everyone, @here, and All Roles**. It only ever pings that one role.

**Staging never sends RSVPs to Action Network.** Action Network has no test mode and RSVPs can't be deleted, so only the production Worker (`ENVIRONMENT` = `production`) sends them. Staging replies as if it worked and says it didn't send anything.

## Discord setup

Each environment has its own Discord application, owned by a [developer team](https://discord.com/developers/teams) so it doesn't depend on one person's account.

1. Create the team and add at least two TDSA admins.
2. Under the team, create a production application and a staging application.
3. For each, copy the **Application ID** and **Public Key** from General Information into `wrangler.jsonc` (top level for production, `env.staging` for staging).
4. On the **Bot** page, reset and copy the token for [Secrets](#secrets). No privileged gateway intents are needed.
5. Invite each bot with this URL, replacing `APP_ID`. Staging goes to the test server, production to the chapter server:

   ```
   https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=17600775998464
   ```

   That grants View Channels, Send Messages, Embed Links, Create Events and Manage Events. Manage Events lets it take over and clean up the old bot's events.

6. With Developer Mode on (User Settings → Advanced), right-click the server and the events channel to copy their IDs into `DISCORD_GUILD_ID` and `EVENTS_CHANNEL_ID`. Do the same for a private organizer channel into `ORGANIZER_LOG_CHANNEL_ID`, for cancellation notices.

7. Once that environment's Worker is deployed, set **Interactions Endpoint URL** on General Information to `https://events-bot.tidewaterdsa.org/interactions` (production) or `https://events-bot-staging.tidewaterdsa.org/interactions` (staging). Discord checks the address when you save, so it fails until the Worker is up.

## Deployment

Two Workers, connected to this repo through Cloudflare Workers Builds the same way as the website's:

|                   | `tidewater-dsa-events-bot` | `tidewater-dsa-events-bot-staging`  |
| ----------------- | -------------------------- | ----------------------------------- |
| Branch            | `main`                     | `staging`                           |
| Root directory    | `apps/events-bot`          | `apps/events-bot`                   |
| Build command     | none                       | none                                |
| Deploy command    | `npx wrangler deploy`      | `npx wrangler deploy --env staging` |
| Build watch paths | see below                  | see below                           |

Wrangler bundles the TypeScript itself, so there's no build step. Set **build watch paths** to include `apps/events-bot/*`, `package.json` and `package-lock.json`, so website-only pushes don't redeploy the bot.

The same rules as the website apply: the Worker name in the dashboard must match `name` in `wrangler.jsonc`, and each Worker sets its own production branch under Settings → Build → Branch control.

### D1

| Database                           | ID                                     |
| ---------------------------------- | -------------------------------------- |
| `tidewater-dsa-events-bot`         | `0c1d1cec-e4b6-4aa6-8bf6-def67d6c2337` |
| `tidewater-dsa-events-bot-staging` | `7490839e-3473-4a3d-99f7-c74fbcbc2edf` |

Both exist with the schema applied. When a new file lands in `migrations/`, apply it to each:

```bash
npx wrangler d1 migrations apply EVENTS_DB --remote
npx wrangler d1 migrations apply EVENTS_DB --remote --env staging
```

### Secrets

On each Worker, under Settings → Variables and Secrets, add these as **Secrets**:

- `DISCORD_BOT_TOKEN`: that environment's bot token
- `ACTION_NETWORK_API_KEY`: the chapter's group key from Action Network → Start Organizing → API & Sync

Action Network has one key per group, and both Workers use it. Regenerating it cuts off every copy, so if you ever do, set the new key on both Workers straight away.

Everything else lives in `wrangler.jsonc`. Don't add plain-text variables in the dashboard; `wrangler deploy` overwrites them from the config on every deploy.

### Limits

- **50 subrequests per run** on the Workers free plan, and database queries count as well as calls to Discord and Action Network. Each run (the hourly one, or a `/sync`) gets one budget of 48 for everything it does. The sync only starts an event when there's room to finish it and record it, so a post is never made without being saved, which would mean a duplicate next time. When the budget runs low it stops, and the next run carries on, so a big first import can take a few hours to post everything. Events that haven't changed cost no database writes.
- **Action Network allows 4 calls a second** and returns at most 25 events a page. The bot filters by start date, so the request stays a page or two however much history the chapter has. When there are more pages, they're fetched 300ms apart.
- **5 Cron Triggers per account** on the free plan. The website uses one and each bot Worker one.
- **Discord wants a command answered within 3 seconds.** `/sync` replies "thinking" straight away and edits in the result when the sync finishes.
