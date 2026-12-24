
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


exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "method" });
  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }
  const key = String(body.key || "").trim().toUpperCase();
  const hwid = String(body.hwid || "").trim();
  if (!key || !hwid) return json(400, { error: "missing key or hwid" });
  const keys = await getJSON("keys.json", {});
  const row = keys[key];
  if (!row) return json(404, { error: "invalid" });
  const now = Date.now();
  if (row.redeemed && row.hwid && row.hwid !== hwid) return json(409, { error: "bound" });
  if (row.expires_at && Date.parse(row.expires_at) < now) return json(403, { error: "expired" });
  if (!row.redeemed) {
    const days = Number(row.days) || 1;
    row.redeemed = true; row.hwid = hwid; row.redeemed_at = nowIso();
    row.expires_at = new Date(now + daysToMs(days)).toISOString();
    row.token = randomToken(); keys[key] = row; await setJSON("keys.json", keys);
  } else if (!row.token) {
    row.token = randomToken(); keys[key] = row; await setJSON("keys.json", keys);
  }
  const sessions = await getJSON("sessions.json", {});
  sessions[row.token] = { key, hwid, expires_at: row.expires_at };
  await setJSON("sessions.json", sessions);
  return json(200, { token: row.token, expires_at: row.expires_at });
};
