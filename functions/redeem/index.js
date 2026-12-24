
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


exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "method" });
  try {
    let body = {};
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }
    const key = String(body.key || "").trim().toUpperCase();
    const hwid = String(body.hwid || "").trim();
    if (!key || !hwid) return json(400, { error: "missing key or hwid" });
    const { value: keys, sha } = await getJSON("data/keys.json", {});
    const row = keys[key];
    if (!row) return json(404, { error: "invalid" });
    const now = Date.now();
    if (row.redeemed && row.hwid && row.hwid !== hwid) return json(409, { error: "bound" });
    if (row.expires_at && Date.parse(row.expires_at) < now) return json(403, { error: "expired" });
    if (!row.redeemed) {
      const days = Number(row.days) || 1;
      row.redeemed = true; row.hwid = hwid; row.redeemed_at = nowIso();
      row.expires_at = new Date(now + daysToMs(days)).toISOString();
      row.token = randomToken();
      keys[key] = row;
      await setJSON("data/keys.json", keys, sha);
    } else if (!row.token) {
      row.token = randomToken(); keys[key] = row;
      await setJSON("data/keys.json", keys, sha);
    }
    const sess = await getJSON("data/sessions.json", {});
    sess.value[row.token] = { key, hwid, expires_at: row.expires_at };
    await setJSON("data/sessions.json", sess.value, sess.sha);
    return json(200, { token: row.token, expires_at: row.expires_at });
  } catch (e) {
    return json(500, { error: String(e.message || e) });
  }
};
