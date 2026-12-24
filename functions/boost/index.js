
const OWNER = process.env.GH_OWNER || "TS-DESIGNER";
const REPO = process.env.GH_REPO || "clawz-backend";
const BRANCH = process.env.GH_BRANCH || "main";
const TOKEN = process.env.GITHUB_TOKEN;

function cors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type,x-ticket,x-admin-secret,authorization",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "content-type": "application/json",
  };
}
function json(status, body) {
  return { statusCode: status, headers: cors(), body: JSON.stringify(body) };
}
function randomToken() {
  return require("crypto").randomBytes(24).toString("hex");
}
function daysToMs(d) { return Number(d) * 86400000; }
function nowIso() { return new Date().toISOString(); }

async function gh(path, method = "GET", body = null) {
  if (!TOKEN) throw new Error("GITHUB_TOKEN missing");
  const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "clawz-backend",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function getJSON(path, fallback = {}) {
  const { status, data } = await gh(path);
  if (status === 404) return { value: fallback, sha: null };
  if (status !== 200) throw new Error(`gh ${status}: ${JSON.stringify(data).slice(0, 200)}`);
  const decoded = Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8");
  try { return { value: JSON.parse(decoded), sha: data.sha }; }
  catch { return { value: fallback, sha: data.sha }; }
}

async function setJSON(path, value, sha) {
  const content = Buffer.from(JSON.stringify(value, null, 2)).toString("base64");
  const body = { message: `update ${path}`, content, branch: BRANCH };
  if (sha) body.sha = sha;
  const { status, data } = await gh(path, "PUT", body);
  if (status !== 200 && status !== 201) {
    // retry once on conflict
    if (status === 409) {
      const again = await getJSON(path, value);
      body.sha = again.sha;
      const r2 = await gh(path, "PUT", body);
      if (r2.status !== 200 && r2.status !== 201) throw new Error(`gh write ${r2.status}`);
      return;
    }
    throw new Error(`gh write ${status}: ${JSON.stringify(data).slice(0, 200)}`);
  }
}


const SALTA = "https://salta7.store";
const MAX_UPSTREAM = 2;
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  try {
    const ticket = event.headers["x-ticket"] || event.headers["X-Ticket"] || "";
    if (!ticket) return json(401, { error: "no ticket" });
    const tpack = await getJSON("data/tickets.json", {});
    const t = tpack.value[ticket];
    if (!t || t.used) return json(401, { error: "bad ticket" });
    t.used = true; tpack.value[ticket] = t;
    await setJSON("data/tickets.json", tpack.value, tpack.sha);
    const { value: sessions } = await getJSON("data/sessions.json", {});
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
      const bag = await getJSON(`data/excess/${t.token}.json`, { lines: [] });
      const val = bag.value || { lines: [] };
      val.lines = [...(val.lines||[]), ...excess];
      val.updated_at = nowIso();
      await setJSON(`data/excess/${t.token}.json`, val, bag.sha);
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
  } catch (e) {
    return json(500, { error: String(e.message || e) });
  }
};
