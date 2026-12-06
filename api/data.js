/* Publishes and serves the website content, so the owner can manage everything from the Admin page
   without touching data.js, VS Code, GitHub or Vercel. */
const { ready, loadSite, saveSite, isAdmin } = require("./_lib");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!ready()) return res.status(503).json({ error: "Database not connected yet." });
  try {
    if (req.method === "GET") return res.status(200).json({ data: await loadSite() });
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    if (!(await isAdmin(b.pw))) return res.status(401).json({ error: "Wrong admin password." });
    const d = b.data;
    if (!d || typeof d !== "object" || !Array.isArray(d.sessions) || !d.settings) return res.status(400).json({ error: "Invalid site data." });
    await saveSite(d);
    return res.status(200).json({ ok: true, updated: d.updated || null });
  } catch (e) {
    return res.status(500).json({ error: "Could not save: " + String((e && e.message) || e).slice(0, 120) });
  }
};
