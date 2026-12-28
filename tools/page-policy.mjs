// The content policy that every page on an address of its own is sent with (src/http.ts, pageHeaders), written out once more
// for tools/check-page.mjs, which asks the live page from outside. test/posts.test.ts keeps the two the same.
// The game's pictures come from Digital Extremes' server. pictures: false for the page as it was before (until 2026-12-28).
export const policy = (origin, pictures = true) => `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:${pictures ? ' https://content.warframe.com/PublicExport/Lotus/' : ''}; font-src 'self'; connect-src 'self' ${origin.replace(/^http/, 'ws')}`
  + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'";
