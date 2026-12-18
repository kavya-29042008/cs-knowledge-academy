/* CS Knowledge Academy – public feedback wall (Vercel serverless function).
   Stores comments in a free Upstash Redis database connected to the Vercel project.
   Visitors can read and post without a password; pin / delete need the admin password. */
const crypto = require("crypto");

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
/* sha256 of the admin password. Set FEEDBACK_ADMIN_HASH in Vercel if you change the admin password. */
const ADMIN_HASH = process.env.FEEDBACK_ADMIN_HASH || "a61d13501330ca40a67fd76f4e9ada6a93f557ee28015c28f16f945b9f611f0a";
const KEY = "csk_feedback";
const MAX_ITEMS = 500;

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
const load = async () => { try { return JSON.parse((await redis(["GET", KEY])) || "[]"); } catch (e) { return []; } };
const save = (list) => redis(["SET", KEY, JSON.stringify(list)]);
const clean = (s, n) => String(s || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n);
const isAdmin = (pw) => crypto.createHash("sha256").update(String(pw || "")).digest("hex") === ADMIN_HASH;
const order = (list) => list.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.ts - a.ts);

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!URL_ || !TOKEN) return res.status(503).json({ error: "Database not connected yet." });
  try {
    if (req.method === "GET") return res.status(200).json({ items: order(await load()) });
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    if (b.action === "pin" || b.action === "delete") {
      if (!isAdmin(b.pw)) return res.status(401).json({ error: "Wrong admin password." });
      let list = await load();
      if (b.action === "delete") list = list.filter((x) => x.id !== b.id);
      else list = list.map((x) => (x.id === b.id ? { ...x, pinned: !x.pinned } : x));
      await save(list);
      return res.status(200).json({ items: order(list) });
    }
    if (b.action === "check") return isAdmin(b.pw) ? res.status(200).json({ ok: true }) : res.status(401).json({ error: "Wrong admin password." });

    /* new comment from a visitor */
    if (b.website) return res.status(200).json({ ok: true }); /* hidden spam-trap field */
    const message = clean(b.message, 1000);
    if (message.length < 2) return res.status(400).json({ error: "Please write your feedback first." });
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
    const gate = await redis(["SET", "csk_fb_rl_" + crypto.createHash("sha1").update(ip).digest("hex").slice(0, 16), "1", "EX", "20", "NX"]);
    if (gate !== "OK") return res.status(429).json({ error: "Please wait a few seconds before posting again." });
    const list = await load();
    list.push({ id: crypto.randomBytes(6).toString("hex"), name: clean(b.name, 60), message, ts: Date.now(), pinned: false });
    await save(list.sort((a, b) => b.ts - a.ts).slice(0, MAX_ITEMS));
    return res.status(200).json({ items: order(await load()) });
  } catch (e) {
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};
