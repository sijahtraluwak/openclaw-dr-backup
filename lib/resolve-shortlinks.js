/**
 * resolve-shortlinks.js — Fleet-wide URL shortlink resolver
 * Resolves t.co, bit.ly, goo.gl, ow.ly, tinyurl.com, is.gd, buff.ly etc.
 * before content is written to Notion.
 */
const https = require('https');
const http = require('http');

const SHORTLINK_DOMAINS = new Set([
  't.co', 'bit.ly', 'goo.gl', 'ow.ly', 'tinyurl.com', 'is.gd',
  'buff.ly', 'j.mp', 'rb.gy', 'cutt.ly', 'shorturl.at', 'tiny.cc'
]);

function isShortlink(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return SHORTLINK_DOMAINS.has(host);
  } catch { return false; }
}

function resolveUrl(url, maxRedirects = 5) {
  return new Promise((resolve) => {
    if (maxRedirects <= 0) return resolve(url);
    const mod = url.startsWith('https') ? https : http;
    const req = mod.request(url, { method: 'HEAD', timeout: 5000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        let next = res.headers.location;
        // Handle relative redirects
        if (next.startsWith('/')) {
          const u = new URL(url);
          next = u.origin + next;
        }
        // If the redirect target is still a shortlink, follow it
        if (isShortlink(next)) {
          return resolveUrl(next, maxRedirects - 1).then(resolve);
        }
        resolve(next);
      } else {
        resolve(url);
      }
    });
    req.on('error', () => resolve(url));
    req.on('timeout', () => { req.destroy(); resolve(url); });
    req.end();
  });
}

/**
 * Resolve all shortlinks in a text string.
 * Finds URLs matching known shortlink domains and replaces them with final destinations.
 */
async function resolveShortlinksInText(text) {
  if (!text || typeof text !== 'string') return text;
  const urlRegex = /https?:\/\/[^\s)\]>"]+/g;
  const matches = text.match(urlRegex);
  if (!matches) return text;

  const toResolve = [...new Set(matches.filter(isShortlink))];
  if (toResolve.length === 0) return text;

  const resolved = await Promise.all(toResolve.map(async (short) => {
    const final = await resolveUrl(short);
    return { short, final };
  }));

  let result = text;
  for (const { short, final } of resolved) {
    if (final !== short) {
      result = result.split(short).join(final);
      console.log(`[shortlink-resolver] ${short} → ${final}`);
    }
  }
  return result;
}

module.exports = { resolveShortlinksInText, resolveUrl, isShortlink };
