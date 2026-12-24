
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
  try {
    const secret = event.headers["x-admin-secret"] || event.headers["X-Admin-Secret"];
    if (!secret || secret !== process.env.ADMIN_SECRET) return json(401, { error: "unauthorized" });
    let body = {};
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad json" }); }
    const lines = [];
    if (Array.isArray(body.keys)) lines.push(...body.keys);
    if (typeof body.text === "string") lines.push(...body.text.split(/\r?\n/));
    const { value: keys, sha } = await getJSON("data/keys.json", {});
    let added=0, skipped=0;
    for (const line of lines) {
      const p = parseLine(line);
      if (!p) continue;
      if (keys[p.key]) { if (!keys[p.key].redeemed) keys[p.key].days = p.days; skipped++; continue; }
      keys[p.key] = { days: p.days, redeemed: false, hwid: null, token: null, redeemed_at: null, expires_at: null };
      added++;
    }
    await setJSON("data/keys.json", keys, sha);
    return json(200, { ok: true, added, skipped, total: Object.keys(keys).length });
  } catch (e) {
    return json(500, { error: String(e.message || e) });
  }
};
