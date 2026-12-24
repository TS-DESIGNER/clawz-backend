
const { getStore } = require("@netlify/blobs");
function store(){ return getStore({ name: "clawz", consistency: "strong" }); }
async function getJSON(key, fallback={}){
  const raw = await store().get(key, { type: "text" });
  if(!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}
async function setJSON(key, value){ await store().set(key, JSON.stringify(value)); }
function daysToMs(d){ return Number(d)*86400000; }
function nowIso(){ return new Date().toISOString(); }
function cors(){ return {
  "access-control-allow-origin":"*",
  "access-control-allow-headers":"content-type,x-ticket,x-admin-secret,authorization",
  "access-control-allow-methods":"GET,POST,OPTIONS",
  "content-type":"application/json"
};}
function json(status, body){ return { statusCode: status, headers: cors(), body: JSON.stringify(body) }; }
function randomToken(){ return require("crypto").randomBytes(24).toString("hex"); }


function parseDays(s){ const m=String(s).trim().toLowerCase().match(/^(\d+)d$/); return m?Number(m[1]):1; }
function parseLine(line){
  line=String(line).trim(); if(!line||line.startsWith("#")) return null;
  let days=1, key=line;
  if(line.includes("\t")){ const [a,b]=line.split("\t"); days=parseDays(a); key=b; }
  else { const parts=line.split(/\s+/); if(parts.length>=2 && /^\d+d$/i.test(parts[0])){ days=parseDays(parts[0]); key=parts.slice(1).join(""); } }
  key=String(key||"").trim().toUpperCase();
  if(!key.startsWith("CLAWZ-")) return null;
  return { key, days };
}
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "method" });
  const secret = event.headers["x-admin-secret"] || event.headers["X-Admin-Secret"];
  if (!secret || secret !== process.env.ADMIN_SECRET) return json(401, { error: "unauthorized" });
  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }
  const lines = [];
  if (Array.isArray(body.keys)) lines.push(...body.keys);
  if (typeof body.text === "string") lines.push(...body.text.split(/\r?\n/));
  const keys = await getJSON("keys.json", {});
  let added=0, skipped=0;
  for (const line of lines) {
    const p = parseLine(line);
    if (!p) continue;
    if (keys[p.key]) { if (!keys[p.key].redeemed) keys[p.key].days = p.days; skipped++; continue; }
    keys[p.key] = { days: p.days, redeemed: false, hwid: null, token: null, redeemed_at: null, expires_at: null };
    added++;
  }
  await setJSON("keys.json", keys);
  return json(200, { ok: true, added, skipped, total: Object.keys(keys).length });
};
