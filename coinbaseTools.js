// coinbaseTools.js — Coinbase Advanced Trade (CDP) READ-ONLY tools for the OpenClaw fleet.
// YHC-015 Phase 1. Read-only: account balances + market prices. NO trade execution.
//
// Auth: CDP Secret API Key. Each request is authorized with a short-lived JWT
// (ES256 for ECDSA keys, EdDSA for Ed25519 keys), generated per request and
// sent as `Authorization: Bearer <jwt>`. Uses Node's built-in crypto — no new deps.
//
// Required env (set in BOTH /root/.env and /opt/agent-router/.env):
//   COINBASE_API_KEY_NAME    = organizations/{org_id}/apiKeys/{key_id}   (JWT kid/sub)
//   COINBASE_API_PRIVATE_KEY = -----BEGIN EC PRIVATE KEY-----\n...        (PEM; \n may be escaped)
//
// Gating: only agents whose capability `crypto_read` is true may call these tools.
// (TOOL_DEFINITIONS is global to all agents in this router, so each handler enforces
//  the capability itself — do not rely on tool visibility for access control.)
//
// Trade execution is INTENTIONALLY NOT implemented here. Phase 2 (buy/sell) will live
// in a separate gated path with per-trade human confirmation + server-side USD caps.

const https = require('https');
const crypto = require('crypto');

const HOST = 'api.coinbase.com';

function getCreds() {
  const keyName = process.env.COINBASE_API_KEY_NAME;
  let priv = process.env.COINBASE_API_PRIVATE_KEY;
  if (priv) priv = priv.replace(/\\n/g, '\n');
  return { keyName, priv };
}

function b64url(input) {
  return Buffer.from(input).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Build a CDP JWT for a single request. method e.g. 'GET', path e.g. '/api/v3/brokerage/accounts'
function buildJWT(method, path) {
  const { keyName, priv } = getCreds();
  if (!keyName || !priv) {
    const e = new Error('COINBASE_NOT_CONFIGURED');
    e.code = 'COINBASE_NOT_CONFIGURED';
    throw e;
  }
  const keyObj = crypto.createPrivateKey(priv);
  const kt = keyObj.asymmetricKeyType; // 'ec' (ES256) | 'ed25519' (EdDSA)
  const alg = kt === 'ed25519' ? 'EdDSA' : 'ES256';
  const now = Math.floor(Date.now() / 1000);
  const header = { alg, kid: keyName, typ: 'JWT', nonce: crypto.randomBytes(16).toString('hex') };
  const payload = {
    sub: keyName,
    iss: 'cdp',
    nbf: now,
    exp: now + 120,
    // strip any query string from the uri claim — Coinbase signs method + host + path only
    uri: `${method} ${HOST}${path.split('?')[0]}`
  };
  const signingInput = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  let sig;
  if (alg === 'EdDSA') {
    sig = crypto.sign(null, Buffer.from(signingInput), keyObj);
  } else {
    // ieee-p1363 yields the JOSE r||s signature format ES256 requires
    sig = crypto.sign('sha256', Buffer.from(signingInput), { key: keyObj, dsaEncoding: 'ieee-p1363' });
  }
  return signingInput + '.' + b64url(sig);
}

function cbRequest(method, path) {
  return new Promise((resolve, reject) => {
    let jwt;
    try { jwt = buildJWT(method, path); } catch (e) { return reject(e); }
    const req = https.request({
      hostname: HOST, path, method,
      headers: {
        'Authorization': 'Bearer ' + jwt,
        'Content-Type': 'application/json',
        'User-Agent': 'openclaw-agent-router'
      }
    }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => {
        let parsed; try { parsed = JSON.parse(data); } catch { parsed = data; }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(parsed);
        else reject(Object.assign(new Error('Coinbase API ' + res.statusCode),
          { statusCode: res.statusCode, body: parsed }));
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function hasCryptoRead(agentId) {
  try {
    const caps = require('./capability-validator').getCapabilities(agentId) || {};
    return !!caps.crypto_read;
  } catch (e) {
    return false;
  }
}

const NOT_CONFIGURED = {
  success: false,
  error: 'Coinbase is not configured yet. A CDP Secret API key must be created and ' +
         'COINBASE_API_KEY_NAME + COINBASE_API_PRIVATE_KEY set in /root/.env (YHC-015).'
};

function apiErr(e) {
  if (e.code === 'COINBASE_NOT_CONFIGURED') return NOT_CONFIGURED;
  return { success: false, error: 'Coinbase API error ' + (e.statusCode || '') + ': ' +
           JSON.stringify(e.body || e.message) };
}

const COINBASE_TOOL_DEFS = [
  {
    name: 'coinbase_get_balances',
    description: 'READ-ONLY. List Coinbase account balances (holdings) with available and held ' +
      'amounts per currency. Returns only non-zero balances unless include_zero is true. ' +
      'This does NOT place any trade or move any funds.',
    input_schema: {
      type: 'object',
      properties: {
        include_zero: { type: 'boolean', description: 'Include zero-balance accounts (default false).' }
      }
    },
    handler: async (params, agentId) => {
      if (!hasCryptoRead(agentId)) return { success: false, error: 'crypto_read capability not enabled for agent: ' + agentId };
      try {
        const out = await cbRequest('GET', '/api/v3/brokerage/accounts?limit=250');
        const accts = (out.accounts || []).map(a => ({
          currency: a.currency,
          available: a.available_balance && a.available_balance.value,
          hold: a.hold && a.hold.value,
          name: a.name,
          type: a.type
        }));
        const filtered = (params && params.include_zero)
          ? accts
          : accts.filter(a => parseFloat(a.available || '0') > 0 || parseFloat(a.hold || '0') > 0);
        return { success: true, count: filtered.length, balances: filtered };
      } catch (e) { return apiErr(e); }
    }
  },
  {
    name: 'coinbase_get_price',
    description: 'READ-ONLY. Get the current price and 24h stats for a Coinbase trading pair ' +
      '(e.g. "BTC-USD", "ETH-USD"): price, 24h volume, and 24h percentage change. ' +
      'This does NOT place any trade.',
    input_schema: {
      type: 'object',
      properties: {
        product_id: { type: 'string', description: 'Trading pair, e.g. BTC-USD' }
      },
      required: ['product_id']
    },
    handler: async (params, agentId) => {
      if (!hasCryptoRead(agentId)) return { success: false, error: 'crypto_read capability not enabled for agent: ' + agentId };
      const pid = ((params && params.product_id) || '').toUpperCase();
      if (!pid) return { success: false, error: 'product_id is required (e.g. BTC-USD)' };
      try {
        const out = await cbRequest('GET', '/api/v3/brokerage/products/' + encodeURIComponent(pid));
        return {
          success: true,
          product_id: out.product_id || pid,
          price: out.price,
          base_currency: out.base_currency_id,
          quote_currency: out.quote_currency_id,
          volume_24h: out.volume_24h,
          price_change_24h_pct: out.price_percentage_change_24h
        };
      } catch (e) { return apiErr(e); }
    }
  }
];

module.exports = { COINBASE_TOOL_DEFS, buildJWT, cbRequest };
