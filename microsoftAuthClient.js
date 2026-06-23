// microsoftAuthClient.js — Microsoft Graph API OAuth2 token manager
// Personal Microsoft accounts (Hotmail/Outlook.com) via "consumers" tenant
// Credentials: MS_CLIENT_ID, MS_CLIENT_SECRET in agent .env or process.env
// Tokens stored at /root/rag/agents/hotmail/.ms-tokens.json

const https = require('https');
const querystring = require('querystring');
const fs = require('fs');
const path = require('path');

const TENANT = "consumers";
const TOKEN_URL = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`;
const AUTH_URL  = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`;
const VAULT_PATH = '/root/rag/agents/hotmail/.ms-tokens.json';

const SCOPES = [
  'offline_access',
  'User.Read',
  'Mail.ReadWrite',
  'Mail.Send',
  'Calendars.ReadWrite',
  'Contacts.ReadWrite',
  'Files.ReadWrite',
  'Tasks.ReadWrite',
  'Notes.ReadWrite',
].join(' ');

function _creds() {
  const clientId     = process.env.MS_CLIENT_ID;
  const clientSecret = process.env.MS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('[msAuth] MS_CLIENT_ID and MS_CLIENT_SECRET must be set in env');
  }
  return { clientId, clientSecret };
}

function _readVault() {
  try {
    if (fs.existsSync(VAULT_PATH)) return JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8'));
  } catch (e) {
    console.error('[msAuth] Failed to read vault:', e.message);
  }
  return null;
}

function _writeVault(tokens) {
  const data = {
    access_token:  tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at:    Date.now() + (tokens.expires_in || 3600) * 1000,
    scope:         tokens.scope,
    saved_at:      new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(VAULT_PATH), { recursive: true });
  fs.writeFileSync(VAULT_PATH, JSON.stringify(data, null, 2), 'utf8');
  console.log('[msAuth] Tokens saved to', VAULT_PATH);
  return data;
}

function _post(urlStr, body) {
  return new Promise((resolve, reject) => {
    const postData = querystring.stringify(body);
    const urlObj   = new URL(urlStr);
    const opts = {
      hostname: urlObj.hostname,
      path:     urlObj.pathname,
      method:   'POST',
      headers: {
        'Content-Type':   'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData),
      },
    };
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) reject(new Error(`[msAuth] ${parsed.error}: ${parsed.error_description}`));
          else resolve(parsed);
        } catch (e) {
          reject(new Error('[msAuth] Failed to parse token response: ' + data));
        }
      });
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

async function _refresh(refreshToken) {
  const { clientId, clientSecret } = _creds();
  const tokens = await _post(TOKEN_URL, {
    client_id:     clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type:    'refresh_token',
    scope:         SCOPES,
  });
  if (tokens.refresh_token) {
    return _writeVault(tokens);
  }
  // Microsoft may not return a new refresh_token; keep the old one
  return _writeVault({ ...tokens, refresh_token: refreshToken });
}

async function getAccessToken() {
  const vault = _readVault();
  if (!vault) {
    throw new Error('[msAuth] No tokens found. Run the auth setup: node /opt/agent-router/scripts/ms-auth-setup.js');
  }
  // Refresh if within 5 minutes of expiry
  if (vault.expires_at && Date.now() < vault.expires_at - 300000) {
    return vault.access_token;
  }
  if (!vault.refresh_token) {
    throw new Error('[msAuth] Token expired and no refresh_token. Re-run auth setup.');
  }
  console.log('[msAuth] Refreshing access token...');
  const refreshed = await _refresh(vault.refresh_token);
  return refreshed.access_token;
}

// Called from the setup script — not used at runtime
function getAuthUrl(redirectUri) {
  const { clientId } = _creds();
  const params = querystring.stringify({
    client_id:     clientId,
    response_type: 'code',
    redirect_uri:  redirectUri,
    scope:         SCOPES,
    response_mode: 'query',
  });
  return `${AUTH_URL}?${params}`;
}

async function exchangeCode(code, redirectUri) {
  const { clientId, clientSecret } = _creds();
  const tokens = await _post(TOKEN_URL, {
    client_id:     clientId,
    client_secret: clientSecret,
    code,
    redirect_uri:  redirectUri,
    grant_type:    'authorization_code',
    scope:         SCOPES,
  });
  return _writeVault(tokens);
}

module.exports = { getAccessToken, getAuthUrl, exchangeCode };
