# Pantheon's Discord bot

It keeps order on the Pantheon Discord server and helps its players. It is a Cloudflare Worker of its own, with its own
database: it shares this repository with the relay, and nothing else. It has no Warframe features.

Discord calls it when someone uses a command or a button. It keeps no connection to the server, so it does not see
messages, and it never asks for Discord's "Message Content" permission. The one exception is a message that somebody
reports: Discord hands the bot that one, and the bot passes it to the moderators.

## Roles

From top to bottom, as they must stand in Server Settings > Roles:

| Role | In the bot | In Discord itself |
|---|---|---|
| Owner | everything | everything |
| **Admin** | everything below, and `/role` (gives and takes Helper and Moderator, never Admin) | Manage Server, Roles, Channels; Kick, Ban, Time out; Manage Messages and Threads; View Audit Log |
| *the bot's own role* | | the permissions in the invite link below |
| **Moderator** | `/kick` `/ban` `/unban` `/untimeout` `/clear` `/pardon` `/known`, and timeouts up to 4 weeks | Manage Messages, Manage Threads, View Audit Log |
| **Helper** | `/warn`, `/timeout` up to 1 hour, `/history`, `/mark` | View Audit Log |
| **Release news** | none; players switch it with `/notify` | none |

- Nobody can act on someone on their own rung or above. The bot checks this on every use (`src/roles.ts`).
- Discord itself stops the bot from touching anyone above its role, so it can never act on an Admin.
- Moderators and Helpers don't get Discord's own kick, ban and timeout. That way each one has a reason and a line in
  mod-log. If the bot is down, an Admin can still act in Discord.
- View Audit Log is what makes the staff commands show up in the menu for staff only.

## Commands for everyone

| Command | Does |
|---|---|
| `/help` | common questions: installing, updating, what is stored, what to do when something doesn't work |
| `/report`, `/idea` | the two private forms |
| `/status` | the newest version, whether the relay is up, known problems (staff keep that list with `/known`) |
| `/notify` | be mentioned for new versions, or stop |
| right-click a message or a person > Apps > **Report to moderators** | sends it to the moderators' channel, at most 10 a day |

By itself, the bot posts each new public release in the news channel, says there when the relay has been down for
about 30 minutes and when it is back, and lifts timed bans.

Release posts are short: up to six notes, a line each, with buttons for the download and the full notes. The first picture and
clip (.mp4 or .webm) in the notes come along, when GitHub hosts them. To write the post yourself, put its words in the release's
notes, where GitHub does not show them:

```
<!-- discord
- **Mitra:** a small message can no longer fill the memory.
-->
```

## What it keeps

The database holds what the staff did (who, about whom, why, when), the timed bans, the known problems and how many reports
someone sent today. It holds no messages. Reports and mod-log lines are messages in the two staff channels. Cases, reports
and mod-log lines are deleted after a year.

## Setting it up (the owner)

1. Discord developer portal > **New Application**, named Pantheon. On **General Information**, copy the Application ID and
   the Public Key: both are public, and go into `wrangler.jsonc` with the ids of the roles and channels.
   On **Installation**, set the install link to None; on **Bot**, turn off **Public Bot** and leave all three
   "Privileged Gateway Intents" off.
2. Cloudflare: make the D1 database `pantheon-bot` (done 2026-12-26). The deploy finds it by its name.
3. Actions > **deploy-bot** > Run workflow, and approve it.
4. The token: on the portal's **Bot** page press **Reset Token**, and paste it straight into Cloudflare: Workers >
   pantheon-bot > Settings > Variables and Secrets > add the secret `DISCORD_TOKEN`. Keep no other copy. If it is ever
   seen by anyone, press Reset Token again and replace it.
5. Portal > General Information > **Interactions Endpoint URL**: `https://bot.pantheon-labs-hq.com/discord`. Discord
   tests it when you save.
6. Add the bot to the server, with the Application ID in place of APP_ID:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=1391837932550`
7. In Server Settings > Roles, drag the bot's role under Admin and over Moderator. Let its role see and write in the
   moderators and mod-log channels, and write in news; in news also allow it "Mention @everyone, @here and All Roles",
   which Discord asks for before a bot may mention Release news.
8. Its commands appear within 10 minutes.

If the server requires two-factor sign-in for moderation, the Discord account that owns the application needs it too.

## Changing it

`npm run test:bot` runs its tests against a made-up Discord. A new staff command needs a rung in `src/roles.ts` and
an entry in `src/commands.ts`; a test fails when one is missing. The help texts (`src/text.ts`) follow Pantheon's
public README and docs.
