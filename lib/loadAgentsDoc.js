// Load AGENTS.md from Notion proxy and cache it
// File: /opt/openclaw/lib/loadAgentsDoc.js
// Cache: 1 hour TTL in memory
// On failure: return empty string (graceful degradation)

const http = require('http');

let cachedAgentsDoc = null;
let cacheTimestamp = null;
const CACHE_TTL_MS = 3600000; // 1 hour
const NOTION_AGENTS_PAGE_ID = '34728547eaa7818f8522ebe7f8d14b6c';

async function fetchAgentsDocFromNotion() {
  return new Promise((resolve) => {
    const postData = JSON.stringify({
      pageId: NOTION_AGENTS_PAGE_ID,
      format: 'markdown'
    });

    const options = {
      hostname: 'localhost',
      port: 19000,
      path: '/fetch',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 5000
    };

    const req = http.request(options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const agentsDoc = parsed.text || '';
          resolve(agentsDoc);
        } catch (err) {
          console.warn('[AGENTS.md] Failed to parse Notion proxy response:', err.message);
          resolve('');
        }
      });
    });

    req.on('error', (err) => {
      console.warn('[AGENTS.md] Notion proxy unreachable at localhost:19000:', err.message);
      resolve('');
    });

    req.on('timeout', () => {
      req.abort();
      console.warn('[AGENTS.md] Notion proxy request timeout');
      resolve('');
    });

    req.write(postData);
    req.end();
  });
}

async function loadAgentsDoc() {
  const now = Date.now();

  // Return cached copy if fresh (within 1 hour)
  if (cachedAgentsDoc !== null && cacheTimestamp !== null && (now - cacheTimestamp) < CACHE_TTL_MS) {
    return cachedAgentsDoc;
  }

  // Fetch fresh copy from Notion proxy
  const doc = await fetchAgentsDocFromNotion();
  cachedAgentsDoc = doc;
  cacheTimestamp = now;

  if (doc) {
    console.log(`[AGENTS.md] Loaded from Notion (${doc.length} chars)`);
  } else {
    console.warn('[AGENTS.md] Loaded empty (Notion proxy unreachable or parse error)');
  }

  return doc;
}

module.exports = { loadAgentsDoc };
