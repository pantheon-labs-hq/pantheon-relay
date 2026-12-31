# pantheon-relay

The relay server for Pantheon's friends features (Mitra), a Cloudflare Worker in TypeScript.

Pantheon is a Warframe build planner for Windows. Players can add friends and share parts of their account with them. Everything a player shares is sealed on their own PC before it leaves. The relay only moves and keeps those sealed envelopes. It cannot read them.

This repository also holds two smaller programs. Each of the three has its own deploy, and one can stop or change without the others:

| Folder | What it is | Address | Deploy workflow |
|---|---|---|---|
| `src/` | the relay, and two pages of its own: posts ("The posts page") and moderation ("The moderation page") | `relay.`, `posts.` and `mod.pantheon-labs-hq.com` | `deploy` |
| `bot/` | the Discord bot and its dashboard (`bot/README.md`) | `bot.pantheon-labs-hq.com` | `deploy-bot` |
| `site/` | the website: download, help, news, guides, support, Discord, player forms (`site/README.md`) | `www.pantheon-labs-hq.com` | `deploy-site` |

## What the relay holds, and what it can't see

| It holds | It never sees |
|---|---|
| key cards and device lists (public keys, signed) | the content of any envelope (`seal` and `scope` envelopes are encrypted on players' PCs) |
| in-game names a player chose to list | passwords, e-mail addresses (there are no accounts) |
| sealed envelopes until they're delivered (mail, 30 days at most) or replaced (feeds, 180 days at most) | IP addresses (only a hash with a daily salt, for limits) |
| who sends to whom and when, sizes in steps, who may read whose feed, whom a player blocks, when a player is online | |
| a send log: each envelope's hash with the session it came over, kept 30 days (a year if it's reported) | |
| a transparency log of key and name changes, as hashes only | |

Public posts are the one thing players share that the relay can read; they are off for now (see "Public posts" below). Without a key anyone can read only its status (`/v1/info`), the transparency log, and the terms and the privacy notice (`/terms`, `/privacy`).

## Running it on your PC

Needs Node 22 or newer. Nothing here goes online.

```
npm ci
npm test            # the relay's tests, in the Workers runtime on this PC (Miniflare: local D1, R2, Durable Objects)
npm run check       # everything a pull request must pass: types, and the tests of the relay, the bot and the website
npm run dev         # wrangler dev: the relay at http://localhost:8787, with local storage in .wrangler/
```

`npm run dev` needs a log key for local use only. Put one in `.dev.vars`, which git ignores:

```
node tools/make-key.mjs log > key.txt   # then put LOG_KEY=<the text> in .dev.vars and delete key.txt
npx wrangler d1 migrations apply pantheon-relay --local
```

The tests use made-up players and the published RFC 8032 test keys. No real player, name or code is in this repository.

## How it's built

| Part | What it does |
|---|---|
| `src/router.ts` | the routes; every answer carries `X-Pnth-Load` and `X-Pnth-Poll` |
| `src/auth.ts` | device-key signatures (`X-Pnth-Auth`), 24-hour sessions (`Authorization: Bearer`), admin keys (`X-Pnth-Admin`) |
| `src/format.ts` | Pantheon's formats: device lists `PNDL1`, key cards `PNKC1`, envelopes `PNV1` (shape checks only) |
| `src/routes/identity.ts` | sessions, device lists with the 72-hour cooling-off, cards, the name directory, me, export, forget |
| `src/routes/mail.ts` | sending sealed mail, the inbox (cursors, 304s), acks across a player's devices, refusing keys |
| `src/routes/feed.ts` | publishing scope envelopes, slots, the ACL, friends' feeds, deleting, R2 bodies by hash |
| `src/newcomers.ts` | new players' daily limit for messages: the note when one comes near it, the higher limit an admin gives, and a player's traffic in numbers; the whole relay's, and its 10 busiest players |
| `src/routes/public.ts` | public posts: writing, reading, hiding, and what takes them away |
| `src/routes/link.ts` | the pairing box for linking a second PC |
| `src/routes/reports.ts` | reports with the send log's record, and moderators' actions (warn, limit, ban) |
| `src/routes/errors.ts` | error reports: cleaning, counting by kind, and the admin's list |
| `src/hub.ts` | the push mailbox: a Durable Object with hibernating WebSockets and the version tags behind cheap 304s |
| `src/pages/` | the public pages `/terms` and `/privacy`: the words in `text.ts`, the page around them in `render.ts` |
| `src/mod/`, `web/mod/` | the moderation page: its server side and its files (below) |
| `src/posts/`, `web/posts/` | the posts page, where players read friends' posts in a browser: its server side and its files (below) |
| `src/klog.ts` | the transparency log: a hash chain, heads signed every 10 minutes |
| `src/cron.ts` | every 10 minutes: sign the log head; on the hour: delete what has expired; once a day: is a weekly copy due? |
| `src/backup.ts` | the weekly copy of the database ("The weekly copy") |
| `migrations/` | the D1 schema |

Storage: D1 for rows, R2 for bodies over 4 KB (stored under the SHA-256 of the envelope, so the same bytes always have the same name), and Durable Objects for push. It all fits Cloudflare's free plan for a few thousand players.

## The API (v1)

All JSON. Times are unix milliseconds, and fingerprints are 64 lower-case hex characters (the SHA-256 of a player's recovery key).

| Route | Auth | Does |
|---|---|---|
| `GET /terms`, `GET /privacy` | none | the terms and the privacy notice, as web pages; 404 while `TERMS_DATE` is empty |
| `GET /v1/info` | none | name, versions, limits, load, admin and moderator keys, report key, log key and head, `moved` |
| `POST /v1/session` | device | a 24-hour session `{ token, exp }`; `{ "all": true }` ends every session |
| `POST /v1/devices` | device | `{ dl }` a newer device list; starts the 72-hour cooling-off |
| `POST /v1/card` / `GET /v1/card/:fp-or-code` | device / session | publish my key card (409 `box_taken` when its mailbox key belongs to another identity) / find a card by fingerprint or friend code |
| `POST /v1/name` / `GET /v1/name?q=` | device / session | `{ list: true \| false }` / exact name lookup, at most 10 keys |
| `POST /v1/send` | session | `{ envs: [ { env, req? } ] }` sealed envelopes, to each recipient's box key |
| `GET /v1/inbox?after=` | session | my mail, 50 at a time; `If-None-Match` gives a 304 when nothing is new |
| `POST /v1/ack` | session | `{ ids }` this device has the mail |
| `POST /v1/publish` | session | `{ envs: [ { env } ] }` scope envelopes into my feed (a `slot` replaces the older one) |
| `POST /v1/acl` | session | `{ scopes: [ { scope, readers: [fp] } ] }` who may fetch each scope |
| `GET /v1/feed/:fp?after=` | session | a friend's feed, only the scopes that name me; 304s. Tags are random; a feed that shares nothing with me always has the tag `"f0"` |
| `POST /v1/feeds` | session | which of up to 200 feeds changed since the tags I hold, and my inbox's tag, in one request; the first page of up to 20 changed feeds |
| `POST /v1/delete` | session | `{ ids }` my feed envelopes (a tombstone stays 30 days) |
| `GET /v1/blob/:hash` | session | a body over 4 KB, for someone it was sent to |
| `GET /v1/live` | session | the push WebSocket: `{"t":"mail"}`, `{"t":"feed","from":fp}`, `{"t":"notice"}`; send `ping` for `pong` |
| `POST /v1/link`, `GET`/`POST /v1/link/:id` | session / link secret | the pairing box for a second PC (10 minutes) |
| `POST /v1/refuse` | session | `{ add, remove, requests: "any" \| "none" }` keys my mailbox refuses |
| `POST /v1/report` | session | `{ target, reason, note?, hash?, evidence? }` |
| `GET /v1/me` | session | my standing, notices, cooling-off |
| `GET /v1/export` | session | everything the relay holds for my key (once a day) |
| `POST /v1/forget` | device | delete everything for my key (refused during cooling-off) |
| `GET /v1/log/head`, `GET /v1/log?after=` | none | the transparency log |
| `GET /v1/browsers`, `POST /v1/browsers` | session | the browsers that may read posts: list them; `{ id, code }` makes a link, `{ id, box, parts }` lets the browser that opened it in and later sends a newer box, `{ end: [id] }` or `{ end: "all" }` signs out (The posts page, below) |
| `POST /v1/tiles` | a tag | `{ v: 1, tag, set, tiles }`: a PC's best version of each map tile of one tileset, in place of its last one; no identity. A tile may have up to 16 `tags` (what happens in the room, in which type of mission, in how many of them, and up to 32 exact places, `spots`); a person's word on one (`by`, `gone`) only in the owner's review. The game's own tilesets are taken unopened, any other once an admin opens it. Refused (403) while the privacy page is not published or `tiles_day` is 0; `{ kept: 0, full: true }` when the tileset has enough |
| `GET /v1/tiles/samples?set=&after=` | GitHub's identity token | only for the weekly workflow of the public Pantheon repository that merges players' tiles (`TILES_READER`, `src/github.ts`): the tilesets, or one's tiles 20 PCs at a time, with plain numbers in place of the PCs' and networks' marks |
| `GET /v1/tiles/reviewed?set=&after=` | GitHub's identity token | for the same workflow: the tilesets with rooms the owner has checked, or one's: the right tiles, and the tile as it was sent when it was wrong. Nothing about which PC's tile a review began with |
| `POST /v1/tiles/forget` | a tag | `{ list: [{ set, tag }] }`: the PC's own tiles go |
| `POST /v1/errors` | none | `{ v: 1, app, win, errors }`: what went wrong in a Pantheon, up to 20 kinds; no identity and no tag. Cleaned of names, paths and ids again here, then only counted by kind; new kinds have a limit of their own a day (`errors_new`). Refused (403) while the privacy page is not published or `errors_day` is 0 |
| `POST /v1/admin/errors` | admin key | `{ state?, skip? }`: the kinds of error with their counts by version, 50 at a time; `{ set, to, version? }` marks some fixed, ignored or open. A fixed one reported by that version or a later one opens again |
| `POST /v1/admin/tilesets` | admin key | `{ open?, close? }`: the tilesets taken, with how many PCs sent each |
| `POST /v1/admin/tiles` | admin key | `{ set, after? }`: the tiles kept for a tileset, 20 PCs at a time |
| `POST /v1/admin/door` | admin key | a link that works once, for 10 minutes, and adds a device to the moderation page: `{ url, exp }` |
| `POST /v1/admin/{reports,actions,warn,limit,ban,unban,resolve,limits,erase}` | admin or moderator key | moderation; only an admin changes the limits or erases an identity. `reports` gives 100 at a time with the `total`; `{ skip }` gives the next ones |

Errors look like `{ "error": "<code>", "message": "<plain words>" }`.

The signed bytes for each header are in `src/auth.ts`. The formats are in `src/format.ts`.

## Deploying

Deploying is the owner's step. It always happens by hand, from `main`, through the `deploy` workflow. Every change reaches `main` only by pull request.

### Publishing a change

Merging publishes nothing. Actions > the workflow from the table at the top > Run workflow, on `main`. The run then waits for the owner: Review deployments > tick `production` > Approve and deploy. The tests run first, then database migrations where there are any, then the deploy.

### Undoing a change

- **The program:** Cloudflare dashboard > Workers & Pages > the Worker > Deployments > the three dots beside an earlier version > Rollback. It takes effect at once and brings back the code only, not the data. It can't go back past a change to the Durable Object classes.
- **For good:** revert the change on `main` as well, or the next deploy brings it back.
- **The data:** D1 can return a database to any minute of the last 7 days on the free plan. Everything written after that minute is lost, so look first:
  `npx wrangler d1 time-travel info <database> --timestamp=<time> --cwd ..`, then the same with `restore` in place of `info`. The time is written like `2026-12-26T10:00:00Z`.
  `--cwd ..` matters for every `--remote` or time-travel command here: `wrangler.jsonc` holds a stand-in for the database's id, and outside this folder Wrangler finds the database by its name.
  Migrations only go forward. A rolled-back program must still work with the newer tables.
  For a mistake older than 7 days there is the weekly copy.

### The weekly copy

Once a week the relay writes part of its database as a file of SQL into the private R2 bucket `pantheon-relay-backups`, as
`copy/<day>.sql` (`src/backup.ts`, which lists each table and why it is copied or left out). A copy is deleted after 4 weeks,
by the relay and by a rule on the bucket. The privacy notice says what is in it ("Weekly copies"): change both together.

- **It doesn't help when the Cloudflare account itself is lost:** the copies are in the same account.
- **To put something back:**
  1. In the dashboard (R2 > pantheon-relay-backups), download the copy, and write the names of the files under `gone/` into a
     text file. Each marks an identity that was deleted, as a hash.
  2. `node tools/clean-copy.mjs <copy.sql> <marks.txt> <clean.sql>` takes those identities out. For one that an admin erased
     (its row in `actions` says so), take out its closed reports by hand too.
  3. Pick the lines you need. Each row replaces the one with the same key. All of it: make an empty database, apply
     `migrations`, then `npx wrangler d1 execute <database> --remote --cwd .. --file <full path of clean.sql>`. Into the live
     database it brings back what was deleted since and overwrites what was changed since, but removes nothing.
  4. After a loss of everything, moderators need a new link each: their passkeys are not in a copy.
  5. Delete the downloaded files.

### A new version of the terms or the privacy notice

1. Change the words in `src/pages/text.ts` and raise `TERMS_VERSION` there; set the new date in `TERMS_DATE` in `wrangler.jsonc`.
2. The owner approves the exact words before the merge.
3. Run `deploy`, and read `/privacy` on the live site.
4. Only then switch on or deploy what the new words describe. The bot reads the live version number by itself and holds back what needs a newer one.

### Once, before the first deploy (the owner, in the Cloudflare dashboard or with Wrangler signed in)

1. Make the D1 database `pantheon-relay` and the R2 buckets `pantheon-relay-blobs` and `pantheon-relay-backups` (Storage & Databases). Give neither a public address, and `pantheon-relay-backups` a lifecycle rule that deletes after 28 days.
2. Set the Worker's two secrets. Either can be done from this folder once Wrangler is signed in:
   - `node tools/make-key.mjs log | npx wrangler secret put LOG_KEY`. The key goes straight into Cloudflare and is never shown.
   - `npx wrangler secret put IP_SALT`, then type a long random text.
3. Make the deploy token, with the smallest scopes (see the next section).
4. In this repository: Settings > Environments > New environment `production`:
   - required reviewer: yourself, so a deploy waits for your click; deployment branches: `main` only;
   - environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
   - environment variable `D1_DATABASE_ID` (the database's page > Settings).

   Keeping them in the environment rather than the repository means only an approved deploy from `main` can read them.
5. Actions > deploy > Run workflow. It runs the tests, applies the database migrations, and deploys to `relay.pantheon-labs-hq.com`. The custom domain is made on the first deploy.

### The deploy token

Cloudflare dashboard > user menu > Settings > API credentials > API tokens > Create token > Start from scratch:
- **Permissions:**
  - Account > Workers Scripts > Edit
  - Account > D1 > Edit
  - Account > Workers R2 Storage > Edit
  - Zone > Workers Routes > Edit
  - Zone > DNS > Edit (for the custom domain)
  - Zone > Zone > Read (to find the zone for the custom domain)
- **Account resources:** only your account.
- **Zone resources:** only `pantheon-labs-hq.com`.
- **Expiration:** 1 year, with a reminder a week before. When it ends, deploys stop until a new token is made; the running relay is not affected.

The token is shown once. Paste it straight into the `production` environment secret `CLOUDFLARE_API_TOKEN`. Don't keep a copy anywhere else: if it's lost, make a new one and delete the old.

### The admin key

Moderation actions are signed by an admin key. Only its public half goes into `ADMIN_KEYS` in `wrangler.jsonc`.

```
node tools/make-key.mjs admin <a folder outside this one>/pantheon-admin-1.key   # on the owner's PC
node tools/make-key.mjs admin <the USB stick>/pantheon-admin-spare.key        # the offline spare
```

Both public keys go into `ADMIN_KEYS`, comma-separated. If the PC is lost or stolen, the spare signs the change that removes the lost key (a pull request to `ADMIN_KEYS`). `MOD_KEYS` takes more keys in the same way, but stays empty: moderators get their access on the moderation page, where each has a name, a role and a log.

Once the moderation page is set up, the admin key is only needed to get back into it, and to open new tilesets.
It can then live on the USB stick alone.

### A mailbox key named by two cards

A mailbox key belongs to the identity that published it first. Migration `0009` gives back any mailbox another identity had taken before that rule. If two cards still name one mailbox key, a person has to decide. This lists them (it only reads, and answers with nothing when all is well):

```
npx wrangler d1 execute pantheon-relay --remote --cwd .. --command "SELECT k.box_pub, k.fp, k.made, b.fp AS mail_goes_to FROM keys k LEFT JOIN boxes b ON b.box_pub = k.box_pub WHERE b.fp IS NOT k.fp OR k.box_pub IN (SELECT box_pub FROM keys GROUP BY box_pub HAVING COUNT(*) > 1)"
```

Erase the identity that took it (on the moderation page, or `POST /v1/admin/erase`). The owner gets the mailbox back the next time they press Connect.

### Moving the relay

Set `MOVED_TO` to the new address. `/v1/info` then says where the relay went, and every other route answers `308` for 90 days. `npx wrangler d1 export pantheon-relay --remote --cwd .. --output <file>` and an R2 copy move the data.

## The posts page

`posts.pantheon-labs-hq.com` shows a player the posts their friends share with them, and their own, live in a browser. It is
the same Worker on an address of its own (`POSTS_ORIGIN`; empty: there is no such page). Its files are in `web/posts/`, its
routes (`/v1/posts/<step>`) in `src/posts/`. `npm run posts` runs it on your PC with made-up players.

**Signing in.** Only from Pantheon, and there is no password. Pantheon sends the relay the SHA-256 of a code
(`POST /v1/browsers`), and makes the link `https://posts.pantheon-labs-hq.com/#<code>.<link key>`; what stands after the `#`
isn't part of any request. After a press, the browser makes a key pair of its own (the private key can't be read out of it)
and trades the code, once and within 10 minutes, for a place to wait. It and Pantheon show the same 6 digits, made from the code
and the browser's public key; a mark made with the link key shows Pantheon that the relay passed the right key on. Only when
the player says yes in Pantheon does the browser get its sign-in and a box sealed to its own key. The format is in
`web/posts/engine/social-browser.js`.

**What such a browser can do.** Read the posts of the player and their friends, and nothing else: no sending, no publishing, no
mail, no devices, and no other part of a feed. Pantheon names the parts that are posts for each browser, and the relay gives
only those that the player may read at that moment. The relay checks the sign-in anew for every request. Pantheon sends a
newer box when friends or keys change.

**What ends it.** Signing out, there or in Pantheon; "sign out everywhere"; removing the PC that let it in; "Forget me"; 30 days
without a visit, and 90 days in any case. Emptying `POSTS_ORIGIN` and deploying closes the page for everyone.

**What it doesn't protect from.** The page's script comes from this relay, so somebody who can change what the relay serves can
read what the page opens. Pantheon itself doesn't have that weakness. The strict content policy keeps every other script out,
and `watch-page` compares the live page with this repository every hour from GitHub's machines (`tools/check-page.mjs`).

**The app's code in it.** `web/posts/engine/` holds copies of the app's own files for opening and checking posts, made by
`node tools/copy-engine.mjs <the app's folder>`; the tests check that nobody edits them here. `names.json` has the game's item
names and `rarities.json` which mods are of which rarity, for the border of their cards (both `tools/make-names.mjs`).

## Public posts

A player can show a single post to every player who is signed in on the posts page. **Off** unless `PUBLIC_POSTS` is `on` in
`wrangler.jsonc`; `/v1/info` tells Pantheon (`publicPosts`), and without it neither Pantheon nor the page offers them.

- **Never without signing in.** They are read on the posts page only, a page at a time, and the sign-in is checked each time.
- **Written in Pantheon only** (`POST /v1/public`), chosen anew for each post. Text only, 500 characters, no links. Not in a
  player's first 7 days, and not while limited or banned. 5 a day and 20 kept (`public_day`, `public_kept`), each for 90 days.
- **Not sealed.** The relay can read them, so that they can be reported and removed.
- **Reports** from the page carry the post's words as the relay has them. Enough of them hide a post until a moderator has
  looked, one of danger to a child at once, when an established player sends it. Dismissing the reports shows it again; "Remove the post" on the moderation page
  deletes it and tells its writer why.
- **Blocking** a player in Pantheon hides each one's posts from the other. "Hide this player" on the page hides them there.
- A ban, erasing an identity, and "Forget me" delete the player's posts. A deleted one leaves the open pages at once.

## The moderation page

`mod.pantheon-labs-hq.com` is where players' reports are handled: read them, warn, limit, ban, lift, close, look up a player,
see how much new players send and allow more, see error reports and tilesets, decide who else may moderate, and read the log. It is the same Worker on an address of its
own (`MOD_ORIGIN`): the page's files are in `web/mod/`, its routes (`POST /v1/mod/<step>`) in `src/mod/`. The players' address
serves none of it, and it serves none of theirs. `npm run moderation` runs it on your PC with made-up players and reports.

**Signing in.** With a passkey (Windows Hello, a phone, a security key). There is no password and no secret in the page.
A person's device is added through a link that works once: the first one is made with the admin key (`POST /v1/admin/door`:
Pantheon does it, or `node tools/mod-link.mjs <key file>`), later ones on the page.

**What each role may do.**

| | Admin | Moderator |
|---|---|---|
| Read reports | all, with who made them | not child safety, not who made them |
| Warn, limit, ban | yes | up to 30 days |
| Lift | yes | not a ban for good |
| Erase (under 18), traffic, error reports, tilesets, people, log | yes | no |
| Look at players' map tiles, correct them, send them on | only the owner (the first admin) | no |

**New players near their limit.** For its first 7 days (`new_key_days`) an identity may send 75 messages a day (`send_new`)
instead of 300. At 50 (`send_new_near`), or when a call is refused for the limit, the relay notes it once that day, and the
page Traffic lists the player: messages, friend requests and shares by day, and by hour for two days. An admin allows more
there, until the first week ends; at four fifths of the new number the relay notes it again. Reports and Find a player lead to
the same player's traffic, and Traffic leads back. The Discord bot asks the relay every 10 minutes, through a binding between
the two Workers (`Office` in `src/newcomers.ts`), whether anyone new is on that list, and gets times and numbers only, no
name or key. The numbers in `src/limits.ts` can be changed without a deploy (`POST /v1/admin/limits`, which replaces all
changes made before; `GET /v1/info` shows what applies now).

**Traffic.** The same page shows the whole relay: requests today against the day's allowance (`DAILY_CAP`, 100,000 on the
free plan; the bot and the website share it and are not in the number), messages, updates shared, players sending and data
for 7 days, and by hour for two. Below are the 10 players who sent and shared the most, today or in 7 days. It comes from
the counts kept for the limits, so nothing more is kept about anyone. Looking at the 10 is in the log, once an hour for each
admin. `POST /v1/mod/stats` reads the counts of 7 days: about 10 rows for each player and day.

**Map tiles.** Map tiles > Look at the tiles shows a tileset's rooms as players' Pantheons sent them, the versions of one room
together. The owner says that a tile is right, corrects it (cut it in two, move its edge, add or take away doors and walls),
adds tags for what the room is for (extraction, a Spy vault; `web/mod/tags.js`) and marks the exact spots of each (every console
of a vault), or marks it as a wrong piece. That is a draft (`tile_reviews`, `POST /v1/mod/reviews`) until "Send", which asks for the
passkey for exactly the decisions listed. The weekly workflow of the Pantheon repository then takes a right tile without
waiting for three networks to agree, and never a wrong piece. A decision outlives the player's tile it began with; it
doesn't say whose that was. The page finds the versions of one room by their outlines (`web/mod/shape.js`), only to show them
side by side: the workflow has its own matcher.

**If something is stolen.**

| What | What it gives | What to do |
|---|---|---|
| A sign-in (the cookie) | reading and, within 10 minutes of the passkey's last use, closing reports, allowing new players more messages, marking errors and tilesets and drafting decisions on map tiles, until it ends: 12 hours, or 1 hour without use. No step on a player, no change to who has access and no map tile sent on to players: each needs the passkey for exactly that step | Moderators > Sign out everywhere |
| A link | a way in, if it is opened before the right person does | make a new one (it ends the old); remove a device you don't know |
| A device | nothing without its PIN, face or finger | Moderators > remove the device, from another one |
| The admin key file | everything | take its public key out of `ADMIN_KEYS` and deploy; then remove devices you don't know |

**The log** has every sign-in, search and step, for a year. Its line is written before the step is taken.

## The Discord bot

`bot/` holds Pantheon's Discord bot: a separate Worker with its own database, settings and deploy (`deploy-bot`). See `bot/README.md`.

## The website

`site/` holds www.pantheon-labs-hq.com: the front page, the download, the help, the news, the feature pages and guides, the Support page, the Discord page and the two player forms. Plain files, and a small Worker that sends the clips in parts, with their own deploy (`deploy-site`). See `site/README.md`.

## What runs by itself

| What | When | Where it is set |
|---|---|---|
| the relay's clean-up | every 10 minutes | `wrangler.jsonc` |
| the bot's reminders, tickets, news and ended bans | every minute and every 10 minutes | `bot/wrangler.jsonc` |
| the weekly copy of the relay's database | once a week, looked at daily at 03:10 UTC | `src/backup.ts` |
| the weekly copy of the bot's database | once a week, on the bot's own run | `bot/src/backup.ts` |
| `watch-page`: is the posts page the one in this repository? | every hour | `.github/workflows/watch-page.yml` |

The weekly set of shared map tiles is made in the app's repository (`tiles.yml` there), which reads players' tiles from this relay. Nothing here deploys by itself.

## Licence

MIT. See `LICENSE`.
