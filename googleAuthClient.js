// googleAuthClient.js — CK-526: Shared Google OAuth2 client for fleet tools
// Usage: const { getGoogleAuthClient } = require("./googleAuthClient");

const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const VAULT_PATH = path.join(__dirname, ".credentials.json");

const SCOPES = [
  "https://www.googleapis.com/auth/bigquery.readonly",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/webmasters",
  "https://www.googleapis.com/auth/webmasters.readonly",
];

let _cachedClient = null;

function _createOAuth2() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "urn:ietf:wg:oauth:2.0:oob";
  if (!clientId || !clientSecret) {
    throw new Error("[googleAuthClient] GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set");
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

function _readVault() {
  if (!fs.existsSync(VAULT_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(VAULT_PATH, "utf8"));
  } catch (e) {
    console.error("[googleAuthClient] Failed to read vault:", e.message);
    return null;
  }
}

function _writeVault(tokens) {
  const data = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expiry_date: tokens.expiry_date,
    token_type: tokens.token_type || "Bearer",
    scope: tokens.scope,
    saved_at: new Date().toISOString(),
  };
  fs.writeFileSync(VAULT_PATH, JSON.stringify(data, null, 2), "utf8");
  console.log("[googleAuthClient] Tokens saved to", VAULT_PATH);
}

async function _interactiveFlow(client) {
  const url = client.generateAuthUrl({ access_type: "offline", scope: SCOPES, prompt: "consent" });
  console.log("\n=== Google OAuth Consent ===");
  console.log("Open this URL in a browser:\n");
  console.log(url);
  console.log("\nPaste the authorization code below:\n");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code = await new Promise((resolve) => rl.question("Code: ", (ans) => { rl.close(); resolve(ans.trim()); }));

  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);
  _writeVault(tokens);
  return client;
}

async function getGoogleAuthClient() {
  if (_cachedClient) return _cachedClient;

  const client = _createOAuth2();

  // Auto-persist refreshed tokens
  client.on("tokens", (tokens) => {
    const existing = _readVault() || {};
    const merged = { ...existing, ...tokens, saved_at: new Date().toISOString() };
    if (!merged.refresh_token && existing.refresh_token) merged.refresh_token = existing.refresh_token;
    fs.writeFileSync(VAULT_PATH, JSON.stringify(merged, null, 2), "utf8");
    console.log("[googleAuthClient] Refreshed tokens persisted");
  });

  const stored = _readVault();
  if (stored && stored.refresh_token) {
    client.setCredentials(stored);
    _cachedClient = client;
    return client;
  }

  // No stored tokens — run interactive flow
  await _interactiveFlow(client);
  _cachedClient = client;
  return client;
}

module.exports = { getGoogleAuthClient, SCOPES };
