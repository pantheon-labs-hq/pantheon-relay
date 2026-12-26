// The pages (/terms, /privacy) as HTML from their text (pages/text.ts): a small Markdown subset, enough for that text
// and no more: headings (# ##), paragraphs, "-" and "1." lists, "> " quotes (with a list inside), tables, **bold**,
// *italic* and the contact address as a mail link. Everything is escaped first: the text holds no HTML of its own.
import type { Env } from '../env';
import { fail } from '../http';
import { PRIVACY, TERMS, TERMS_VERSION } from './text';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s: string, mail: string): string {
  let h = esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
  if (mail) h = h.split(esc(mail)).join('<a href="mailto:' + esc(mail) + '">' + esc(mail) + '</a>');
  return h.replace(/\b(https:\/\/[A-Za-z0-9.-]+\/[a-z]+)\b/g, '<a href="$1">$1</a>');
}

// The blocks of a page: lines grouped by kind, a blank line ending each.
export function renderMarkdown(text: string, mail = ''): string {
  const out: string[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m: RegExpExecArray | null;
    if ((m = /^(#{1,2}) (.*)$/.exec(line))) { out.push('<h' + m[1].length + '>' + inline(m[2], mail) + '</h' + m[1].length + '>'); i++; continue; }
    const run = (re: RegExp) => { const got: string[] = []; while (i < lines.length && re.test(lines[i])) got.push(lines[i++]); return got; };
    if (line.startsWith('> ')) { out.push('<blockquote>' + renderMarkdown(run(/^> /).map(l => l.slice(2)).join('\n'), mail) + '</blockquote>'); continue; }
    if (line.startsWith('|')) {
      const rows = run(/^\|/).filter(r => !/^\|[-| ]+\|$/.test(r)).map(r => r.slice(1, -1).split('|').map(c => c.trim()));
      const [head, ...body] = rows;
      out.push('<table><thead><tr>' + head.map(c => '<th>' + inline(c, mail) + '</th>').join('') + '</tr></thead><tbody>'
        + body.map(r => '<tr>' + r.map(c => '<td>' + inline(c, mail) + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const list = (re: RegExp, tag: string) => {
      const items: string[] = [];
      while (i < lines.length && (re.test(lines[i]) || (items.length && /^ {2}\S/.test(lines[i])))) {
        if (re.test(lines[i])) items.push(lines[i].replace(re, '')); else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      out.push('<' + tag + '>' + items.map(x => '<li>' + inline(x, mail) + '</li>').join('') + '</' + tag + '>');
    };
    if (/^- /.test(line)) { list(/^- /, 'ul'); continue; }
    if (/^\d+\. /.test(line)) { list(/^\d+\. /, 'ol'); continue; }
    // A line of no kind above (an indented one) is a paragraph of its own: each turn takes a line, or this never ends.
    const words = run(/^(?![#>|]|- |\d+\. )\S/);
    out.push('<p>' + inline((words.length ? words : [lines[i++].trim()]).join(' '), mail) + '</p>');
  }
  return out.join('\n');
}

const STYLE = 'body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fff}'
  + 'h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:2rem}table{border-collapse:collapse;font-size:.92rem}'
  + 'th,td{border:1px solid #ccc;padding:.4rem .5rem;vertical-align:top;text-align:left}blockquote{border-left:4px solid #999;margin:1rem 0;padding:.1rem 1rem;background:#f4f4f4}'
  + '@media (prefers-color-scheme:dark){body{color:#e8e8e8;background:#161616}th,td{border-color:#555}blockquote{background:#222;border-color:#777}a{color:#8ab4ff}}';

export const pageUrl = (env: Env, page: 'terms' | 'privacy') => 'https://' + env.RELAY_HOST + '/' + page;
export const pagesPublished = (env: Env) => /^\d{4}-\d{2}-\d{2}$/.test(env.TERMS_DATE || '');

// The whole page, filled in. Throws 404 while TERMS_DATE is not set (the pages are not published yet).
export function pageHtml(env: Env, page: 'terms' | 'privacy'): string {
  if (!pagesPublished(env)) fail(404, 'not_found', 'No such route.');
  const fill = (s: string) => s.replace(/\{version\}/g, String(TERMS_VERSION)).replace(/\{date\}/g, env.TERMS_DATE)
    .replace(/\{host\}/g, env.RELAY_HOST).replace(/\{contact\}/g, env.CONTACT || '').replace(/\{privacy\}/g, pageUrl(env, 'privacy'));
  const text = fill(page === 'terms' ? TERMS : PRIVACY);
  const title = page === 'terms' ? 'Pantheon relay: terms of use' : 'Pantheon relay: privacy notice';
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>' + esc(title) + '</title><style>' + STYLE + '</style></head><body>\n' + renderMarkdown(text, env.CONTACT || '') + '\n</body></html>\n';
}

export function pageResponse(env: Env, page: 'terms' | 'privacy'): Response {
  return new Response(pageHtml(env, page), { status: 200, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600',
    // A page of text: no scripts, no frames, nothing fetched but its own inline style.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
  } });
}
