# Pantheon's website

Four small pages on `pantheon-labs-hq.com`:

| Address | What it is |
| --- | --- |
| `/` | A start page with links to both forms |
| `/report` | The form "Report a problem in Pantheon" |
| `/idea` | The form "Share an idea for Pantheon" |
| anything else | "Not found", with a way back |

The forms themselves run at Tally, in a frame. Answers go to Tally and never pass through this site. `?version=0.1.94` at the end of an address is handed to the form, so an answer says which Pantheon it is about.

- **Files only.** No code runs at Cloudflare for a visit, so visits don't use up the free daily requests that the relay and the bot share.
- **The look.** `public/site.css` holds the page's colours. The colours inside the form are set at Tally (Customize, theme "Custom"): background `#16132a`, text `#f3ead2`, button and accent `#c9a24a`, button text `#16132a`. Change both together.
- **What a page may load** is in `public/_headers`: only this site and Tally.
- **When Tally's script can't load,** `public/form.js` shows the form in a tall plain frame, and the link under it opens the form at Tally.

Try it: `npx wrangler dev --config site/wrangler.jsonc`. Check it: `npm run test:site`.

Deploy: the `deploy-site` workflow, started by hand from `main`, waits for the owner's approval. To take the site down, delete the Worker `pantheon-site` in Cloudflare; the forms stay open at their `tally.so` addresses.

The heading font is Cinzel, under the SIL Open Font License (`public/art/cinzel-LICENSE.txt`). The drawings are Pantheon's own.
