/* Shared helpers for the CS Knowledge Academy serverless functions. */
const crypto = require("crypto");

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
/* Fallback admin hash – only used until the first publish, after that the hash saved with the site content is used. */
const FALLBACK_HASH = process.env.FEEDBACK_ADMIN_HASH || "a61d13501330ca40a67fd76f4e9ada6a93f557ee28015c28f16f945b9f611f0a";
const CHUNK = 250000; /* characters per Redis value (free plan allows ~1 MB per request) */
const KEEP_RECENT = 15; /* the 15 newest previous versions are always kept */
const KEEP_DAYS = 60; /* ...plus the last version of every day for 60 days */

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
const getMeta = async () => JSON.parse((await redis(["GET", "csk_site_meta"])) || "null");
async function readVersion(m) {
  if (!m || !m.n) return null;
  const parts = await Promise.all(Array.from({ length: m.n }, (_, i) => redis(["GET", "csk_site_" + m.v + "_" + i])));
  if (parts.some((p) => p == null)) return null;
  return JSON.parse(parts.join(""));
}
const loadSite = async () => readVersion(await getMeta());

/* Decide which older versions stay: the newest KEEP_RECENT, plus the newest one of each earlier day (up to KEEP_DAYS). */
function prune(list, now) {
  const keep = [], drop = [], days = new Set();
  list.forEach((h, i) => {
    const day = new Date(h.savedAt || 0).toISOString().slice(0, 10);
    if (i < KEEP_RECENT || (!days.has(day) && now - (h.savedAt || 0) < KEEP_DAYS * 864e5)) { keep.push(h); days.add(day); }
    else drop.push(h);
  });
  return { keep, drop };
}

/* Saving NEVER deletes the version that was live: it moves into the backup history first. */
async function saveSite(data) {
  const txt = JSON.stringify(data);
  const now = Date.now();
  const v = now.toString(36);
  const n = Math.ceil(txt.length / CHUNK);
  for (let i = 0; i < n; i++) await redis(["SET", "csk_site_" + v + "_" + i, txt.slice(i * CHUNK, (i + 1) * CHUNK)]);
  const old = await getMeta();
  let history = (old && old.history) || [];
  if (old && old.v) history = [{ v: old.v, n: old.n, updated: old.updated || 0, savedAt: old.savedAt || parseInt(old.v, 36) }].concat(history);
  const { keep, drop } = prune(history, now);
  await redis(["SET", "csk_site_meta", JSON.stringify({ v, n, updated: data.updated || now, savedAt: now, history: keep })]);
  for (const h of drop) for (let i = 0; i < h.n; i++) await redis(["DEL", "csk_site_" + h.v + "_" + i]).catch(() => {});
}
async function adminHash() {
  try {
    const site = await loadSite();
    if (site && site.settings && site.settings.adminHash) return site.settings.adminHash;
  } catch (e) {}
  return FALLBACK_HASH;
}
const isAdmin = async (pw) => !!pw && sha(pw) === (await adminHash());

module.exports = { ready, redis, sha, getMeta, readVersion, loadSite, saveSite, isAdmin };
