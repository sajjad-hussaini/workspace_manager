const CONSENT_KEY = "tabmorrowAnalyticsEnabled";
const CLIENT_ID_KEY = "tabmorrowAnalyticsClientId";
const SESSION_KEY = "tabmorrowAnalyticsSession";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

const endpoint = import.meta.env.VITE_ANALYTICS_ENDPOINT;

const ALLOWED_ACTIONS = new Set([
  "workspace_created", "workspace_updated", "workspace_deleted", "workspace_archived",
  "workspace_restored", "workspace_duplicated", "workspace_opened", "link_opened", "links_opened", "link_added",
  "link_updated", "link_deleted", "links_added_to_workspace", "reminder_created", "reminder_dismissed",
  "reminder_updated", "reminder_removed", "reminder_snoozed"
]);

export async function getAnalyticsConsent() {
  const stored = await chrome.storage.local.get(CONSENT_KEY);
  return stored[CONSENT_KEY] === true;
}

export async function setAnalyticsConsent(enabled) {
  await chrome.storage.local.set({ [CONSENT_KEY]: enabled === true });
}

async function getClientId() {
  const stored = await chrome.storage.local.get(CLIENT_ID_KEY);
  if (stored[CLIENT_ID_KEY]) return stored[CLIENT_ID_KEY];
  const clientId = crypto.randomUUID();
  await chrome.storage.local.set({ [CLIENT_ID_KEY]: clientId });
  return clientId;
}

async function getSessionId() {
  const now = Date.now();
  const stored = await chrome.storage.local.get(SESSION_KEY);
  const existing = stored[SESSION_KEY];
  if (existing?.id && now - existing.lastSeenAt < SESSION_TIMEOUT_MS) {
    await chrome.storage.local.set({ [SESSION_KEY]: { ...existing, lastSeenAt: now } });
    return existing.id;
  }
  const session = { id: String(now), lastSeenAt: now };
  await chrome.storage.local.set({ [SESSION_KEY]: session });
  return session.id;
}

async function sendAnalytics(data) {
  try {
    if (!endpoint || !(await getAnalyticsConsent())) return;
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({
        clientId: await getClientId(),
        sessionId: await getSessionId(),
        ...data
      }),
      keepalive: true
    });
  } catch {
    // Analytics failures must never interrupt the extension.
  }
}

export async function trackPageView(page) {
  const allowedPages = new Set([
    "popup_home", "popup_settings", "dashboard", "workspace_detail",
    "archived", "reminders", "settings", "settings_general",
    "settings_appearance", "settings_workspace", "settings_data", "search_results"
  ]);
  if (!allowedPages.has(page)) return;
  return sendAnalytics({ page });
}

export async function trackAction(action) {
  if (!ALLOWED_ACTIONS.has(action)) return;
  return sendAnalytics({ action });
}
