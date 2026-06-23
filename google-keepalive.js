#!/usr/bin/env node
// google-keepalive.js — Refresh Google OAuth token every 6 hours

const fs = require("fs");
const path = require("path");

// Load .env
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, "utf8");
  envContent.split("\n").forEach(line => {
    const [key, ...rest] = line.split("=");
    if (key && !key.startsWith("#")) {
      process.env[key.trim()] = rest.join("=").trim();
    }
  });
}

const { getGoogleAuthClient } = require("/opt/agent-router/googleAuthClient");
const { google } = require("googleapis");

async function refreshToken() {
  try {
    const auth = await getGoogleAuthClient();
    const gmail = google.gmail({ version: "v1", auth });
    const result = await gmail.users.getProfile({ userId: "me" });
    
    console.log("[KEEPALIVE] ✓ Token refreshed at " + new Date().toISOString());
    console.log("[KEEPALIVE] Profile: " + result.data.emailAddress);
    process.exit(0);
  } catch (error) {
    console.error("[KEEPALIVE] ✗ Failed to refresh token:", error.message);
    process.exit(1);
  }
}

refreshToken();
