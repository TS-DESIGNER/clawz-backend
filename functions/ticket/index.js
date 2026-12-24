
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
  const token = String(body.token || "").trim();
  const hwid = String(body.hwid || "").trim();
  if (!token || !hwid) return json(400, { error: "missing" });
  const sessions = await getJSON("sessions.json", {});
  const s = sessions[token];
  if (!s) return json(401, { error: "invalid" });
  if (s.hwid !== hwid) return json(401, { error: "hwid" });
  if (s.expires_at && Date.parse(s.expires_at) < Date.now()) return json(403, { error: "expired" });
  const ticket = randomToken();
  const tickets = await getJSON("tickets.json", {});
  tickets[ticket] = { token, hwid, used: false, created_at: nowIso() };
  await setJSON("tickets.json", tickets);
  return json(200, { ticket });
};
