/**
 * googleClient.js — Reusable authenticated Google API client for __AGENT_ID__
 * v2.1: Proactive token refresh (auto-refreshes if expiry within 5 minutes)
 */
'use strict';

const { google } = require('/opt/agent-router/node_modules/googleapis');
const fs = require('fs');
const path = require('path');

const AUTH_DIR    = '__AUTH_DIR__';
const TOKEN_FILE  = path.join(AUTH_DIR, 'token.json');
const CREDS_FILE  = path.join(AUTH_DIR, 'credentials.json');

const REFRESH_THRESHOLD_MS = 5 * 60 * 1000;

function loadOAuthClient() {
  const _raw = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8')); const creds = _raw.installed || _raw.web;
  const token = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));

  const oauth2 = new google.auth.OAuth2(
    creds.client_id,
    creds.client_secret,
    'http://localhost:8080'
  );

  oauth2.setCredentials({
    access_token:  token.access_token,
    refresh_token: token.refresh_token,
    token_type:    token.token_type || 'Bearer',
    expiry_date:   token.expiry_date || 0,
  });

  oauth2.on('tokens', (newTokens) => {
    try {
      const current = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
      const updated = Object.assign({}, current, newTokens);
      fs.writeFileSync(TOKEN_FILE, JSON.stringify(updated, null, 2), { mode: 0o600 });
      const expiryStr = newTokens.expiry_date
        ? new Date(newTokens.expiry_date).toISOString()
        : 'unknown';
      console.log('[googleClient:__AGENT_ID__] Auto-refreshed Google token — expires: ' + expiryStr);
    } catch (e) { /* non-fatal */ }
  });

  return oauth2;
}

async function loadOAuthClientFresh() {
  const token = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
  const expiresIn = (token.expiry_date || 0) - Date.now();

  if (expiresIn < REFRESH_THRESHOLD_MS) {
    console.log('[googleClient:__AGENT_ID__] Token expires in ' + Math.round(expiresIn / 1000) + 's — proactively refreshing...');
    try {
      await runRefresh();
    } catch (e) {
      console.error('[googleClient:__AGENT_ID__] Proactive refresh failed: ' + e.message + ' — continuing with existing token');
    }
  }

  return loadOAuthClient();
}

async function runRefresh() {
  const _raw = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8')); const creds = _raw.installed || _raw.web;
  const token = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));

  const oauth2 = new google.auth.OAuth2(
    creds.client_id,
    creds.client_secret,
    'http://localhost:8080'
  );
  oauth2.setCredentials({ refresh_token: token.refresh_token });

  const { credentials } = await oauth2.refreshAccessToken();
  const updated = Object.assign({}, token, {
    access_token: credentials.access_token,
    expiry_date:  credentials.expiry_date,
    token_type:   credentials.token_type || token.token_type,
  });
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(updated, null, 2), { mode: 0o600 });

  const expiryStr = credentials.expiry_date
    ? new Date(credentials.expiry_date).toISOString()
    : 'unknown';
  console.log('[googleClient:__AGENT_ID__] Proactive refresh OK — expires: ' + expiryStr);
}

function getGmailClient()    { return google.gmail({ version: 'v1', auth: loadOAuthClient() }); }
function getDriveClient()    { return google.drive({ version: 'v3', auth: loadOAuthClient() }); }
function getCalendarClient() { return google.calendar({ version: 'v3', auth: loadOAuthClient() }); }
function getSheetsClient()   { return google.sheets({ version: 'v4', auth: loadOAuthClient() }); }
function getDocsClient()     { return google.docs({ version: 'v1', auth: loadOAuthClient() }); }
function getYouTubeClient()  { return google.youtube({ version: 'v3', auth: loadOAuthClient() }); }
function getPhotosAuth()     { return loadOAuthClient(); }

async function getGmailClientFresh()    { return google.gmail({ version: 'v1', auth: await loadOAuthClientFresh() }); }
async function getDriveClientFresh()    { return google.drive({ version: 'v3', auth: await loadOAuthClientFresh() }); }
async function getCalendarClientFresh() { return google.calendar({ version: 'v3', auth: await loadOAuthClientFresh() }); }


// Shared OAuth2 client — required by googleAITools.js
const oauth2Client = loadOAuthClient();

module.exports = {
  oauth2Client,
  getGmailClient,
  getDriveClient,
  getCalendarClient,
  getSheetsClient,
  getDocsClient,
  getYouTubeClient,
  getPhotosAuth,
  getGmailClientFresh,
  getDriveClientFresh,
  getCalendarClientFresh,
};
