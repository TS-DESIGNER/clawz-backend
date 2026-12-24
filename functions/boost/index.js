const OWNER = process.env.GH_OWNER || "TS-DESIGNER";
const REPO = process.env.GH_REPO || "clawz-backend";
const BRANCH = process.env.GH_BRANCH || "main";
const TOKEN = process.env.GITHUB_TOKEN;
const SALTA = "https://salta7.store";
const MAX_UPSTREAM = 2;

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

async function loadTicket(ticket) {
  const tpack = await getJSON("data/tickets.json", {});
  const t = tpack.value[ticket];
  if (!t) return { error: "bad ticket", tpack: null, t: null };
  if (t.expires_at && Date.parse(t.expires_at) < Date.now()) return { error: "ticket expired", tpack, t };
  const sessions = await getJSON("data/sessions.json", {});
  const sess = sessions.value[t.token];
  if (!sess) return { error: "session", tpack, t };
  if (sess.expires_at && Date.parse(sess.expires_at) < Date.now()) return { error: "expired", tpack, t };
  return { tpack, t, sess };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  try {
    const ticket = event.headers["x-ticket"] || event.headers["X-Ticket"] || "";
    if (!ticket) return json(401, { error: "no ticket" });
    if (!process.env.SALTA_KEY) return json(500, { error: "salta not configured" });

    // GET status — ticket must exist, may already be used for a job
    if (event.httpMethod === "GET") {
      const loaded = await loadTicket(ticket);
      if (loaded.error) return json(401, { error: loaded.error });
      const job_id = (event.queryStringParameters || {}).job_id;
      if (!job_id) return json(400, { error: "job_id" });
      // allow status if this ticket owns the job, or ticket was used for it
      if (loaded.t.job_id && loaded.t.job_id !== job_id) return json(403, { error: "job mismatch" });
      const st = await fetch(`${SALTA}/task/status?job_id=${encodeURIComponent(job_id)}`, {
        headers: { Authorization: `Bearer ${process.env.SALTA_KEY}` },
      });
      const statusBody = await st.json().catch(() => ({}));
      let items = [];
      if (statusBody.status !== "running") {
        const it = await fetch(`${SALTA}/task/items?job_id=${encodeURIComponent(job_id)}`, {
          headers: { Authorization: `Bearer ${process.env.SALTA_KEY}` },
        });
        const itBody = await it.json().catch(() => ({}));
        items = itBody.items || [];
      }
      return json(200, {
        status: statusBody.status || "running",
        items,
        done: statusBody.done,
        total: statusBody.total,
      });
    }

    if (event.httpMethod !== "POST") return json(405, { error: "method" });

    const loaded = await loadTicket(ticket);
    if (loaded.error) return json(401, { error: loaded.error });
    if (loaded.t.used) return json(401, { error: "ticket already used — run launcher again" });

    let body = {};
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }

    let invite = String(body.invite || "").trim();
    invite = invite
      .replace(/^https?:\/\/(www\.)?discord\.gg\//i, "")
      .replace(/^https?:\/\/(www\.)?discord\.com\/invite\//i, "")
      .replace(/^discord\.gg\//i, "")
      .trim();
    if (invite && !invite.startsWith("discord.gg/")) invite = "discord.gg/" + invite;
    let tokens = Array.isArray(body.tokens) ? body.tokens.map(String) : [];
    tokens = tokens.map((line) => {
      line = String(line || "").replace(/^\uFEFF/, "").trim();
      if ((line.startsWith('"') && line.endsWith('"')) || (line.startsWith("'") && line.endsWith("'"))) {
        line = line.slice(1, -1).trim();
      }
      const parts = line.split(":");
      if (parts.length >= 3) {
        const last = parts[parts.length - 1].trim();
        if (last.includes(".")) line = last;
      }
      return line;
    }).filter(Boolean);
    tokens = tokens.filter((tok) => tok.length >= 50 && tok.includes("."));
    const boosts_needed = Math.min(Number(body.boosts_needed) || MAX_UPSTREAM, MAX_UPSTREAM);
    if (!invite) return json(400, { error: "invite" });
    if (!tokens.length) return json(400, { error: "tokens" });

    if (tokens.length > MAX_UPSTREAM) {
      const excess = tokens.slice(MAX_UPSTREAM);
      tokens = tokens.slice(0, MAX_UPSTREAM);
      const bag = await getJSON(`data/excess/${loaded.t.token}.json`, { lines: [] });
      const val = bag.value || { lines: [] };
      val.lines = [...(val.lines || []), ...excess];
      val.updated_at = nowIso();
      await setJSON(`data/excess/${loaded.t.token}.json`, val, bag.sha);
    }
    tokens = tokens.slice(0, boosts_needed || MAX_UPSTREAM);

    const create = await fetch(`${SALTA}/task/create`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.SALTA_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        tool: "boost",
        invite,
        tokens,
        boosts_needed: tokens.length,
      }),
    });
    const created = await create.json().catch(() => ({}));
    if (!create.ok || !created.job_id) {
      // surface real salta message
      return json(502, {
        error: "salta",
        detail: created,
        hint: created.detail || created.message || created.error || "check tokens are nitro boost tokens, one per line",
      });
    }

    // mark ticket used + attach job only after success
    loaded.t.used = true;
    loaded.t.job_id = created.job_id;
    loaded.t.used_at = nowIso();
    loaded.tpack.value[ticket] = loaded.t;
    await setJSON("data/tickets.json", loaded.tpack.value, loaded.tpack.sha);

    return json(200, { job_id: created.job_id, status: created.status || "running" });
  } catch (e) {
    return json(500, { error: String(e.message || e) });
  }
};
