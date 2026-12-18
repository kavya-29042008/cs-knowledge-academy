/* Publishes and serves the website content, so the owner can manage everything from the Admin page
   without touching data.js, VS Code, GitHub or Vercel.
   Safety rules:
   1. A publish is accepted only from a page that has seen the latest published version ("base"), so an old tab,
      an old cached page or an old data.js can never silently overwrite newer content.
   2. Every publish keeps the previous version as a backup (see _lib.js), and the Admin page can restore any of them. */
const { ready, getMeta, readVersion, saveSite, isAdmin } = require("./_lib");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!ready()) return res.status(503).json({ error: "Database not connected yet." });
  try {
    if (req.method === "GET") {
      const meta = await getMeta();
      return res.status(200).json({ data: await readVersion(meta), updated: (meta && meta.updated) || 0 });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    if (!(await isAdmin(b.pw))) return res.status(401).json({ error: "Wrong admin password." });

    /* ---- backups: list / download one / restore one ---- */
    if (b.action === "history") {
      const m = await getMeta();
      const list = m && m.v
        ? [{ v: m.v, savedAt: m.savedAt || parseInt(m.v, 36), updated: m.updated || 0, current: true }].concat(
            (m.history || []).map((h) => ({ v: h.v, savedAt: h.savedAt, updated: h.updated || 0 })))
        : [];
      return res.status(200).json({ versions: list });
    }
    if (b.action === "version" || b.action === "restore") {
      const m = await getMeta();
      const all = m && m.v ? [{ v: m.v, n: m.n }].concat(m.history || []) : [];
      const t = all.find((x) => x.v === b.v);
      if (!t) return res.status(404).json({ error: "That backup no longer exists." });
      const d = await readVersion(t);
      if (!d) return res.status(410).json({ error: "That backup is incomplete." });
      if (b.action === "version") return res.status(200).json({ data: d });
      if (t.v === m.v) return res.status(200).json({ ok: true, updated: m.updated || 0 });
      d.updated = Date.now();
      await saveSite(d); /* the version that was live is kept in the backups, so a restore can be undone too */
      return res.status(200).json({ ok: true, updated: d.updated });
    }

    /* ---- publish ---- */
    const d = b.data;
    if (!d || typeof d !== "object" || !Array.isArray(d.sessions) || !d.settings) return res.status(400).json({ error: "Invalid site data." });
    const meta = await getMeta();
    const serverUpdated = (meta && meta.updated) || 0;
    if (typeof b.base !== "number" || (meta && b.base !== serverUpdated))
      return res.status(409).json({
        error: "Newer content is already published (from another tab, device or an old page). Nothing was overwritten. Reload this page to get the latest content, then repeat your change",
        serverUpdated,
      });
    await saveSite(d);
    return res.status(200).json({ ok: true, updated: d.updated || null });
  } catch (e) {
    return res.status(500).json({ error: "Could not save: " + String((e && e.message) || e).slice(0, 120) });
  }
};
