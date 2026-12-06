/* Shared helpers for the CS Knowledge Academy serverless functions. */
const crypto = require("crypto");

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
/* Fallback admin hash – only used until the first publish, after that the hash saved with the site content is used. */
const FALLBACK_HASH = process.env.FEEDBACK_ADMIN_HASH || "a61d13501330ca40a67fd76f4e9ada6a93f557ee28015c28f16f945b9f611f0a";
const CHUNK = 300000; /* characters per Redis value (free plan allows ~1 MB per request) */

const ready = () => !!(URL_ && TOKEN);
async function redis(cmd) {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const sha = (s) => crypto.createHash("sha256").update(String(s || "")).digest("hex");

/* ---- site content (the same object that used to live in data.js), stored in chunks ---- */
async function loadSite() {
  const meta = JSON.parse((await redis(["GET", "csk_site_meta"])) || "null");
  if (!meta || !meta.n) return null;
  const parts = await Promise.all(Array.from({ length: meta.n }, (_, i) => redis(["GET", "csk_site_" + meta.v + "_" + i])));
  if (parts.some((p) => p == null)) return null;
  return JSON.parse(parts.join(""));
}
async function saveSite(data) {
  const txt = JSON.stringify(data);
  const v = Date.now().toString(36);
  const n = Math.ceil(txt.length / CHUNK);
  for (let i = 0; i < n; i++) await redis(["SET", "csk_site_" + v + "_" + i, txt.slice(i * CHUNK, (i + 1) * CHUNK)]);
  const old = JSON.parse((await redis(["GET", "csk_site_meta"])) || "null");
  await redis(["SET", "csk_site_meta", JSON.stringify({ v, n, updated: data.updated || Date.now() })]);
  if (old && old.v) for (let i = 0; i < old.n; i++) await redis(["DEL", "csk_site_" + old.v + "_" + i]).catch(() => {});
}
async function adminHash() {
  try {
    const site = await loadSite();
    if (site && site.settings && site.settings.adminHash) return site.settings.adminHash;
  } catch (e) {}
  return FALLBACK_HASH;
}
const isAdmin = async (pw) => !!pw && sha(pw) === (await adminHash());

module.exports = { ready, redis, sha, loadSite, saveSite, isAdmin };
