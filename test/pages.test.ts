// The terms and privacy pages: unpublished (404, terms null) until TERMS_DATE is set; then served as plain HTML with
// the version, date, host and contact filled in, no script, and named in /v1/info.
import { describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { route } from '../src/router';
import { renderMarkdown } from '../src/pages/render';
import { PRIVACY, TERMS, TERMS_VERSION } from '../src/pages/text';
import type { Env } from '../src/env';
import { call, E, HOST, j, T0 } from './helpers';

async function get(env: Env, path: string) {
  const ctx = createExecutionContext();
  const res = await route(env, new Request('https://' + HOST + path), ctx, T0);
  await waitOnExecutionContext(ctx);
  return res;
}
const published = () => ({ ...E, TERMS_DATE: '2026-12-22' }) as Env;

describe('terms and privacy pages', () => {
  it('are not published while TERMS_DATE is empty: 404, and /v1/info says terms null', async () => {
    expect(E.TERMS_DATE || '').toBe('');
    expect((await call('GET', '/terms')).status).toBe(404);
    expect((await call('GET', '/privacy')).status).toBe(404);
    const info = await j<{ terms: string | null, privacy: string | null, termsVersion: number | null }>(await call('GET', '/v1/info'));
    expect(info.terms).toBeNull();
    expect(info.privacy).toBeNull();
    expect(info.termsVersion).toBeNull();
  });

  it('with TERMS_DATE set, are served as HTML with the version, date, host and contact, and no script', async () => {
    for (const page of ['terms', 'privacy']) {
      const r = await get(published(), '/' + page);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
      const html = await r.text();
      expect(html).toContain('Version ' + TERMS_VERSION + ', published 2026-12-22');
      expect(html).toContain('<a href="mailto:contact@pantheon-labs-hq.com">contact@pantheon-labs-hq.com</a>');
      expect(html).not.toMatch(/<script|\{(version|date|host|contact|privacy)\}|\*\*|\[OWNER/);
      expect(html).toMatch(/<h1>Pantheon relay: (terms of use|privacy notice)<\/h1>/);
    }
    const terms = await (await get(published(), '/terms')).text();
    expect(terms).toContain('at ' + HOST + '.');
    expect(terms).toContain('<a href="https://' + HOST + '/privacy">https://' + HOST + '/privacy</a>');
    expect(terms).toContain('<blockquote>');
    expect(terms).toContain('<ol><li>Be decent.');
    const privacy = await (await get(published(), '/privacy')).text();
    expect(privacy).toContain('<table><thead><tr><th>What</th>');
    expect((privacy.match(/<tr>/g) || []).length).toBe(15);   // the header and 14 rows
    expect((await get(published(), '/terms/x')).status).toBe(404);
    expect((await get(published(), '/v1/terms')).status).toBe(404);
  });

  it('are named in /v1/info once published', async () => {
    const o = await j<{ terms: string, privacy: string, termsVersion: number, termsDate: string, contact: string }>(await get(published(), '/v1/info'));
    expect(o.terms).toBe('https://' + HOST + '/terms');
    expect(o.privacy).toBe('https://' + HOST + '/privacy');
    expect(o.termsVersion).toBe(TERMS_VERSION);
    expect(o.termsDate).toBe('2026-12-22');
    expect(o.contact).toBe('contact@pantheon-labs-hq.com');
  });

  it('a TERMS_DATE that is not a date publishes nothing', async () => {
    expect((await get({ ...E, TERMS_DATE: 'soon' } as Env, '/terms')).status).toBe(404);
  });

  it('a line of no known kind is still a paragraph, and the page ends', () => {
    expect(renderMarkdown('- a\n\n    b\n### c')).toBe('<ul><li>a</li></ul>\n<p>b</p>\n<p>### c</p>');
  });

  it('escape anything that looks like HTML in the text', () => {
    expect(renderMarkdown('a <b>x</b> & "y"')).toBe('<p>a &lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;</p>');
    expect(TERMS + PRIVACY).not.toMatch(/<[a-z]/);
  });
});
