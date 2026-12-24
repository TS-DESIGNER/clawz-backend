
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


exports.handler = async () => {
  const toolUrl = process.env.TOOL_URL || "https://clawz-db.netlify.app/tool.exe";
  return { statusCode: 302, headers: { Location: toolUrl, "access-control-allow-origin": "*" }, body: "" };
};
