# Pantheon's website

The pages on `www.pantheon-labs-hq.com`. The address without www leads to the same page there and must keep doing so: released copies of Pantheon and old posts use it. A redirect rule in Cloudflare does that (Rules, "Redirects"), so every page of ours names the www address.

| Address | What it is |
| --- | --- |
| `/` | What Pantheon is |
| `/download` | The newest release, how to set it up, and how to check the file |
| `/news` | One line for each update, newest first, and the clips |
| `/news/0.1.96` and so on | The post for one update, with an address of its own |
| `/help` | About 80 answers with a search box |
| `/builds`, `/rivens`, `/missions`, `/map`, `/goals`, `/overlay` | One page for each thing players look for, to be found by a search |
| `/forma`, `/sell`, `/drops`, `/mastery`, `/resets`, `/eelog`, `/allowed` | Guides: questions players ask about the game itself, answered whether or not they use Pantheon |
| `/discord` | The Discord server: its rooms, and the way in |
| `/support` | How to tip (Ko-fi, with a card or PayPal), the goal, and the wall of supporters |
| `/report` | The form "Report a problem in Pantheon" |
| `/idea` | The form "Share an idea for Pantheon" |
| anything else | "Not found", with a way back |

- **The download** always follows the newest public release. The button asks GitHub for the newest file when it is pressed (`public/download.js`); without JavaScript, or when GitHub does not answer, it leads to the release's page. The page names the zip's rough size: change it when that is far off.
- **The help page is written by a script.** `tools/make-help.mjs` makes `public/help.html` from the Discord bot's answers (`bot/src/answers.ts`), so both say the same. It is not committed: the tests and the deploy make it. Where an answer names a bot command, the script holds the website's words for it, and stops when they no longer fit.
- **The news pages are written by a script** too, `tools/make-news.mjs`, from the short texts in `site/news`. They are not committed.
- **What the pages say must be true of the public version**, not of one still being worked on.
- **Supporters.** `public/supporters.js` asks the Discord bot who supports Pantheon (`/supporters/now` and `/supporters/<version>`): for the wall and the goal on `/support`, and for the names in the post of each update from 0.1.98 on. The names never stand in this repository, so one can be taken away at any time. There is no direct PayPal button on purpose: PayPal shows the owner's legal name on it.
- **The feature pages** each answer one question, say how to use the feature, and say what it can't do. A new page also goes into `sitemap.xml`; the tests check that. Their pictures (`fight`, `missions`, `riven`, `bests`) show a made-up account in the look of 0.1.95 (`riven`: 0.1.96, without the line about the weapon); `map.mp4` is a real mission without a name, played in the app's own viewer and filmed frame by frame, with captions added; it left out the lines about standing, gear, challenges and companions. `builds.mp4` and `goals.mp4` show the real pages of 0.1.96 with a made-up account, filmed the same way, with parts moved closer together or left out.
- **The guides** answer the question first and show Pantheon after it. Their numbers come from the sources linked at the foot of each, read in December 2026: look at them again when the game changes its rules (reset times, Mastery points, trading, the policy on outside tools). `forma`, `sell`, `mastery` and `resets` show the real pages of 0.1.95 with a made-up account; the prices in `sell` are made up too, and the page says so.
- **What a search result and a shared link show:** every page has its own title (up to 70 letters), description (up to 165) and preview picture, and the tests check them. The pictures under `public/art/cards` are drawn from each page's heading by `tools/make-cards.mjs`; run it again when a heading changes. The front page also carries a few facts for search engines (`application/ld+json`), which run nothing.
- **Pictures are kept for a day** by a visitor's browser (`public/_headers`). A changed picture that must show at once needs a new name.
- **A clip on a page:** save it as `public/art/<page>.mp4` (H.264, no sound, under 8 MB; Cloudflare refuses a file over 25 MB) with a still as `<page>-still.webp`, and put `<video src="/art/map.mp4" poster="/art/map-still.webp" controls muted loop playsinline preload="none" width="1280" height="720"></video>` in the page's first `figure`, in place of its picture. Check first that no other player's name can be read in it.
- **The pictures of the app on the front page** (`public/art/build.webp`, `damage.webp`, and a crop of each for phones) come from the public version with no account loaded.
- **The box on `/support`** is Ko-fi's own tip panel, in a frame. It needs privacy notice version 27. `site.css` cuts off its cover, at measured heights; `public/tip.js` makes room for the payment step once somebody uses the box. If Ko-fi changes the panel, measure again.
- **The box on `/discord`** is Discord's own server widget: who is online and the open voice channels, no messages. It needs the widget switched on for the server (the bot does that) and privacy notice version 9.
- **Nothing about a visitor is kept,** and there are no cookies or counters. Adding one means changing the privacy notice first.

The forms themselves run at Tally, in a frame. Answers go to Tally and never pass through this site. `?version=0.1.94` at the end of an address is handed to the form, so an answer says which Pantheon it is about.

- **Files only, but for the clips.** Cloudflare hands out files whole, while Discord and Safari ask for a clip in parts. So `src/index.mjs` runs for `/art/*.mp4` alone and answers with the part. Playing a clip uses a few of the free daily requests that the relay and the bot share; no other visit does.
- **The look.** `public/site.css` holds the page's colours. The colours inside the form are set at Tally (Customize, theme "Custom"): background `#141C36` (the same as `.sheet`, or a seam shows), text `#F3EDE0`, button and accent `#C9A24A`, button text `#171204`. Change both together. The look is Pantheon's default one: gold is for what can be pressed and for the figures, and the serif face is only for the name and a page's title.
- **What a page may load** is in `public/_headers`: only this site, Tally, Discord's box, GitHub's list of releases, and the bot's list of supporters.
- **When Tally's script can't load,** `public/form.js` shows the form in a tall plain frame, and the link under it opens the form at Tally.

Try it: `npx wrangler dev --config site/wrangler.jsonc`. Check it: `npm run test:site`.

Deploy: the `deploy-site` workflow, started by hand from `main`, waits for the owner's approval. A merge alone publishes nothing. To undo a deploy, roll back the Worker `pantheon-site` (README of the relay, "Undoing a change"). To take the site down, delete the Worker `pantheon-site` in Cloudflare; the forms stay open at their `tally.so` addresses.

## After each public release of Pantheon

1. Read the front page, the feature pages, the guides and `/download` against the new version. Say only what the public version does.
2. Compare the zip's size with the one on `/download`.
3. Go through `bot/src/answers.ts`, which `/help` is made from.
4. Look at the two pictures of the app: do they still look like it?
5. Write the update's post, `site/news/<version>.md` (`tools/make-news.mjs` says how), and add its address to `sitemap.xml`. Ko-fi and Discord can link to it.
6. Merge, then run `deploy-site`, and `deploy-bot` when an answer changed.

The download button needs nothing: it follows the newest release by itself.

No font is loaded: the pages use those of the visitor's device. The drawings are Pantheon's own.

## Credit for players in a news post

When a player's idea or report led to a change, end that line with "Idea by Ada.", "Found by Ada." or "Map by Ada." Only names
that players chose for this may be used: those on the bot's `/credits` list (bot/README.md, "Thanking players who help") and those
given in the forms' question "What name may we thank you by, if this leads to a change?"
