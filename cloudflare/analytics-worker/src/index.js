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
  search_results: ["Search results", "/search"],
  debug_mode: true,
};

const ACTIONS = {
  workspace_created: "Workspace created",
  workspace_updated: "Workspace updated",
  workspace_deleted: "Workspace deleted",
  workspace_archived: "Workspace archived",
  workspace_restored: "Workspace restored",
  workspace_duplicated: "Workspace duplicated",
  workspace_opened: "Workspace opened",
  link_opened: "Link opened",
  links_opened: "Links opened",
  link_added: "Link added",
  link_updated: "Link updated",
  link_deleted: "Link deleted",
  links_added_to_workspace: "Links added to workspace",
  reminder_created: "Reminder created",
  reminder_dismissed: "Reminder dismissed",
  reminder_updated: "Reminder updated",
  reminder_removed: "Reminder removed",
  reminder_snoozed: "Reminder snoozed",
};

function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function respond(status, body = null, origin = "") {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Vary", "Origin");
  }
  return new Response(body, { status, headers });
}

export default {
  async fetch(request, env) {
    if (!env.TABMORROW_EXTENSION_ID || !env.GA4_API_SECRET || !env.MEASUREMENT_ID) {
      return respond(503);
    }

    const origin = request.headers.get("Origin") || "";
    const expectedOrigin = `chrome-extension://${env.TABMORROW_EXTENSION_ID}`;
    const isChromeOrigin = origin === expectedOrigin;
    let isFirefoxOrigin = false;
    try {
      const parsedOrigin = new URL(origin);
      const serializedFirefoxOrigin = parsedOrigin.protocol + "//" + parsedOrigin.host;
      isFirefoxOrigin =
        parsedOrigin.protocol === "moz-extension:" &&
        parsedOrigin.host !== "" &&
        serializedFirefoxOrigin === origin;
    } catch {
      // Reject malformed origins.
    }
    if (!isChromeOrigin && !isFirefoxOrigin) return respond(403);
    if (request.method === "OPTIONS") return respond(204, null, origin);
    if (request.method !== "POST") return respond(405, null, origin);
    if (Number(request.headers.get("Content-Length") || 0) > 2048) return respond(413, null, origin);

    let payload;
    try {
      const body = await request.text();
      if (body.length > 2048) return respond(413, null, origin);
      payload = JSON.parse(body);
    } catch {
      return respond(400, null, origin);
    }

    const { clientId, sessionId, page, action } = payload || {};
    const validPage = typeof page === "string" && Object.hasOwn(PAGES, page);
    const validAction = typeof action === "string" && Object.hasOwn(ACTIONS, action);
    if (!isUuid(clientId) || !/^\d{10,16}$/.test(String(sessionId || "")) || validPage === validAction) {
      return respond(400, null, origin);
    }

    const event = validPage
      ? { name: "page_view", params: { page_title: PAGES[page][0], page_location: origin + PAGES[page][1] } }
      : { name: action, params: { event_label: ACTIONS[action] } };
    const analyticsUrl = new URL(GA_ENDPOINT);
    analyticsUrl.searchParams.set("measurement_id", env.MEASUREMENT_ID);
    analyticsUrl.searchParams.set("api_secret", env.GA4_API_SECRET);

    try {
      const analyticsResponse = await fetch(analyticsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          // Used by GA only for country estimation, not sent as an event parameter.
          ip_override: request.headers.get("CF-Connecting-IP") || undefined,
          events: [{
            ...event,
            params: { ...event.params, session_id: Number(sessionId), engagement_time_msec: 100, debug_mode: true }
          }]
        })
      });
      if (!analyticsResponse.ok) return respond(502, null, origin);
      return respond(204, null, origin);
    } catch {
      return respond(502, null, origin);
    }
  }
};

