const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");

const GA_API_SECRET = defineSecret("GA4_API_SECRET");
const EXTENSION_ID = defineString("TABMORROW_EXTENSION_ID");
const MEASUREMENT_ID = "G-WFKZ9YDF04";
const GA_ENDPOINT = "https://www.google-analytics.com/mp/collect";

const PAGES = {
  popup_home: ["Popup", "/popup"],
  popup_settings: ["Popup settings", "/popup/settings"],
  dashboard: ["Dashboard", "/dashboard"],
  workspace_detail: ["Workspace detail", "/workspace"],
  archived: ["Archived workspaces", "/archived"],
  reminders: ["Reminders", "/reminders"],
  settings: ["Settings", "/settings"],
  settings_general: ["General settings", "/settings/general"],
  settings_appearance: ["Appearance settings", "/settings/appearance"],
  settings_workspace: ["Workspace settings", "/settings/workspace"],
  settings_data: ["Data and backup settings", "/settings/data"],
  search_results: ["Search results", "/search"]
};

function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

exports.logAnalyticsEvent = onRequest({
  region: "us-central1",
  secrets: [GA_API_SECRET],
  maxInstances: 5
}, async (req, res) => {
  const expectedOrigin = `chrome-extension://${EXTENSION_ID.value()}`;
  if (req.get("origin") !== expectedOrigin) return res.status(403).end();
  res.set("Access-Control-Allow-Origin", expectedOrigin);
  res.set("Vary", "Origin");
  if (req.method === "OPTIONS") {
    res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");
    return res.status(204).end();
  }
  if (req.method !== "POST") return res.status(405).end();

  let payload = req.body || req.rawBody?.toString("utf8");
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch { return res.status(400).end(); }
  }
  const { clientId, sessionId, page } = payload || {};
  if (!isUuid(clientId) || !/^\d{10,16}$/.test(String(sessionId || "")) || !Object.hasOwn(PAGES, page)) {
    return res.status(400).end();
  }

  const [pageTitle, pagePath] = PAGES[page];
  try {
    const response = await fetch(`${GA_ENDPOINT}?measurement_id=${MEASUREMENT_ID}&api_secret=${encodeURIComponent(GA_API_SECRET.value())}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        // Forward the IP only for GA country inference; it is not sent as an event parameter.
        ip_override: req.ip,
        events: [{
          name: "page_view",
          params: {
            page_title: pageTitle,
            page_location: `chrome-extension://${EXTENSION_ID.value()}${pagePath}`,
            session_id: Number(sessionId),
            engagement_time_msec: 100
          }
        }]
      })
    });
    if (!response.ok) return res.status(502).end();
    return res.status(204).end();
  } catch {
    return res.status(502).end();
  }
});
