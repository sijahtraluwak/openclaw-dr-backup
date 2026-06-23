#!/usr/bin/env node
// google-gap-detector.js v3 — startsWith matching, read-only awareness
const fs = require("fs");
const agentId = process.argv[2];
if (!agentId) { console.error("Usage: node google-gap-detector.js <agentId>"); process.exit(1); }

function hasAny(scopes, prefixes) {
  return prefixes.some(function(p){ return scopes.some(function(s){ return s === p || s.indexOf(p) === 0; }); });
}
function hasWrite(scopes, base) {
  // true if the full (write) scope present, not just .readonly
  return scopes.some(function(s){ return s === base; });
}

var CATS = [
  {
    name:"Email (Gmail)", icon:"📧", tools:8, billing:false,
    check: function(sc) {
      var full = hasAny(sc,["gmail.readonly","gmail.send","gmail.modify","mail.google.com/"]);
      var send = hasAny(sc,["gmail.send","gmail.modify","mail.google.com/"]);
      if (!full) return {ok:false, note:"SCOPE MISSING"};
      if (!send) return {ok:true, note:"read-only only (no gmail.send)"};
      return {ok:true, note:"ENABLED"};
    }
  },
  {
    name:"Drive & Documents", icon:"💾", tools:14, billing:false,
    check: function(sc) {
      var hasDrive = hasAny(sc,["drive"]);
      var hasDoc   = hasAny(sc,["documents"]);
      var hasSheet = hasAny(sc,["spreadsheets"]);
      var hasSlide = hasAny(sc,["presentations"]);
      if (!hasDrive && !hasDoc && !hasSheet && !hasSlide) return {ok:false, note:"SCOPE MISSING"};
      var rw = hasWrite(sc,"drive") || hasWrite(sc,"documents") || hasWrite(sc,"spreadsheets") || hasWrite(sc,"presentations");
      return {ok:true, note: rw ? "ENABLED (rw)" : "ENABLED (read-only subset)"};
    }
  },
  {
    name:"Calendar, Tasks & Productivity", icon:"📅", tools:12, billing:false,
    check: function(sc) {
      var hasCal = hasAny(sc,["calendar"]);
      var hasTask = hasAny(sc,["tasks"]);
      var hasContact = hasAny(sc,["contacts"]);
      if (!hasCal && !hasTask && !hasContact) return {ok:false, note:"SCOPE MISSING"};
      var rw = hasWrite(sc,"calendar") || hasWrite(sc,"tasks") || hasWrite(sc,"contacts");
      return {ok:true, note: rw ? "ENABLED (rw)" : "ENABLED (read-only subset)"};
    }
  },
  {
    name:"YouTube & Media", icon:"🎥", tools:10, billing:false,
    check: function(sc) {
      var hasYT = hasAny(sc,["youtube"]);
      var hasPhoto = hasAny(sc,["photoslibrary"]);
      if (!hasYT && !hasPhoto) return {ok:false, note:"SCOPE MISSING"};
      var rw = hasWrite(sc,"youtube") || hasWrite(sc,"photoslibrary");
      return {ok:true, note: rw ? "ENABLED (rw)" : "ENABLED (read-only subset)"};
    }
  },
  {
    name:"Maps & Geo", icon:"🗺️", tools:14, billing:true,
    check: function(sc) { return {ok:true, note:"SHARED API KEY — billing required"}; }
  },
  {
    name:"AI & ML", icon:"🤖", tools:22, billing:true,
    check: function(sc) {
      if (!hasAny(sc,["cloud-platform"])) return {ok:false, note:"SCOPE MISSING — add cloud-platform to OAuth (unlocks 76 tools)"};
      return {ok:true, note:"Scope OK — billing required for paid calls"};
    }
  },
  {
    name:"Analytics & Marketing", icon:"📊", tools:25, billing:false,
    check: function(sc) {
      if (!hasAny(sc,["analytics","bigquery"])) return {ok:false, note:"SCOPE MISSING — add analytics.readonly"};
      return {ok:true, note:"ENABLED"};
    }
  },
  {
    name:"GCP Infrastructure & Serverless", icon:"☁️", tools:54, billing:true,
    check: function(sc) {
      if (!hasAny(sc,["cloud-platform"])) return {ok:false, note:"SCOPE MISSING — add cloud-platform to OAuth"};
      return {ok:true, note:"Scope OK — billing required"};
    }
  },
];

var tokenPath = "/root/rag/agents/" + agentId + "/google_auth/token.json";
if (!fs.existsSync(tokenPath)) { console.error("No token.json for " + agentId); process.exit(1); }
var token = JSON.parse(fs.readFileSync(tokenPath, "utf8"));
var rawScopes = token.scopes || (token.scope ? token.scope.split(" ") : []);
var scopes = rawScopes.map(function(s){
  return s.replace("https://www.googleapis.com/auth/","")
          .replace("https://mail.google.com/","mail.google.com/");
});

var ok=0, blocked=0, needCloud=false, lines=[];

for (var i=0;i<CATS.length;i++) {
  var cat = CATS[i];
  var r = cat.check(scopes);
  var icon = r.ok ? (r.note.indexOf("billing")>=0 || r.note.indexOf("Scope OK")>=0 ? "⚠️ " : "✅") : "❌";
  if (r.ok) ok += cat.tools; else { blocked += cat.tools; if (r.note.indexOf("cloud-platform")>=0) needCloud=true; }
  lines.push(icon + " " + cat.icon + " " + (cat.name + "                              ").substring(0,32) + " [" + cat.tools + "]  " + r.note);
}

console.log("[" + agentId + "] " + ok + "/156 accessible | " + blocked + " blocked | " + scopes.length + " scopes");
lines.forEach(function(l){ console.log("  " + l); });
if (needCloud) console.log("  → FIX: add cloud-platform scope (setup_oauth_full.py) → unlocks 76 tools");
console.log("");
