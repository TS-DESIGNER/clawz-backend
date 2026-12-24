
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


const SALTA = "https://salta7.store";
const MAX_UPSTREAM = 2;
async function consumeTicket(ticket) {
  const tickets = await getJSON("tickets.json", {});
  const t = tickets[ticket];
  if (!t || t.used) return null;
  t.used = true; tickets[ticket] = t; await setJSON("tickets.json", tickets);
  return t;
}
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ticket = event.headers["x-ticket"] || event.headers["X-Ticket"] || "";
  if (!ticket) return json(401, { error: "no ticket" });
  const t = await consumeTicket(ticket);
  if (!t) return json(401, { error: "bad ticket" });
  const sessions = await getJSON("sessions.json", {});
  const sess = sessions[t.token];
  if (!sess) return json(401, { error: "session" });
  if (sess.expires_at && Date.parse(sess.expires_at) < Date.now()) return json(403, { error: "expired" });
  if (!process.env.SALTA_KEY) return json(500, { error: "salta not configured" });

  if (event.httpMethod === "GET") {
    const job_id = (event.queryStringParameters || {}).job_id;
    if (!job_id) return json(400, { error: "job_id" });
    const st = await fetch(`${SALTA}/task/status?job_id=${encodeURIComponent(job_id)}`, { headers: { Authorization: `Bearer ${process.env.SALTA_KEY}` } });
    const statusBody = await st.json().catch(()=>({}));
    let items = [];
    if (statusBody.status !== "running") {
      const it = await fetch(`${SALTA}/task/items?job_id=${encodeURIComponent(job_id)}`, { headers: { Authorization: `Bearer ${process.env.SALTA_KEY}` } });
      const itBody = await it.json().catch(()=>({}));
      items = itBody.items || [];
    }
    return json(200, { status: statusBody.status || "running", items, done: statusBody.done, total: statusBody.total });
  }
  if (event.httpMethod !== "POST") return json(405, { error: "method" });
  let body = {};
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }
  const invite = String(body.invite || "").trim();
  let tokens = Array.isArray(body.tokens) ? body.tokens.map(String) : [];
  const boosts_needed = Math.min(Number(body.boosts_needed) || MAX_UPSTREAM, MAX_UPSTREAM);
  if (!invite) return json(400, { error: "invite" });
  if (!tokens.length) return json(400, { error: "tokens" });
  if (tokens.length > MAX_UPSTREAM) {
    const excess = tokens.slice(MAX_UPSTREAM);
    tokens = tokens.slice(0, MAX_UPSTREAM);
    const bag = await getJSON(`excess/${t.token}.json`, { lines: [] });
    bag.lines = [...(bag.lines||[]), ...excess];
    bag.updated_at = new Date().toISOString();
    await setJSON(`excess/${t.token}.json`, bag);
  }
  tokens = tokens.slice(0, boosts_needed || MAX_UPSTREAM);
  const create = await fetch(`${SALTA}/task/create`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SALTA_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ tool: "boost", invite, tokens, boosts_needed: tokens.length }),
  });
  const created = await create.json().catch(()=>({}));
  if (!create.ok || !created.job_id) return json(502, { error: "salta", detail: created });
  return json(200, { job_id: created.job_id, status: created.status || "running" });
};
