# Pantheon's Discord bot

It keeps order on the Pantheon Discord server and helps its players. It is a Cloudflare Worker of its own, with its own
database: it shares this repository with the relay, and nothing else. It has no Warframe features.

Discord calls it when someone uses a command or a button. It keeps no connection to the server, so it does not see
messages, and it never asks for Discord's "Message Content" permission. The one exception is a message that somebody
reports or suggests for the spotlight: Discord hands the bot that one, and the bot passes it to the moderators.

## Roles

From top to bottom, as they must stand in Server Settings > Roles:

| Role | In the bot | In Discord itself |
|---|---|---|
| Owner | everything, and the dashboard (`/dashboard`) | everything |
| **Admin** | everything below, `/role` (gives and takes Helper and Moderator, never Admin), `/vote`, and picking the spotlight | Manage Server, Roles, Channels; Kick, Ban, Time out; Manage Messages and Threads; View Audit Log |
| *the bot's own role* | | the permissions in the invite link below |
| **Moderator** | `/kick` `/ban` `/unban` `/untimeout` `/clear` `/pardon` `/known` `/nominate` `/thank` `/credits`, and timeouts up to 4 weeks | Manage Messages, Manage Threads, View Audit Log |
| **Helper** | `/warn`, `/timeout` up to 1 hour, `/history`, `/mark`, `/case`, `/meeting`, and `/sop`, `/rights`, `/training` | View Audit Log |
| **Release news** | none; players switch it with `/notify` | none |
| **Idea maker**, **Bug hunter**, **Map maker** | none; given with `/thank` | none |

- Nobody can act on someone on their own rung or above. The bot checks this on every use (`src/roles.ts`).
- Discord itself stops the bot from touching anyone above its role, so it can never act on an Admin.
- Moderators and Helpers don't get Discord's own kick, ban and timeout. That way each one has a reason and a line in
  mod-log. If the bot is down, an Admin can still act in Discord.
- View Audit Log is what makes the staff commands show up in the menu for staff only. It is one switch for all of them, so
  a Helper sees the Moderators' commands too, and is refused when using one.

The bot made the server's permanent invite to the welcome channel, which the website shows, and switched on the server's
widget (`src/doors.ts`), both on 2026-12-26. Each is made once, when its row in the `state` table (`invite`, `widget`) says
`wanted`.

## Help for the staff

`src/staff` holds it. The handbook and the training cases are internal: they live in the table `staff_docs`, never here.

| What | How it works |
|---|---|
| `/sop` | answers from the handbook with the bot's own word search (no AI model), in the staff's channels only. A Helper gets only the sections for everyone, a Moderator also theirs, an Admin all |
| `/rights` | what each role may do, made from the same list the bot checks |
| `/training` | made-up cases with buttons; the answers are not kept |
| staff commands in the training channel | only say what they would do: nobody is touched or told, nothing is written |
| `/case` | opens a post in the cases forum with what the staff did about that person before; a button closes it with the outcome |
| `/ban` "For good" | times the person out for a day and asks the moderators' channel. A second Moderator or an Admin agrees or not; never the one who asked. After three days without an answer the request is gone |
| the same with "emergency" | bans at once, and asks somebody else to look at it afterwards |
| the handbook on the server | a card for each section, in the channel for its level (`CH_GUIDE_...` in `wrangler.jsonc`); the bot changes a card when its section changes. Below them, a button opens every section the presser may read, for them alone |
| in the Admin room | each Monday the cases open for over three days; on the 1st what each staff member did, for the monthly check |

The owner bans for good alone. The bot can't list who holds a role (Discord counts that as a sensitive right), so the
monthly check names only people who did something. An Admin can still ban in Discord itself, without a second person.
Case posts and the second opinion need version 8 of the privacy notice or a newer one to be live, which it is since
2026-12-26. With an older notice both would stop, and a ban for good would work at once.

## Commands for everyone

| Command | Does |
|---|---|
| `/ask` | answers a question in plain words with one of the written answers, or says it doesn't know |
| `/help` | common questions: installing, updating, what is stored, what to do when something doesn't work, with buttons to the website |
| `/report`, `/idea` | the two private forms |
| `/status` | the newest version, whether the relay is up, known problems (staff keep that list with `/known`) |
| `/notify` | be mentioned for new versions, or stop |
| `/ticket`, or the button in talk-to-staff | a private room with the staff |
| `/credit` | what somebody is thanked for, and the name update posts may use for them |
| right-click a message > Apps > **Suggest for the spotlight** | sends it to the moderators' channel, for the monthly spotlight |
| right-click a message or a person > Apps > **Report to moderators** | sends it to the moderators' channel |

The banner posts at the top of the channels, and "Read me first" in the forums, are the bot's own (`src/posts.ts`). Their
words are in the table `server_posts`, their pictures in `assets/posts`. Change a row, and the bot changes the post in place
within ten minutes. New art needs a new file name, which Discord's copy and the bot both go by.

The bot may write in every channel (`src/rights.ts`). Every ten minutes it looks for channels that keep its role out, new
ones too, and adds an allow for its own role alone: see, write, embed, attach and read history. A private channel it can't
see has to be opened by hand; the bot names those once in the admin room. No command takes a channel to write in, so
players can't use this.

By itself, the bot posts each new public release in the news channel, says there when the relay has been down for
about 30 minutes and when it is back, and lifts timed bans.

Its own picture (`assets/avatar.png`) and description (`ABOUT`) are set from `src/watch.ts`, within ten minutes of a deploy
that changes them. A change made by hand in Discord's developer portal stays until then.

When the server reaches a boost level, the bot puts up the art that level unlocks within about ten minutes, a few pieces
at a time, and tells the moderators (`src/boost.ts`). The pieces are listed in `src/art.ts`, their files are in
`assets/boost`. It fills empty places only, and never touches what someone set, changed or removed by hand; the one
picture it replaces is the exact server icon named in the list. When a level is lost, Discord switches the art off by itself and
the bot removes nothing. Icons for Owner and Admin, which stand above the bot, are set by hand. This is the only use of
its Manage Server right, and no command leads to it.

Release posts are short: up to six notes, a line each, with buttons for the download and the full notes. The first picture and
clip (.mp4 or .webm) in the notes come along, when GitHub hosts them. To write the post yourself, put its words in the release's
notes, where GitHub does not show them:

```
<!-- discord
- **Mitra:** a small message can no longer fill the memory.
-->
```

## Supporters

`src/supporters.ts` thanks those who tip. Ko-fi's own Discord integration only hands out roles, so the bot does the rest.

- **How it hears of a tip:** Ko-fi's webhook calls `/support/kofi`. It proves itself with a token, the secret `KOFI_TOKEN`; without that secret the address doesn't exist. Tips with PayPal go through Ko-fi too.
- **The channel supporters** is made by the bot, beside welcome, once version 25 of the privacy notice is live. Everyone reads it, only the bot writes. Each new supporter is thanked there within a minute; a monthly one only for the first payment.
- **Active** means: 30 days after a single tip, 35 after a monthly payment (`ONCE`, `MONTHLY`). A release post names who is active at that moment, and `/supporters/<version>` gives the website the same names.
- **Founding supporters** paid before the first goal was reached. They keep their place on the website's wall; every other row goes after a year.
- **The goal** is a row in the table `goals`, in cents. The bot posts at 25, 50, 75 and 100%. A new goal is a new row. The total counts what Ko-fi reports in US dollars, so a refund or a tip from before the webhook has to be corrected by hand.
- **Names:** the one given on Ko-fi, unless it was left blank or the message there was marked private (Ko-fi's `is_public`). Links, hidden characters and words from the library are left out. Each new supporter is a message in the admin room with **Change the name**: an Admin can correct a name or take it away, in every post it stands in and for later payments.
- **What is kept:** the name, whether it is monthly, and when. Never the amount of a single tip, its words or an e-mail address.
- **The role Supporter** is made by the bot without any rights. Ko-fi hands it out, once it is picked at ko-fi.com under Discord; Ko-fi's role must stand above it: the bot puts it there once, below the staff's roles.
- The switch **Thank supporters** in the dashboard stops the posts, not the counting.

## The dashboard

`https://bot.pantheon-labs-hq.com/dashboard`, for the server's owner only: the server's and the bot's numbers, and what the
owner can change without a deploy. The page is in `assets/dashboard`, the server side in `src/dashboard.ts`.

- **Signing in:** use `/dashboard` in Discord. The bot asks Discord who owns the server, and gives that person alone a link
  that works once, for 5 minutes. It opens a sign-in of 12 hours (`src/signin.ts`). There is no password, and the database
  holds only hashes. "Sign out everywhere" is on the Change log page.
- **What can be changed** (`src/settings.ts`): switches, limits, channels and roles, `/ask` answers, known problems, news
  posts, and the staff's handbook and training cases (`src/handbook.ts`). Every value is checked by the bot, whatever the page sends: limits keep to bounds that fit the free plan, staff
  channels must be hidden from players, and no role with rights can become Release news. The ids in `wrangler.jsonc` and the
  answers in `src/answers.ts` are the defaults; a change stands over them and can be undone.
- **News templates** (`src/templates.ts`, which also explains the blanks): ready-made messages. The bot refuses a post that
  still has an open blank. Only the templates marked `everyone` (an outage, a security message) offer to notify the whole
  server: off by default, and asked once more before sending. The owner can change a template and put it back, add own ones and keep drafts.
  A picture goes straight to Discord and is not stored here.
- **Every change** and every sign-in is a line in its change log and in mod-log. Drafts are not: nobody sees them yet.
- **The numbers** (`src/metrics.ts`) are totals a day, without a name, an id or anybody's words. The bot can't see who joins
  or leaves, or how much is written: that needs a constant connection and more rights than it has.
- **Downloads** (`src/downloads.ts`): new downloads and updates, by day and by version, from the totals GitHub keeps for each
  release's files. An update is told apart by the check file that Pantheon fetches with the zip. Pantheon sends nothing for this.
  The bot asks every 10 minutes; GitHub often says no, and then it goes on later from where it stopped. There are no days before the first full reading, as GitHub's totals have no dates.
- **Tickets** (`src/tickets/overview.ts`) is the one page that names people: the open tickets of every kind, who took them and
  how long they wait, and who may not open one. The names come from Discord each time and are not stored. It shows neither
  words nor outcomes.
- **Voice** (`src/voice.ts`): whether the voice bot is there, how it behaves, its key, how many alerts were nothing, and what it
  listens for (`src/library.ts`). The PC makes that library from the lists it really uses and sends it at `/voice/library`, whenever
  the id in the answer to its sign of life isn't its own. No word of it belongs in this public repository. The
  change log says that the owner's own words changed, not what they are.
- **To try it** with example numbers and a made-up Discord: `npm run dashboard`.

## Every minute, and every week

- **Many joins at once** (`src/minute.ts`): when the server grows by 15 in ten minutes (a limit in the dashboard), or Discord itself
  sees a raid, the moderators' channel gets a message that mentions the owner, once an hour at most. Its button pauses all
  invites for an hour, the website's included, for Moderators and up; another opens them again. The bot can't see who
  joins, only the server's approximate size, which Discord may update late.
- **The voice bot off duty:** when it hasn't been ready for five minutes, the moderators' channel gets one message. The same
  message says later when it was back.
- **The week in numbers,** on Mondays in the admin room: members, tickets and how long they waited, reports, staff actions.
  Totals only, nobody is named.

The first two have switches in the dashboard.

## Tickets

Somebody who wants to talk to the staff presses **Talk to staff** in the channel talk-to-staff, or uses `/ticket`, and says
what it is about. The bot opens a private room (`src/tickets`).

| About | Who sees the room | Where the staff hear of it |
|---|---|---|
| reporting someone | Helpers and up | moderators' channel |
| appealing a decision | Moderators and up; not taken by a Moderator who acted on that person | moderators' channel |
| something private | Moderators and up | moderators' channel; the outcome only in `/history`, for Moderators and up |
| a complaint about staff | Admins | admin room, and nowhere else |

- **Claim:** one of the staff takes care of it. Pressing again gives it back, and a Moderator can take it over. A ticket nobody
  claims is told again after 30 minutes, to the Admins after 3 hours, and to them daily after that. With the first reminder
  and the daily ones, the bot tells the one who waits that they are not forgotten.
- **Closing** asks for an outcome, which is kept for a year, and whether the person may open another one. The room and
  everything in it is deleted a day later. The bot never reads what is written there. A room that somebody deletes by hand
  closes its ticket within ten minutes.
- **Voice calls:** in a claimed ticket, one of the two asks and the other agrees. A voice room opens for them alone, and goes
  when nobody is in it (looked at every ten minutes) or somebody ends the call.
- **Written calls:** while Pantheon's voice bot is there, both are told that it writes the call down before they say yes, and
  without both yeses there is no call. The text is a file in the moderators' channel, or in the admin room for private
  matters and complaints about staff. It is deleted after 30 days. The voice bot leaves its last sign of life in the state
  `voice_pulse` and its Discord ids in `voice_bots`.
- **It starts by itself** once the live privacy notice is version 11 or newer and the bot has the right Manage Channels: then the
  bot makes talk-to-staff, beside welcome. The switch "Tickets" in the dashboard stops new ones.

## Nominating words for the library

When the voice bot or Discord's filter missed something, a Moderator uses `/nominate` in one of the staff's channels: the words, what
they are, where they were missed (voice, written chat or both), and why (`src/staff/nominate.ts`).

- **Who decides:** the owner, with the buttons under the request in the moderators' channel. On the dashboard, under Settings > Roles, the
  owner can hand it to a role as well; it counts only for staff, and not for their own nominations. The nominator hears the outcome.
- **For voice,** approved words go to the voice bot with its next sign of life, each under its kind. They are a list of their own, up to
  1,000, beside the owner's 200 own words.
- **For written chat,** the bot reads no messages. It keeps one rule of its own, "Pantheon's library", in Discord's AutoMod, which blocks
  messages with these words. The staff are left out. It needs Manage Server, which the bot has. Changes made to that rule by hand are
  written over. Words about hurting oneself are taken for voice only: a blocked message would hide that somebody needs help.
- **Taking out again:** the button under the request, or the dashboard's page Voice.
- The database holds the words, their kind and place, not who nominated them. Every decision has a line in mod-log.

## Thanking players who help

Nobody pays for any of this, and nobody is named in public without a yes. Thanks and the spotlight wait until the live privacy notice
is version 25 (`NOTICE_WITH_HELPERS`).

- **`/thank`** (`src/thanks.ts`): a Moderator says who helped, how (an idea, a bug, maps) and with what. The person gets the role for it,
  which the bot makes the first time and which holds no rights, and a thank-you: in the channel when everyone can read it, else as a
  direct message.
- **Credit by name:** the person chooses a name with the button there or with `/credit`, and can change it or take it out. `/credits` lists
  what no update post has named yet, in the words to use: "Idea by Ada.", "Found by Ada." or "Map by Ada." Put them **at the end of
  the note** about that change; the short release post keeps them (`src/look.ts`). Whoever has no name there must not be named,
  unless they gave one in a form: "Report a problem" and "Share an idea" ask for it, and the answer is in the forms' Google Sheet. Once the
  post is out, `/credits used: 1 2` takes those numbers off the list.
- **Kept for a year:** who was thanked and for what. The name goes with the last of it.
- **Spotlight** (`src/spotlight.ts`): anyone suggests a message, from channels that everyone can read. An Admin picks one a month; the bot
  then shows the writer the card in that channel, and posts it in news after their yes. The monthly staff check reminds of it.
- **`/vote`** (`src/votes.ts`): Discord's own poll in news, one at a time, for everyone. The bot keeps no votes. Its role needs Create
  Polls. A poll can't be edited: to put one right, delete its message and start again.

## Staff meetings

`/meeting`, in any of the staff's channels, starts a meeting in Staff voice that the voice bot writes down (`src/staff/meetings.ts`).

- **Only those who press Agree are written down**; starting it counts as agreeing. Anybody can stop it for themselves. The bot can't
  see who sits in a voice channel, so it can't ask each one.
- **The notes come to the channel where it was started**, for everyone who can see that channel: who led, who spoke when, the leader's main
  points, what the others brought up, what was decided and what is to do, with the text as a file.
- **The leader** is the one who agreed with the highest role. The one who started it, the leader or a Moderator can choose somebody
  else, in the command, during the meeting or under the notes. When the words say that somebody else ran it, the notes suggest that.
- The file goes after 30 days, and with it the bot's own copy of the summary, so the leader can't be changed any more. The
  message goes after a year.
- Both wait until the live privacy notice is version 14, like the corrections and summaries above, and meetings also until the voice bot says that it can sum up.

## The voice bot

Pantheon's voice bot is a program on the owner's PC, in a private repository. It listens in voice channels, turns speech into
text there, and tells the staff here (`src/voice.ts`). It only ever tells or reminds: a warning or a timeout is always given by
a person.

- **It calls here**, never the other way round, at `/voice/...` and with a key of its own. The owner makes the key on the
  dashboard's page Voice; it is shown once, and only its SHA-256 is kept. A new key ends the old one. It opens nothing else.
  The accounts it names are let into calls and meetings only when Discord says that they are bots.
- **An alert** is a message in the moderators' channel: what was said, who, where. **I'll take it** keeps it for half an hour, and
  a Moderator can step in before. **Warn** and **Time out** ask for a reason and then do the same as `/warn` and `/timeout`, with the
  same limits, case and line in mod-log. **Dismiss** takes the words and the name away at once. Nobody handles an alert about
  themselves. Moderators are mentioned for urgent ones only, and at most 200 alerts a day are taken.
  A hate alert also says how many others there were about the same person in the last 14 days; dismissed ones don't count.
  Somebody's shocked reaction ("what did you call me?") names nobody, never mentions the Moderators, and can only be taken or dismissed.
  The mention only rings if the bot's role may "Mention @everyone, @here and All Roles" in the moderators' channel.
- **The words stand only in that message**, never in the database, and it is deleted after 14 days. The totals on the dashboard
  hold kinds and numbers, no names.
- **Once a minute** the voice bot says that it is there. It gets back the owner's settings (strictness, own words, quiet hours,
  whether it may speak or remind) and the ticket calls both sides agreed to have written down. When it has been silent for
  some minutes, the line under the voice channel's name is changed to "No bot is listening". That needs the right Manage Channels.
- **Public voice channels:** the owner picks them on the dashboard; to begin with there are none. They also wait until the live
  privacy notice has the version in `NOTICE_WITH_VOICE` (`wrangler.jsonc`) or a newer one. Until then the voice bot is told not to
  join them, and alerts are turned away. "Send a practice alert" on the
  dashboard shows one whose buttons do nothing to anybody.
- **On another server**, where the owner tries it, the voice bot gets the settings, and nothing that is said there comes in here.

## Answers

`/ask` never makes up words. `src/answers.ts` holds about 80 answers, written by hand from Pantheon's public guide, each with
its source. A small AI model at Cloudflare picks the one that fits; it can only name an answer, so a question can't make
the bot say anything else. When the model is off, over its limit or in trouble, the bot's own word search picks
(`src/search.ts`), and offers up to three answers when it isn't sure.

- **Cost: none.** Cloudflare's free plan stops at its daily allowance and never bills. The bot also stops asking the model
  at 500 questions a day (30 a person), about four fifths of that allowance.
- **Privacy:** the model gets the question, without a name or id. It is used only while the live privacy notice is
  version 7 or newer. The bot stores no question.
- **How well it does:** on 2026-12-26, of 128 questions written by another AI model and not used to improve the bot, 120 got the
  right answer or a right "I don't know", 6 a choice of two with the right one in it, and 2 a wrong answer. After changing
  the topics' "covers" lines or the model's rules, measure again with new questions.
- **After a Pantheon release,** check that the answers still match the public guide, and change them here. The website's
  `/help` is made from the same answers, so a change needs both `deploy-bot` and `deploy-site`. An answer changed in the
  dashboard stands over the one here, and never reaches the website: look at those too.

## Limits

The owner can change the daily ones in the dashboard; `src/settings.ts` holds the defaults and bounds. Over a limit, the bot says so to that person alone and does nothing else.

| What | Limit |
|---|---|
| any command or button, one player | 12 a minute |
| the same, all players together | 150 a minute, 3,000 a day |
| the same, one of the staff | 40 a minute; all staff 1,000 a day |
| reports | 10 a day each, 100 a day in all; the moderators are told once when that is reached |
| tickets | one open at a time, 3 a day each, 10 minutes between two, 40 rooms in all |
| `/kick` and `/ban` | 25 in 24 hours for each staff member |
| `/warn`, `/timeout`, `/untimeout` and `/unban` | 60 together in 24 hours for each staff member |
| `/case` | 20 in 24 hours for each staff member |
| questions to the AI model | 30 a day each, 500 a day in all; after that the word search answers |

The limits by the minute are approximate. A flood of players does not use up the staff's share, and
reports and tickets go on when the players' total for the day is reached. `/clear` works in no staff channel, nor in mod-log, news and welcome. A request without
Discord's signature is turned away before its body is read. Everything runs on Cloudflare's free plan, which stops at its
limits and does not bill.

The free plan allows 50 requests to other servers in one run. The bot counts its own (`spend` and `enough` in
`src/discord.ts`), stops in time, and its next run goes on with what is left.

## New players near the relay's limit

Every ten minutes the bot asks the relay whether a new Pantheon player came near the daily limit for messages, and sends the
server's owner one direct message (`src/newcomers.ts`), or writes in the Admins channel when that isn't possible. It has the
numbers and a link to the moderation page, never who it is: the relay doesn't tell the bot. The switch is in the dashboard.
The two Workers talk through a binding (`services` in `wrangler.jsonc`), so run `deploy` before `deploy-bot` when that
part of the relay is new.

## What it keeps

The database holds what the staff did (who, about whom, why, when), the timed bans, the known problems and how many reports
and questions someone sent today. It also holds which case
posts are open, the bans for good that wait for a second person, and the tickets: who, what kind, who took care of it, when,
and the outcome. For 30 days it also holds the corrections of a call and the summary of a staff meeting. It holds no messages, and no transcript of a call. Reports and mod-log lines are messages in the two staff channels. Cases, case
posts, tickets, ban requests, reports and mod-log lines are deleted after a year.

For the dashboard it also holds the owner's settings and changed answers, daily totals and the server's size each hour (400
days), who supports Pantheon (see Supporters), the voice bot's settings with the owner's own words and the lists of what it listens for (until changed), which voice alerts are open (14 days, without
what was said), open sign-ins as hashes with the owner's Discord id (12 hours), and the change log, news posts and drafts written there (a year)
and the owner's news templates (until deleted).

## Setting it up (the owner)

1. Discord developer portal > **New Application**, named Pantheon. On **General Information**, copy the Application ID and
   the Public Key: both are public, and go into `wrangler.jsonc` with the ids of the roles and channels.
   On **Installation**, set the install link to None; on **Bot**, turn off **Public Bot** and leave all three
   "Privileged Gateway Intents" off.
2. Cloudflare: make the D1 database `pantheon-bot` and the R2 bucket `pantheon-bot-backups` (both done 2026-12-26). The
   deploy finds them by their names. Give the bucket no public address, and a lifecycle rule that deletes after 56 days.
3. Actions > **deploy-bot** > Run workflow, and approve it.
4. The token: on the portal's **Bot** page press **Reset Token**, and paste it straight into Cloudflare: Workers >
   pantheon-bot > Settings > Variables and Secrets > add the secret `DISCORD_TOKEN`. Keep no other copy. If it is ever
   seen by anyone, press Reset Token again and replace it.
   The same way, `KOFI_TOKEN`: the verification token from ko-fi.com/manage/webhooks (under Advanced). There, set the webhook's
   address to `https://bot.pantheon-labs-hq.com/support/kofi`.
5. Portal > General Information > **Interactions Endpoint URL**: `https://bot.pantheon-labs-hq.com/discord`. Discord
   tests it when you save.
6. Add the bot to the server, with the Application ID in place of APP_ID:
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=291662908714038`
   With the same link the owner gives a bot that is on the server already the rights it lacks.
7. In Server Settings > Roles, drag the bot's role under Admin and over Moderator. Let its role see and write in the
   moderators and mod-log channels, and in every other private one; in news also allow it "Mention @everyone, @here and All Roles",
   which Discord asks for before a bot may mention Release news.
8. Its commands appear within 10 minutes.

If the server requires two-factor sign-in for moderation, the Discord account that owns the application needs it too.

## When something is wrong

| What you see | What to look at |
|---|---|
| no command answers | Cloudflare > Workers & Pages > pantheon-bot > Logs. After a token reset, the new token must be in the secret `DISCORD_TOKEN` |
| a new command is missing | commands are registered on the bot's next run, within 10 minutes of a deploy |
| an action failed, or says it is not confirmed | the bot's role must stand above the person's role, and above Moderator; mod-log says what to check by hand |
| `/ask` answers less well than usual | the model is off, or over its daily limit; the word search answers until midnight UTC |
| handbook cards are old | the bot changes a few at a time, on its run every 10 minutes |
| the bot stopped after a deploy | roll it back (README of the relay, "Undoing a change") |

If the bot is down, the owner and the Admins can still act in Discord itself. Timed bans that end meanwhile are lifted
when it is back.

When Discord is slow or answers with an error, what the bot does by itself (reminders, news, ending bans, rooms, the library's
rule) is done again on a later run. When no answer comes, nobody can know whether Discord did it: the bot then looks at
the server before it does the thing again, or sends the message with the same mark, so that Discord posts it once.
Two of the staff who act on the same person at the same moment make one case, not two.

The handbook, the training cases, the owner's settings and the moderation record exist only in the D1 database
`pantheon-bot`, not in this repository. A deploy doesn't touch them. Cloudflare can return the database to any minute of the
last 7 days on the free plan. For anything older there is the weekly copy.

### The weekly copy

Once a week the bot writes its database as a file of SQL into the private R2 bucket `pantheon-bot-backups`, named by its day
(`src/backup.ts`). A copy is deleted after 8 weeks, by the bot and by a rule on the bucket. If a copy is two days late, the
bot says so in the Admin room.

- **Left out:** sign-ins, the counters of the day and the dashboard's numbers. Also anything that would turn a year old while
  the copy lies there, because the privacy notice promises that those are gone after a year.
- **It doesn't help when the Cloudflare account itself is lost:** the copies are in the same account. The owner can download
  one from the dashboard (R2 > pantheon-bot-backups). It holds the moderation record: keep it private, never in a repository,
  and delete it within 8 weeks.
- **When a person's data is deleted on request,** delete the copies too, then the row `backup` in the table `state`: the bot makes
  a fresh copy on its next run.
- **To put something back,** download the copy and pick its lines. Each line is one row, and replaces the row with the same key.
  All of it: make an empty database, apply `migrations`, then
  `npx wrangler d1 execute <database> --remote --cwd .. --file <full path of the copy>`. Into the live database it brings back
  what was deleted since and overwrites what was changed since, but removes nothing.

## Changing it

`npm run test:bot` runs its tests against a made-up Discord. A new staff command needs a rung in `src/roles.ts` and
an entry in `src/commands.ts`; a test fails when one is missing. The help texts (`src/text.ts`) follow Pantheon's
public README and docs.

`test/world.ts` is a made-up server that remembers what the bot did, with a clock that can be moved and requests that can be
made to fail. `test/days.test.ts` plays whole days in it, and `test/trouble.test.ts` lets much happen at once while Discord fails at
random. After a change to what the bot does by itself, more dice in `DAYS` there find more.
