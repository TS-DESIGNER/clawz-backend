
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


exports.handler = async () => {
  const toolUrl = process.env.TOOL_URL || "https://raw.githubusercontent.com/TS-DESIGNER/clawz-tools/main/tool.exe";
  return { statusCode: 302, headers: { Location: toolUrl, "access-control-allow-origin": "*" }, body: "" };
};
