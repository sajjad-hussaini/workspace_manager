import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { moveWorkspace, moveLink } from "../../lib/dragDrop";
import { beginPointerDrag } from "../../lib/pointerDrag";
import { getSessions, persistSession, deleteSessionStorage, onSessionsChanged,
  getTheme, persistTheme, getSortPreference, persistSortPreference, getOpenBehaviorPreference, 
  persistOpenBehaviorPreference, getTabWarningPreference, persistTabWarningPreference, 
  getAutoNameQuickSavePreference, persistAutoNameQuickSavePreference,
  getShowSavedTabCountPreference, persistShowSavedTabCountPreference } from "../../lib/storage";
import {
  getCurrentTabs,
  getUniqueTabs,
  getLinkKey,
  normalizeLinkUrl,
  sortSessions,
  getFaviconUrl,
  exportWorkspacesToCsv,
  workspaceMatchesSearch
} from "../../lib/utils";
import WorkspaceCard from "./components/WorkspaceCard";
import BrowserWindowsCard from "./components/BrowserWindowsCard";
import { getSelectedWindowTabs } from "../../lib/browserWindows";
import { DRIVE_SETTING_KEYS, connectGoogleDrive, disconnectGoogleDrive, getDriveStatus, onDriveStatusChanged, syncDriveIfConnected } from "../../lib/driveSync";
import WorkspaceDetail from "./components/WorkspaceDetail";
import TagInput from "./components/TagInput";
import { normalizeTag, parseTags } from "../../lib/tags";
import { parseWorkspaceBackup } from "../../lib/backup";
import SearchResults from "./components/SearchResults";
import ConfirmDialog from "./components/ConfirmDialog";
import Toast from "./components/Toast";
import ReminderStack from "./components/ReminderStack";
import ReminderSummary from "./components/ReminderSummary";
import RemindersPage from "./components/RemindersPage";
import ArchivedPage from "./components/ArchivedPage";
import SettingsPage from "./components/SettingsPage";
import DriveSyncCard from "./components/DriveSyncCard";
import PopupSettings from "../popup/PopupSettings";
// import RecentsHistoryPage from "./components/RecentsHistoryPage";
import { collectReminders, toLocalDateTime, getReminderMinDate, isValidReminderDate } from "../../lib/reminders";
import { Icon } from "./components/Icons";
import { getAnalyticsConsent, setAnalyticsConsent, trackAction, trackPageView } from "../../lib/analytics";

export default function App({ popup = false }) {
  const [sessions, setSessions] = useState([]);
  const activeSessions = useMemo(() => sessions.filter((session) => !session.archivedAt), [sessions]);
  const archivedSessions = useMemo(() => sessions.filter((session) => session.archivedAt), [sessions]);
  const [loading, setLoading] = useState(true);
  const [driveStatus, setDriveStatus] = useState({ configured: false, connected: false, lastSyncedAt: "", error: "" });
  const [driveBusy, setDriveBusy] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getAnalyticsConsent().then((enabled) => { if (!cancelled) setAnalyticsEnabled(enabled); });
    return () => { cancelled = true; };
  }, []);

  // Save form
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  const [reminderAt, setReminderAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveSource, setSaveSource] = useState(null);

  // Search & sort
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [sortKey, setSortKey] = useState("manual");

  // UI state
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [selectedByWorkspace, setSelectedByWorkspace] = useState(() => new Map());
  const [openMenuId, setOpenMenuId] = useState(null);
  const [theme, setTheme] = useState("light");
  const [openBehavior, setOpenBehavior] = useState("current");
  const [tabWarning, setTabWarning] = useState({ enabled: false, limit: 20 });
  const [autoNameQuickSave, setAutoNameQuickSave] = useState(true);
  const [showSavedTabCount, setShowSavedTabCount] = useState(true);
  const [now, setNow] = useState(Date.now);
  const reminderMinDate = getReminderMinDate(now);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 15000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(timer); window.removeEventListener("focus", tick); };
  }, []);

  // Drag & drop
  const [dragItem, setDragItem] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const dragRef = useRef(null);
  const dropRef = useRef(null);
  const movingRef = useRef(false);
  const pointerCleanup = useRef(null);

  useEffect(() => () => pointerCleanup.current?.(), []);

  // New / Edit workspace modal
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [editingSession, setEditingSession] = useState(null);

  // Edit link modal
  const [editingLink, setEditingLink] = useState(null);
  const isAddingLink = editingLink?.tabIndex === -1;
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkNote, setLinkNote] = useState("");
  const [linkTags, setLinkTags] = useState("");
  const [linkReminderAt, setLinkReminderAt] = useState("");

  // Confirm dialog & toast
  const [confirmState, setConfirmState] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, type = "info") => setToast({ id: Date.now(), message, type }), []);

  const refresh = useCallback(async () => {
    if (movingRef.current) return;
    const data = await getSessions();
    if (movingRef.current) return;
    setSessions(data);
    setLoading(false);
  }, []);

  const refreshPreferences = useCallback(async () => {
    const [nextTheme, nextSort, nextOpenBehavior, nextTabWarning, nextAutoName, nextShowCount] = await Promise.all([
      getTheme(), getSortPreference(), getOpenBehaviorPreference(), getTabWarningPreference(),
      getAutoNameQuickSavePreference(), getShowSavedTabCountPreference()
    ]);
    setTheme(nextTheme);
    setSortKey(nextSort);
    setOpenBehavior(nextOpenBehavior);
    setTabWarning(nextTabWarning);
    setAutoNameQuickSave(nextAutoName);
    setShowSavedTabCount(nextShowCount);
  }, []);

  useEffect(() => {
    refresh();
    refreshPreferences();
    const unsubscribe = onSessionsChanged(refresh);
    return unsubscribe;
  }, [refresh, refreshPreferences]);

  useEffect(() => {
    let cancelled = false;
    const update = async () => {
      const status = await getDriveStatus();
      if (!cancelled) setDriveStatus(status);
    };
    const pull = async () => {
      const status = await getDriveStatus();
      if (!status.connected) return;
      await syncDriveIfConnected();
      if (!cancelled) { await Promise.all([refresh(), refreshPreferences(), update()]); }
    };
    update();
    pull();
    const unsubscribe = onDriveStatusChanged(update);
    const onPreferencesChanged = (changes, area) => {
      if (area === "local" && DRIVE_SETTING_KEYS.some((key) => changes[key])) void refreshPreferences();
    };
    chrome.storage.onChanged.addListener(onPreferencesChanged);
    const timer = setInterval(pull, 5 * 60 * 1000);
    window.addEventListener("focus", pull);
    return () => { cancelled = true; unsubscribe(); chrome.storage.onChanged.removeListener(onPreferencesChanged); clearInterval(timer); window.removeEventListener("focus", pull); };
  }, [refresh, refreshPreferences]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Search debounce — 3-char minimum
  useEffect(() => {
    const trimmed = searchInput.trim();
    const isTagSearch = trimmed.startsWith("#") && normalizeTag(trimmed).length > 0;
    if (trimmed.length < 3 && !isTagSearch) {
      const t = setTimeout(() => setActiveSearch(""), 0);
      return () => clearTimeout(t);
    }
    if (trimmed.length >= 3 || isTagSearch) {
      const t = setTimeout(() => setActiveSearch(trimmed.toLowerCase()), 220);
      return () => clearTimeout(t);
    }
  }, [searchInput]);

  // Close 3-dot menu on outside click
  useEffect(() => {
    if (!openMenuId) return undefined;
    function close(event) {
      if (!event.target.closest(".modern-more-menu-container")) {
        setOpenMenuId(null);
      }
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [openMenuId]);

  const dueReminders = useMemo(() => {
    return activeSessions
      .filter((s) => s.reminderAt && Date.parse(s.reminderAt) <= now && s.popupReminderDismissedAt !== s.reminderAt)
      .sort((a, b) => Date.parse(b.reminderAt) - Date.parse(a.reminderAt));
  }, [activeSessions, now]);

  const reminders = useMemo(() => collectReminders(activeSessions), [activeSessions]);

  async function updateReminder(reminder, nextTime) {
    try {
      const session = sessions.find((item) => item.id === reminder.session.id);
      if (!session) return;
      const updated = reminder.tabIndex === null
        ? { ...session, reminderAt: nextTime }
        : { ...session, tabs: session.tabs.map((tab, index) => index === reminder.tabIndex ? { ...tab, reminderAt: nextTime } : tab) };
      await persistSession(updated);
      void trackAction(nextTime ? "reminder_snoozed" : "reminder_removed");
      await refresh();
      setNow(Date.now());
      showToast(nextTime ? "Reminder snoozed for 1 hour." : "Reminder removed.");
    } catch (error) {
      console.error("Could not update reminder:", error);
      showToast("Could not update reminder. Please try again.");
    }
  }

  async function openReminder(reminder) {
    try {
      if (reminder.tabIndex === null) await handleOpenAll(reminder.session);
      else await handleOpenTab(reminder.session, reminder.tabIndex);
    } catch (error) {
      console.error("Could not open reminder:", error);
      showToast("Could not open saved links. Please try again.");
    }
  }

  async function dismissReminder(session) {
    try {
      await persistSession({ ...session, popupReminderDismissedAt: session.reminderAt });
      void trackAction("reminder_dismissed");
      await refresh();
    } catch (error) {
      console.error("Failed to dismiss reminder:", error);
      showToast("Could not dismiss reminder. Please try again.");
    }
  }

  const visibleSessions = useMemo(() => {
    const filtered = activeSearch
      ? activeSessions.filter((s) => workspaceMatchesSearch(s, activeSearch))
      : activeSessions;
    return sortSessions(filtered, sortKey);
  }, [activeSessions, activeSearch, sortKey]);

  const [activeNav, setActiveNav] = useState(() => !popup && new URLSearchParams(window.location.search).get("view") === "settings" ? "settings" : "all");
  const [detailWorkspaceId, setDetailWorkspaceId] = useState(null);
  const detailWorkspace = activeSessions.find((session) => session.id === detailWorkspaceId);
  const [isEmptyWorkspace, setIsEmptyWorkspace] = useState(false);

  useEffect(() => {
    const page = popup
      ? activeNav === "settings" ? "popup_settings" : "popup_home"
      : detailWorkspace ? "workspace_detail"
        : activeSearch ? "search_results"
          : ({ all: "dashboard", archived: "archived", reminders: "reminders", settings: "settings" }[activeNav] || "dashboard");
    void trackPageView(page);
  }, [popup, activeNav, detailWorkspaceId, Boolean(activeSearch), analyticsEnabled]);

  async function changeAnalyticsConsent(enabled) {
    await setAnalyticsConsent(enabled);
    setAnalyticsEnabled(enabled);
  }

  // ── Metrics ───────────────────────────────────────────────────────────────
  const totalSavedTabs = useMemo(() => {
    return activeSessions.reduce((total, s) => total + (s.tabs?.length || 0), 0);
  }, [activeSessions]);

  const updatedThisWeekCount = useMemo(() => {
    const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return activeSessions.filter((s) => {
      const t = Date.parse(s.lastOpenedAt || s.createdAt);
      return !isNaN(t) && t >= oneWeekAgo;
    }).length;
  }, [activeSessions]);

  const displayedSessions = useMemo(() => {
    let list = visibleSessions;
    if (activeNav === "recent") {
      list = [...visibleSessions].sort((a, b) => {
        const timeA = Date.parse(a.lastOpenedAt || a.createdAt || 0);
        const timeB = Date.parse(b.lastOpenedAt || b.createdAt || 0);
        return timeB - timeA;
      });
    }
    return list;
  }, [visibleSessions, activeNav]);

  // ── Save ──────────────────────────────────────────────────────────────────

  function validateReminder(value) {
    if (isValidReminderDate(value)) return true;
    showToast("Choose a reminder date of today or later.", "error");
    return false;
  }

  async function handleSave() {
    if (!validateReminder(reminderAt)) return false;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      showToast("Enter a workspace name first.", "error");
      return false;
    }
    setSaving(true);
    try {
      const tabs = saveSource ? await getSelectedWindowTabs(saveSource) : await getCurrentTabs();
      if (!tabs.length) {
        showToast(saveSource ? "The selected tabs are no longer available. Choose tabs again." : "No valid tabs were found in this window.");
        return false;
      }
      const reminderIso = reminderAt ? new Date(reminderAt).toISOString() : "";
      const parsedTags = parseTags(tags);
      const uniqueTabs = getUniqueTabs(tabs);
      const existing = activeSessions.find((s) => s.title?.trim().toLowerCase() === trimmedTitle.toLowerCase());

      if (existing) {
        const existingKeys = new Set((existing.tabs || []).map((t) => getLinkKey(t.url)));
        const newTabs = uniqueTabs.filter((t) => !existingKeys.has(getLinkKey(t.url)));
        const mergedTags = parsedTags.length > 0
          ? Array.from(new Set([...(existing.tags || []), ...parsedTags]))
          : (existing.tags || []);
        await persistSession({
          ...existing,
          note: note.trim() || existing.note,
          tags: mergedTags,
          reminderAt: reminderIso || existing.reminderAt,
          tabs: [...(existing.tabs || []), ...newTabs]
        });
        if (newTabs.length) void trackAction("links_added_to_workspace");
        if (!existing.reminderAt && reminderIso) void trackAction("reminder_created");
        const ignored = tabs.length - newTabs.length;
        showToast(
          newTabs.length
            ? `${newTabs.length} new link${newTabs.length === 1 ? "" : "s"} added to "${existing.title}".${ignored ? ` ${ignored} duplicate${ignored === 1 ? "" : "s"} skipped.` : ""}`
            : `All current links are already saved in "${existing.title}".`
        );
      } else {
        const newSession = {
          id: `sess_${crypto.randomUUID()}`,
          title: trimmedTitle,
          note: note.trim(),
          tags: parsedTags,
          reminderAt: reminderIso,
          tabs: uniqueTabs,
          createdAt: new Date().toISOString(),
          order: sessions.length ? Math.max(...sessions.map((s) => s.order ?? 0)) + 1 : 0
        };
        await persistSession(newSession);
        void trackAction("workspace_created");
        if (reminderIso) void trackAction("reminder_created");
        const ignored = tabs.length - uniqueTabs.length;
        showToast(`${uniqueTabs.length} link${uniqueTabs.length === 1 ? "" : "s"} saved.${ignored ? ` ${ignored} duplicate${ignored === 1 ? "" : "s"} skipped.` : ""}`);
      }
      setTitle("");
      setNote("");
      setTags("");
      setReminderAt("");
      await refresh();
      return true;
    } catch (error) {
      console.error(error);
      showToast(error.message || "The workspace could not be saved.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickSave() {
    setSaving(true);
    try {
      const tabs = getUniqueTabs(await getCurrentTabs());
      if (!tabs.length) {
        showToast("No valid tabs are open in this window.");
        return;
      }
      const uniqueTitle = getUniqueWorkspaceName("Current Browser", sessions);
      await persistSession({
        id: `sess_${crypto.randomUUID()}`,
        title: uniqueTitle,
        note: "",
        tags: [],
        tabs,
        createdAt: new Date().toISOString(),
        order: sessions.length ? Math.max(...sessions.map((s) => s.order ?? 0)) + 1 : 0
      });
      void trackAction("workspace_created");
      showToast(`${tabs.length} tabs saved as "${uniqueTitle}".`);
      await refresh();
    } catch (error) {
      console.error("Could not save current window:", error);
      showToast("Could not save this window. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function getUniqueWorkspaceName(baseName, list) {
    const existing = new Set(list.map((s) => s.title));
    if (!existing.has(baseName)) return baseName;
    let counter = 1;
    let name = `${baseName} ${counter}`;
    while (existing.has(name)) {
      counter += 1;
      name = `${baseName} ${counter}`;
    }
    return name;
  }

  // ── Open actions ──────────────────────────────────────────────────────────

  function confirmOpeningTabs(count) {
    if (!tabWarning.enabled || count <= tabWarning.limit) return Promise.resolve(true);
    return new Promise((resolve) => {
      setConfirmState({
        title: "Open many tabs?",
        message: `This will open ${count} tabs, above your warning limit of ${tabWarning.limit}. Continue?`,
        confirmLabel: "Open tabs",
        onCancel: () => { setConfirmState(null); resolve(false); },
        onConfirm: () => { setConfirmState(null); resolve(true); }
      });
    });
  }

  function saveCurrentTabs() {
    if (autoNameQuickSave) handleQuickSave();
    else openNewWorkspaceModal();
  }

  async function saveBrowserWindow(source, targetId) {
    if (!targetId) {
      openNewWorkspaceModal();
      setSaveSource(source);
      setTitle(getUniqueWorkspaceName(source.label, sessions));
      return true;
    }
    setSaving(true);
    try {
      // Read the latest workspace to preserve links added by another open view.
      const [tabs, latestSessions] = await Promise.all([getSelectedWindowTabs(source), getSessions()]);
      const target = latestSessions.find((session) => session.id === targetId && !session.archivedAt);
      if (!target) { showToast("This workspace is no longer available. Choose another workspace."); return false; }
      if (!tabs.length) { showToast("The selected tabs are no longer available. Choose tabs again."); return false; }
      const mergedTabs = getUniqueTabs([...(target.tabs || []), ...tabs]);
      const added = mergedTabs.length - (target.tabs || []).length;
      if (added) {
        await persistSession({ ...target, tabs: mergedTabs });
        void trackAction("links_added_to_workspace");
      }
      showToast(added ? `${added} link${added === 1 ? "" : "s"} added to "${target.title}".` : `All selected links are already saved in "${target.title}".`);
      await refresh();
      return true;
    } catch (error) {
      console.error("Could not save selected window:", error);
      showToast("Could not save the selected window. It may have closed. Please try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function markOpened(sessionId, tabIndexes) {
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const openedAt = new Date().toISOString();
    const updatedTabs = [...session.tabs];
    tabIndexes.forEach((i) => {
      if (updatedTabs[i]) updatedTabs[i] = { ...updatedTabs[i], lastVisitedAt: openedAt };
    });
    await persistSession({ ...session, tabs: updatedTabs, lastOpenedAt: openedAt });
  }

  async function handleOpenAll(session, newWindow = openBehavior === "new-window") {
    return openSession(session, newWindow);
  }

  async function openSession(session, newWindow = openBehavior === "new-window") {
    if (!session.tabs?.length) return showToast("This workspace has no links.");
    const urls = session.tabs.map((tab) => tab.url).filter(Boolean);
    if (!urls.length) return showToast("This workspace has no links.");
    if (!await confirmOpeningTabs(urls.length)) return;
    await markOpened(session.id, session.tabs.map((_, i) => i));
    if (newWindow) {
      if (urls.length) await chrome.windows.create({ url: urls, focused: true });
    } else {
      for (const url of urls) await chrome.tabs.create({ url, active: false });
    }
    await refresh();
    void trackAction("workspace_opened");
  }

  async function handleOpenNewWindow(session) {
    return openSession(session, true);
  }

  async function handleOpenTab(session, tabIndex, newWindow = openBehavior === "new-window") {
    const tab = session.tabs?.[tabIndex];
    if (!tab?.url) return;
    if (!await confirmOpeningTabs(1)) return;
    await markOpened(session.id, [tabIndex]);
    if (newWindow) await chrome.windows.create({ url: tab.url, focused: true });
    else await chrome.tabs.create({ url: tab.url, active: false });
    await refresh();
    void trackAction("link_opened");
  }

  async function handleAddCurrentLinks(session) {
    try {
      const current = await getCurrentTabs();
      const existingKeys = new Set((session.tabs || []).map((tab) => getLinkKey(tab.url)));
      const added = getUniqueTabs(current).filter((tab) => !existingKeys.has(getLinkKey(tab.url)));
      if (!added.length) {
        showToast(current.length ? "All open links are already in this workspace." : "No valid links are open in this window.");
        return;
      }
      await persistSession({ ...session, tabs: [...(session.tabs || []), ...added] });
      void trackAction("links_added_to_workspace");
      await refresh();
      showToast(`${added.length} link${added.length === 1 ? "" : "s"} added to "${session.title}".`);
    } catch (error) {
      console.error("Could not add current links:", error);
      showToast("Could not add current links. Please try again.");
    }
  }
 function getSelected(session) {
    const selected = selectedByWorkspace.get(session.id) || new Set();
    return (session.tabs || []).map((tab, index) => ({ tab, index })).filter(({ tab, index }) => selected.has(index) && tab.url);
  }

  async function handleOpenSelected(session, newWindow = openBehavior === "new-window") {
    const selected = getSelected(session);
    if (!selected.length) return showToast("Select at least one link first.");
    if (!await confirmOpeningTabs(selected.length)) return;
    await markOpened(session.id, selected.map(({ index }) => index));
    if (newWindow) await chrome.windows.create({ url: selected.map(({ tab }) => tab.url), focused: true });
    else for (const { tab } of selected) await chrome.tabs.create({ url: tab.url, active: false });
    await refresh();
    void trackAction("links_opened");
  }

  async function handleOpenSelectedNewWindow(session) {
    return handleOpenSelected(session, true);
  }
  
  // ── Delete ────────────────────────────────────────────────────────────────

  function requestDeleteSession(session) {
    setConfirmState({
      title: "Delete workspace?",
      message: `"${session.title}" and all of its saved links will be permanently deleted.`,
      onConfirm: async () => {
        await deleteSessionStorage(session.id);
        void trackAction("workspace_deleted");
        setSelectedByWorkspace((prev) => { const next = new Map(prev); next.delete(session.id); return next; });
        setExpandedIds((prev) => { const next = new Set(prev); next.delete(session.id); return next; });
        await refresh();
        setConfirmState(null);
        showToast(`"${session.title}" deleted.`);
      }
    });
  }

  async function archiveSession(session) {
    try {
      await persistSession({ ...session, archivedAt: new Date().toISOString() });
      void trackAction("workspace_archived");
      setOpenMenuId(null);
      setSelectedByWorkspace((previous) => { const next = new Map(previous); next.delete(session.id); return next; });
      await refresh();
      showToast(`"${session.title}" archived.`);
    } catch (error) {
      console.error("Could not archive workspace:", error);
      showToast("Could not archive workspace. Please try again.");
    }
  }

  async function restoreSession(session) {
    try {
      const { archivedAt, ...restored } = session;
      await persistSession(restored);
      void trackAction("workspace_restored");
      await refresh();
      showToast(`"${session.title}" restored.`);
    } catch (error) {
      console.error("Could not restore workspace:", error);
      showToast("Could not restore workspace. Please try again.");
    }
  }

  function requestDeleteTab(session, tabIndex) {
    setConfirmState({
      title: "Delete saved link?",
      message: "This link will be permanently removed from the workspace.",
      onConfirm: async () => {
        const updatedTabs = (session.tabs || []).filter((_, i) => i !== tabIndex);
        await persistSession({ ...session, tabs: updatedTabs });
        void trackAction("link_deleted");
        setSelectedByWorkspace((prev) => {
          const next = new Map(prev);
          const selected = new Set(
            [...(next.get(session.id) || [])]
              .filter((index) => index !== tabIndex)
              .map((index) => index > tabIndex ? index - 1 : index)
          );
          if (selected.size) next.set(session.id, selected);
          else next.delete(session.id);
          return next;
        });
        await refresh();
        setConfirmState(null);
        showToast("Link deleted.");
      }
    });
  }

  function requestDeleteSelected(session) {
    const selected = new Set(selectedByWorkspace.get(session.id) || []);
    const tabs = session.tabs || [];
    const count = tabs.filter((_, index) => selected.has(index)).length;
    if (!count) return showToast("Select at least one link first.");

    let deleting = false;
    setConfirmState({
      title: `Delete ${count} selected link${count === 1 ? "" : "s"}?`,
      message: `The selected links will be permanently removed from "${session.title}".`,
      onConfirm: async () => {
        if (deleting) return;
        deleting = true;
        try {
          await persistSession({ ...session, tabs: tabs.filter((_, index) => !selected.has(index)) });
          void trackAction("link_deleted");
          setSelectedByWorkspace((prev) => {
            const next = new Map(prev);
            next.delete(session.id);
            return next;
          });
          setOpenMenuId(null);
          setConfirmState(null);
          await refresh();
          showToast(`${count} link${count === 1 ? "" : "s"} deleted.`);
        } catch (error) {
          console.error("Failed to delete selected links:", error);
          showToast("Could not delete selected links. Please try again.");
        } finally {
          deleting = false;
        }
      }
    });
  }

  // ── Expand ────────────────────────────────────────────────────────────────

  function toggleExpanded(sessionId) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  }
    function toggleTabSelection(sessionId, tabIndex, checked) {
    setSelectedByWorkspace((prev) => {
      const next = new Map(prev);
      const selected = new Set(next.get(sessionId) || []);
      if (checked) selected.add(tabIndex);
      else selected.delete(tabIndex);
      if (selected.size) next.set(sessionId, selected);
      else next.delete(sessionId);
      return next;
    });
  }

  // ── Workspace modal ────────────────────────────────────────────────────────

  function openNewWorkspaceModal() {
    setSaveSource(null);
    setEditingSession(null);
    setIsEmptyWorkspace(false);
    setTitle("");
    setNote("");
    setTags("");
    setReminderAt("");
    setNewWorkspaceOpen(true);
  }

  function openEmptyWorkspaceModal() {
    setSaveSource(null);
    setEditingSession(null);
    setIsEmptyWorkspace(true);
    setTitle("");
    setNote("");
    setTags("");
    setReminderAt("");
    setNewWorkspaceOpen(true);
  }

  function closeWorkspaceModal() {
    setSaveSource(null);
    setNewWorkspaceOpen(false);
    setEditingSession(null);
    setIsEmptyWorkspace(false);
    setTitle("");
    setNote("");
    setTags("");
    setReminderAt("");
  }

  async function saveWorkspaceModal() {
    if (!validateReminder(reminderAt)) return;
    const nextTitle = title.trim();
    if (!nextTitle) {
      showToast("Enter a workspace name first.", "error");
      return;
    }
    const reminderIso = reminderAt ? new Date(reminderAt).toISOString() : "";
    const parsedTags = parseTags(tags);

    if (editingSession) {
      await persistSession({
        ...editingSession,
        title: nextTitle,
        note: note.trim(),
        tags: parsedTags,
        reminderAt: reminderIso
      });
      void trackAction("workspace_updated");
      if (!editingSession.reminderAt && reminderIso) void trackAction("reminder_created");
      else if (editingSession.reminderAt && !reminderIso) void trackAction("reminder_removed");
      else if (editingSession.reminderAt !== reminderIso) void trackAction("reminder_updated");
      await refresh();
      showToast("Workspace updated.");
      closeWorkspaceModal();
      return;
    }

    if (isEmptyWorkspace) {
      const newSession = {
        id: `sess_${crypto.randomUUID()}`,
        title: nextTitle,
        note: note.trim(),
        tags: parsedTags,
        reminderAt: reminderIso,
        tabs: [],
        createdAt: new Date().toISOString(),
        order: sessions.length ? Math.max(...sessions.map((s) => s.order ?? 0)) + 1 : 0
      };
      await persistSession(newSession);
      void trackAction("workspace_created");
      if (reminderIso) void trackAction("reminder_created");
      await refresh();
      showToast(`Workspace "${nextTitle}" created.`);
      closeWorkspaceModal();
      return;
    }

    if (await handleSave()) closeWorkspaceModal();
  }

  function renameWorkspace(session) {
    setSaveSource(null);
    setEditingSession(session);
    setIsEmptyWorkspace(false);
    setTitle(session.title || "");
    setNote(session.note || "");
    setTags(Array.isArray(session.tags) ? session.tags.join(", ") : session.tags || "");
    setReminderAt(toLocalDateTime(session.reminderAt));
    setNewWorkspaceOpen(true);
  }

  async function duplicateWorkspace(session) {
    const copy = {
      ...session,
      id: `sess_${crypto.randomUUID()}`,
      title: getUniqueWorkspaceName(`${session.title} (Copy)`, sessions),
      tags: Array.isArray(session.tags) ? [...session.tags] : [],
      createdAt: new Date().toISOString()
    };
    await persistSession(copy);
    void trackAction("workspace_duplicated");
    await refresh();
    showToast(`"${session.title}" duplicated.`);
  }

  // ── Edit / Add link modal ──────────────────────────────────────────────────

  function openAddLink(session) {
    setEditingLink({ session, tabIndex: -1 });
    setLinkTitle("");
    setLinkUrl("");
    setLinkNote("");
    setLinkTags("");
    setLinkReminderAt("");
  }

  function openLinkEditor(session, tabIndex) {
    const tab = session.tabs?.[tabIndex];
    if (!tab) return;
    setEditingLink({ session, tabIndex });
    setLinkTitle(tab.title || "");
    setLinkUrl(tab.url || "");
    setLinkNote(tab.note || "");
    setLinkTags(Array.isArray(tab.tags) ? tab.tags.join(", ") : tab.tags || "");
    setLinkReminderAt(toLocalDateTime(tab.reminderAt));
  }

  function closeLinkEditor() {
    setEditingLink(null);
  }

  async function saveLinkEditor() {
    if (!editingLink) return;
    if (!validateReminder(linkReminderAt)) return;
    let normalizedUrl;
    try { normalizedUrl = normalizeLinkUrl(linkUrl); } catch {
      showToast(linkUrl.trim() ? "Enter a valid link URL (e.g. google.com)." : "Enter a link URL first.", "error");
      return;
    }
    const { session, tabIndex } = editingLink;
    const updatedTabs = [...(session.tabs || [])];

    if (tabIndex === -1) {
      const newTab = {
        title: linkTitle.trim() || linkUrl.trim(),
        url: normalizedUrl,
        note: linkNote.trim(),
        tags: parseTags(linkTags),
        reminderAt: linkReminderAt ? new Date(linkReminderAt).toISOString() : ""
      };
      await persistSession({ ...session, tabs: [...updatedTabs, newTab] });
      void trackAction("link_added");
      if (newTab.reminderAt) void trackAction("reminder_created");
      await refresh();
      closeLinkEditor();
      showToast("Link added.");
      return;
    }

    const currentTab = updatedTabs[tabIndex];
    if (!currentTab) return;
    updatedTabs[tabIndex] = {
      ...currentTab,
      title: linkTitle.trim(),
      url: normalizedUrl,
      note: linkNote.trim(),
      tags: parseTags(linkTags),
      reminderAt: linkReminderAt ? new Date(linkReminderAt).toISOString() : ""
    };
    await persistSession({ ...session, tabs: updatedTabs });
    void trackAction("link_updated");
    if (!currentTab.reminderAt && updatedTabs[tabIndex].reminderAt) void trackAction("reminder_created");
    else if (currentTab.reminderAt && !updatedTabs[tabIndex].reminderAt) void trackAction("reminder_removed");
    else if (currentTab.reminderAt !== updatedTabs[tabIndex].reminderAt) void trackAction("reminder_updated");
    await refresh();
    closeLinkEditor();
    showToast("Link updated.");
  }

  // ── Drag & drop ───────────────────────────────────────────────────────────

  function endDrag() {
    dragRef.current = null;
    dropRef.current = null;
    setDragItem(null);
    setDropTarget(null);
  }

  function startDrag(event, item) {
    event.stopPropagation();
    if (movingRef.current) { event.preventDefault(); return; }
    dragRef.current = item;
    const source = event.currentTarget.closest(item.type === "workspace" ? ".modern-ws-card" : ".modern-link-row");
    setDragItem({ ...item, height: source?.getBoundingClientRect().height });
    setOpenMenuId(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-workspace-manager", JSON.stringify(item));
  }

  function startPointerDrag(event, item) {
    if (movingRef.current || event.button !== 0 || event.isPrimary === false) return;
    event.stopPropagation();
    const source = event.currentTarget.closest(item.type === "workspace" ? ".modern-ws-card" : ".modern-link-row");
    const height = source?.getBoundingClientRect().height;
    pointerCleanup.current?.();
    pointerCleanup.current = beginPointerDrag(event, {
      item,
      onStart: () => {
        dragRef.current = item;
        setDragItem({ ...item, height });
        setOpenMenuId(null);
      },
      onTarget: (target) => {
        dropRef.current = target;
        setDropTarget(target);
      },
      onFinish: (target) => {
        endDrag();
        if (target) void commitDrop(item, target);
      },
    });
  }

  function hoverDrop(event, sessionId, tabIndex) {
    const item = dragRef.current;
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const target = item.type === "workspace"
      ? { sessionId, edge: after ? "after" : "before" }
      : { sessionId, index: tabIndex == null
        ? (sessions.find((session) => session.id === sessionId)?.tabs?.length || 0)
        : tabIndex + (after ? 1 : 0) };
    dropRef.current = target;
    setDropTarget((previous) => previous?.sessionId === target.sessionId && previous?.edge === target.edge && previous?.index === target.index ? previous : target);
  }

  async function commitDrop(item, target) {
    if (!item || !target || movingRef.current) return;
    let updates;
    let moved;
    if (item.type === "workspace") {
      const ordered = activeNav === "recent"
        ? [...activeSessions].sort((a, b) => Date.parse(b.lastOpenedAt || b.createdAt || 0) - Date.parse(a.lastOpenedAt || a.createdAt || 0))
        : sortSessions(activeSessions, sortKey);
      updates = moveWorkspace(ordered, displayedSessions.map((session) => session.id), item.sessionId, target.sessionId, target.edge);
    } else {
      moved = moveLink(activeSessions, selectedByWorkspace, item.sessionId, item.index, target.sessionId, target.index);
      updates = moved?.updates;
    }
    if (!updates) return;
    movingRef.current = true;
    const updateMap = new Map(updates.map((session) => [session.id, session]));
    setSessions((previous) => previous.map((session) => updateMap.get(session.id) || session));
    if (moved) {
      setSelectedByWorkspace(moved.selections);
      setExpandedIds((previous) => new Set([...previous, target.sessionId]));
    } else {
      setSortKey("manual");
      void persistSortPreference("manual");
      setActiveNav("all");
    }
    try {
      // Save the destination first: a failed write must never lose a moved link.
      for (const session of updates) await persistSession(session);
      showToast(moved
        ? item.sessionId === target.sessionId ? "Link order saved." : `Link moved to "${updateMap.get(target.sessionId).title}".`
        : "Workspace order saved.");
      return true;
    } catch (error) {
      console.error("Could not save movement:", error);
      setSelectedByWorkspace(new Map());
      showToast("Could not finish saving the move. Please check the saved order and destination.");
    } finally {
      movingRef.current = false;
      try {
        await refresh();
      } catch (error) {
        console.error("Could not reload saved workspaces:", error);
        showToast("Could not reload saved workspaces. Please reload the page.");
      }
    }
  }

  function handleDrop(event) {
    if (!dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const item = dragRef.current;
    const target = dropRef.current;
    endDrag();
    void commitDrop(item, target);
  }

  async function keyboardMove(event, session, tabIndex) {
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowUp" ? -1 : 1;
    if (tabIndex != null) {
      const card = event.currentTarget.closest(".modern-ws-card");
      const index = tabIndex + (direction > 0 ? 2 : -1);
      const saved = await commitDrop({ type: "link", sessionId: session.id, index: tabIndex }, { sessionId: session.id, index });
      if (saved) requestAnimationFrame(() => card?.querySelectorAll(".modern-link-drag-handle")[tabIndex + direction]?.focus());
    } else {
      const neighbor = displayedSessions[displayedSessions.findIndex((entry) => entry.id === session.id) + direction];
      if (neighbor) void commitDrop({ type: "workspace", sessionId: session.id }, { sessionId: neighbor.id, edge: direction > 0 ? "after" : "before" });
    }
  }

  // ── Export ─────────────────────────────────────────────────────────────────

  function handleExportCsv() {
    if (!sessions.length) return showToast("There are no workspaces to export.");
    exportWorkspacesToCsv(sessions);
    showToast(`${sessions.length} workspace${sessions.length === 1 ? "" : "s"} exported as CSV.`);
  }

  function handleExportJson() {
    if (!sessions.length) return showToast("There are no workspaces to back up.");
    const workspaces = sessions.map(({ storageArea, ...session }) => session);
    const backup = { format: "tabmorrow-backup", version: 1, exportedAt: new Date().toISOString(), workspaces };
    const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `tabmorrow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    showToast(`${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"} backed up as JSON.`);
  }

  async function handleImportJson(file) {
    let importedCount = 0;
    try {
      const imported = parseWorkspaceBackup(await file.text());
      if (!imported.length) return showToast("This backup has no workspaces to import.");
      const names = new Set(sessions.map((session) => String(session.title || "").toLowerCase()));
      const nextOrder = sessions.length ? Math.max(...sessions.map((session) => session.order ?? 0)) + 1 : 0;
      for (const [index, session] of imported.entries()) {
        let title = session.title.trim();
        if (names.has(title.toLowerCase())) {
          const base = `${title} (Imported)`;
          title = base;
          let number = 2;
          while (names.has(title.toLowerCase())) title = `${base} ${number++}`;
        }
        names.add(title.toLowerCase());
        const { id, storageArea, ...data } = session;
        await persistSession({ ...data, id: `sess_${crypto.randomUUID()}`, title, order: nextOrder + index });
        importedCount += 1;
      }
      await refresh();
      showToast(`${imported.length} workspace${imported.length === 1 ? "" : "s"} imported.`);
    } catch (error) {
      console.error("Could not import backup:", error);
      await refresh();
      showToast(importedCount ? `${importedCount} workspaces imported before the import stopped. ${error.message}` : error.message || "Could not import this backup.");
    }
  }

  async function changeSortPreference(value) {
    setSortKey(value);
    try {
      await persistSortPreference(value);
    } catch (error) {
      console.error("Could not save workspace order preference:", error);
      showToast("Could not save your sorting preference.");
    }
  }

  async function changeOpenBehavior(value) {
    setOpenBehavior(value);
    try {
      await persistOpenBehaviorPreference(value);
    } catch (error) {
      console.error("Could not save open behavior preference:", error);
      showToast("Could not save your open behavior preference.");
    }
  }

  function hoverDropGap(event, target) {
    if (!dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    dropRef.current = target;
    setDropTarget((previous) => previous?.sessionId === target.sessionId && previous?.edge === target.edge && previous?.index === target.index ? previous : target);
  }

  async function changeTabWarning(value) {
    setTabWarning(value);
    try {
      await persistTabWarningPreference(value);
    } catch (error) {
      console.error("Could not save tab warning preference:", error);
      showToast("Could not save your tab warning preference.");
    }
  }

  async function changeAutoNameQuickSave(value) {
    setAutoNameQuickSave(value);
    try {
      await persistAutoNameQuickSavePreference(value);
    } catch (error) {
      console.error("Could not save quick-save naming preference:", error);
      showToast("Could not save your quick-save naming preference.");
    }
  }

  async function changeShowSavedTabCount(value) {
    setShowSavedTabCount(value);
    try {
      await persistShowSavedTabCountPreference(value);
    } catch (error) {
      console.error("Could not save tab count preference:", error);
      showToast("Could not save your tab count preference.");
    }
  }

  async function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    await persistTheme(next);
  }

  async function handleConnectDrive() {
    // Chrome closes its toolbar popup when the Google window takes focus.
    // Complete authorization in a persistent manager tab instead.
    if (popup) return openFullManager("drive");
    setDriveBusy(true);
    try {
      await connectGoogleDrive();
      await Promise.all([refresh(), refreshPreferences()]);
      showToast("Google Drive connected. Your data is synced.");
    } catch (error) {
      console.error("Could not connect Google Drive:", error);
      showToast(error.message || "Could not connect Google Drive.");
    } finally {
      setDriveStatus(await getDriveStatus());
      setDriveBusy(false);
    }
  }

  async function handleSyncDrive() {
    setDriveBusy(true);
    try {
      await syncDriveIfConnected();
      await Promise.all([refresh(), refreshPreferences()]);
      const status = await getDriveStatus();
      setDriveStatus(status);
      showToast(status.error || "Google Drive sync is up to date.");
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleDisconnectDrive() {
    setDriveBusy(true);
    try {
      await disconnectGoogleDrive();
      setDriveStatus(await getDriveStatus());
      showToast("Google Drive sync stopped. Your local data remains available.");
    } catch (error) {
      showToast(error.message || "Could not stop Google Drive sync.");
    } finally {
      setDriveBusy(false);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  async function openFullManager(view = "all") {
    const url = chrome.runtime.getURL("src/pages/fullpage/index.html");
    const target = view === "drive" ? `${url}?view=settings&section=data`
      : view === "settings" ? `${url}?view=settings` : url;
    await chrome.tabs.create({ url: target });
    window.close();
  }

  function searchByTag(tag) {
    const normalized = normalizeTag(tag);
    if (!normalized) return;
    const query = `#${normalized}`;
    setActiveNav("all");
    setDetailWorkspaceId(null);
    setSearchInput(query);
    setActiveSearch(query.toLowerCase());
    setExpandedIds(new Set());
    setOpenMenuId(null);
  }

  const renderWorkspace = (session, index) => (
    <div className="modern-workspace-slot" key={session.id}>
    <div className="modern-workspace-drop-placeholder" style={{ height: dragItem?.type === "workspace" && dragItem.sessionId !== session.id && dropTarget?.sessionId === session.id && dropTarget.edge === "before" ? Math.min(Math.max(dragItem.height || 76, 76), 160) : 0 }} data-drop-session-id={session.id} data-drop-edge="before" onDragOver={(event) => hoverDropGap(event, { sessionId: session.id, edge: "before" })} onDrop={handleDrop} aria-hidden="true" />
    <WorkspaceCard
      session={session}
      popup={popup}
      searchQuery={activeSearch}
      onTagClick={searchByTag}
      index={index}
      expanded={expandedIds.has(session.id)}
      selectedIndexes={selectedByWorkspace.get(session.id) || new Set()}
      openMenuId={openMenuId}
      setOpenMenuId={setOpenMenuId}
      pointerDrag={popup}
      showSavedTabCount={showSavedTabCount}
      onPointerDragStart={(event, tabIndex) => startPointerDrag(event, tabIndex == null
        ? { type: "workspace", sessionId: session.id }
        : { type: "link", sessionId: session.id, index: tabIndex })}
      dragItem={dragItem}
      dropTarget={dropTarget?.sessionId === session.id ? dropTarget : null}
      onDragStart={(event, tabIndex) => startDrag(event, tabIndex == null
        ? { type: "workspace", sessionId: session.id }
        : { type: "link", sessionId: session.id, index: tabIndex })}
      onDragOver={(event, tabIndex) => hoverDrop(event, session.id, tabIndex)}
      onDragOverGap={(event, tabIndex) => hoverDropGap(event, { sessionId: session.id, index: tabIndex })}
      onDrop={handleDrop}
      onDragEnd={endDrag}
      onKeyboardMove={(event, tabIndex) => keyboardMove(event, session, tabIndex)}
      onToggleExpanded={() => toggleExpanded(session.id)}
      onShowDetails={!popup ? () => { setDetailWorkspaceId(session.id); setSearchInput(""); setActiveSearch(""); window.scrollTo(0, 0); } : undefined}
      onEditSession={() => renameWorkspace(session)}
      onDuplicateSession={() => duplicateWorkspace(session)}
      onExportSession={() => {
        exportWorkspacesToCsv([session]);
        showToast("Workspace exported as CSV.");
      }}
      onArchiveSession={() => archiveSession(session)}
      onDeleteSession={() => requestDeleteSession(session)}
      onToggleTabSelection={(tabIndex, checked) => toggleTabSelection(session.id, tabIndex, checked)}
      onOpenTab={(url, tabIndex) => handleOpenTab(session, tabIndex)}
      onEditTab={(tabIndex) => openLinkEditor(session, tabIndex)}
      onDeleteTab={(tabIndex) => requestDeleteTab(session, tabIndex)}
      onAddLink={() => openAddLink(session)}
      onOpenAll={() => handleOpenAll(session, false)}
      onOpenDefault={() => openSession(session)}
      onOpenNewWindow={() => handleOpenNewWindow(session)}
      onOpenSelected={() => handleOpenSelected(session, false)}
      onOpenSelectedNewWindow={() => handleOpenSelectedNewWindow(session)}
      onDeleteSelected={() => requestDeleteSelected(session)}
      onAddCurrentLinks={() => handleAddCurrentLinks(session)}
      getFaviconUrl={getFaviconUrl}
    />
    <div className="modern-workspace-drop-placeholder" style={{ height: dragItem?.type === "workspace" && dragItem.sessionId !== session.id && dropTarget?.sessionId === session.id && dropTarget.edge === "after" ? Math.min(Math.max(dragItem.height || 76, 76), 160) : 0 }} data-drop-session-id={session.id} data-drop-edge="after" onDragOver={(event) => hoverDropGap(event, { sessionId: session.id, edge: "after" })} onDrop={handleDrop} aria-hidden="true" />
    </div>
  );

  const searchField = (
    <div className="modern-topbar-search">
      <Icon name="search" />
      <input
        className="modern-search-input"
        aria-label={activeNav === "reminders" ? "Search reminders" : "Search workspaces and tabs"}
        placeholder={activeNav === "reminders" ? "Search reminders..." : "Search workspaces and tabs..."}
        value={searchInput}
        onChange={(event) => { if (detailWorkspaceId) setDetailWorkspaceId(null); setSearchInput(event.target.value); }}
      />
      {searchInput && <button className="search-clear" type="button" aria-label="Clear search" onClick={() => { setSearchInput(""); setActiveSearch(""); }}><Icon name="close" /></button>}
    </div>
  );

  return (
    <div className={`modern-app-shell${popup ? " modern-popup-shell" : ""}${activeNav === "settings" ? " is-settings-view" : ""}`}>
      {/* ── Left Sidebar ── */}
      {!(popup && activeNav === "settings") && <aside className="modern-sidebar">
        <div className="modern-brand">
          <svg className="modern-brand-filters" width="0" height="0" aria-hidden="true" focusable="false">
            <defs>
              <filter id="dashboard-logo-dark" colorInterpolationFilters="sRGB">
                <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1 0 0 0 0" result="logo-red" />
                <feComponentTransfer in="logo-red" result="dark-ink">
                  <feFuncA type="linear" slope="-20" intercept="6.5" />
                </feComponentTransfer>
                <feComposite in="dark-ink" in2="SourceAlpha" operator="in" result="dark-ink-mask" />
                <feFlood floodColor="#ffffff" result="white-ink" />
                <feComposite in="white-ink" in2="dark-ink-mask" operator="in" result="white-logo-parts" />
                <feComponentTransfer in="logo-red" result="light-fill">
                  <feFuncA type="linear" slope="20" intercept="-18.5" />
                </feComponentTransfer>
                <feComposite in="light-fill" in2="SourceAlpha" operator="in" result="light-fill-mask" />
                <feFlood floodColor="#161822" result="dark-fill" />
                <feComposite in="dark-fill" in2="light-fill-mask" operator="in" result="dark-logo-parts" />
                <feMerge>
                  <feMergeNode in="SourceGraphic" />
                  <feMergeNode in="white-logo-parts" />
                  <feMergeNode in="dark-logo-parts" />
                </feMerge>
              </filter>
            </defs>
          </svg>
          <img className="modern-brand-image" src="/icons/tabicon-dashboard.png" alt="TabMorrow" />
          {popup && (
            <div className="modern-popup-header-actions">
              <button className="modern-theme-btn" type="button" onClick={() => setActiveNav("settings")} aria-label="Open settings" title="Settings">
                <Icon name="settings" />
              </button>
              <button className="modern-theme-btn" type="button" onClick={() => openFullManager()} aria-label="Open full view" title="Open full view">
                <Icon name="external" />
              </button>
            </div>
          )}
        </div>

        {!popup && <nav className="modern-nav" aria-label="Workspace navigation">
          <button
            className={`modern-nav-item ${activeNav === "all" ? "is-active" : ""}`}
            onClick={() => { setActiveNav("all"); setDetailWorkspaceId(null); }}
            type="button"
          >
            <span className="modern-nav-icon"><Icon name="allspace" /></span>
            <span className="modern-nav-text">All Workspaces</span>
          </button>

          {/* <button
            className={`modern-nav-item ${activeNav === "recent" ? "is-active" : ""}`}
            onClick={() => setActiveNav("recent")}
            type="button"
          >
            <span className="modern-nav-icon"><Icon name="clock" /></span>
            <span className="modern-nav-text">Recent</span>
          </button> */}

          <button
            className={`modern-nav-item ${activeNav === "archived" ? "is-active" : ""}`}
            onClick={() => { setActiveNav("archived"); setDetailWorkspaceId(null); setSearchInput(""); setActiveSearch(""); }}
            type="button"
          >
            <span className="modern-nav-icon"><Icon name="archive" /></span>
            <span className="modern-nav-text">Archived</span>
          </button>

          <div className="modern-nav-divider" />

          <button className={`modern-nav-item ${activeNav === "reminders" ? "is-active" : ""}`} onClick={() => { setActiveNav("reminders"); setDetailWorkspaceId(null); setSearchInput(""); setActiveSearch(""); }} type="button">
            <span className="modern-nav-icon"><Icon name="reminderbell" /></span>
            <span className="modern-nav-text">Reminders</span>
          </button>

          <button
            className={`modern-nav-item ${activeNav === "settings" ? "is-active" : ""}`}
            onClick={() => { setActiveNav("settings"); setDetailWorkspaceId(null); setSearchInput(""); setActiveSearch(""); }}
            type="button"
          >
            <span className="modern-nav-icon"><Icon name="settings" /></span>
            <span className="modern-nav-text">Settings</span>
          </button>
        </nav>}

        {/* Bottom Extension Card */}
        {/* {!popup && <DriveSyncCard compact status={driveStatus} busy={driveBusy} onConnect={handleConnectDrive} onSync={handleSyncDrive} />} */}
      </aside>}

      {/* ── Main Page Content ── */}
      <div className="modern-main-container">
        {/* Topbar */}
        {!popup && <header className="modern-topbar">
          {activeNav !== "settings" && searchField}

          <div className="modern-topbar-actions">
            <button
              className="modern-btn-outline"
              onClick={openNewWorkspaceModal}
              type="button"
            >
              <Icon name="plus" /> New Workspace
            </button>

            <button
              className="modern-theme-btn"
              onClick={toggleTheme}
              type="button"
              aria-label="Toggle theme"
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
          </div>
        </header>}

        <main className={`modern-content${detailWorkspace ? " is-workspace-detail" : ""}`}>
          {popup && activeNav === "settings" ? <PopupSettings
            theme={theme}
            onThemeChange={async (next) => { setTheme(next); await persistTheme(next); }}
            sortKey={sortKey}
            onSortChange={changeSortPreference}
            openBehavior={openBehavior}
            onOpenBehaviorChange={changeOpenBehavior}
            tabWarning={tabWarning}
            onTabWarningChange={changeTabWarning}
            onExport={handleExportCsv}
            onBackup={handleExportJson}
            onImport={handleImportJson}
            onAdvancedSettings={() => openFullManager("settings")}
            onBack={() => setActiveNav("all")}
            driveStatus={driveStatus}
            driveBusy={driveBusy}
            onDriveConnect={handleConnectDrive}
            onDriveSync={handleSyncDrive}
          /> : activeNav === "settings" ? <SettingsPage
            theme={theme}
            onThemeChange={async (next) => { setTheme(next); await persistTheme(next); }}
            onToggleTheme={toggleTheme}
            sortKey={sortKey}
            onSortChange={changeSortPreference}
            openBehavior={openBehavior}
            onOpenBehaviorChange={changeOpenBehavior}
            tabWarning={tabWarning}
            onTabWarningChange={changeTabWarning}
            autoNameQuickSave={autoNameQuickSave}
            onAutoNameQuickSaveChange={changeAutoNameQuickSave}
            showSavedTabCount={showSavedTabCount}
            onShowSavedTabCountChange={changeShowSavedTabCount}
            activeCount={activeSessions.length}
            archivedCount={archivedSessions.length}
            tabCount={sessions.reduce((total, session) => total + (session.tabs?.length || 0), 0)}
            onExport={handleExportCsv}
            onBackup={handleExportJson}
            onImport={handleImportJson}
            driveStatus={driveStatus}
            driveBusy={driveBusy}
            onDriveConnect={handleConnectDrive}
            onDriveSync={handleSyncDrive}
            onDriveDisconnect={handleDisconnectDrive}
            analyticsEnabled={analyticsEnabled}
            onAnalyticsChange={changeAnalyticsConsent}
          /> : activeNav === "archived" ? <ArchivedPage
            sessions={archivedSessions}
            loading={loading}
            search={searchInput.trim().toLowerCase()}
            onClearSearch={() => { setSearchInput(""); setActiveSearch(""); }}
            onBack={() => { setActiveNav("all"); setSearchInput(""); setActiveSearch(""); }}
            onRestore={restoreSession}
            onDelete={requestDeleteSession}
            onOpen={handleOpenAll}
          /> : activeNav === "reminders" ? <RemindersPage
            reminders={reminders}
            now={now}
            search={searchInput.trim().toLowerCase()}
            loading={loading}
            onBack={() => { setActiveNav("all"); setSearchInput(""); setActiveSearch(""); }}
            onClearSearch={() => { setSearchInput(""); setActiveSearch(""); }}
            onOpen={openReminder}
            onSnooze={(reminder) => updateReminder(reminder, new Date(Date.now() + 60 * 60 * 1000).toISOString())}
            onRemove={(reminder) => updateReminder(reminder, "")}
            onEdit={(reminder) => reminder.tabIndex === null ? renameWorkspace(reminder.session) : openLinkEditor(reminder.session, reminder.tabIndex)}
          /> : !popup && detailWorkspace ? <WorkspaceDetail
            key={detailWorkspace.id}
            session={detailWorkspace}
            selectedIndexes={selectedByWorkspace.get(detailWorkspace.id) || new Set()}
            openMenuId={openMenuId}
            setOpenMenuId={setOpenMenuId}
            openBehavior={openBehavior}
            onBack={() => setDetailWorkspaceId(null)}
            onOpenAll={() => openSession(detailWorkspace)}
            onOpenAllCurrent={() => handleOpenAll(detailWorkspace, false)}
            onOpenAllNewWindow={() => handleOpenNewWindow(detailWorkspace)}
            onAddCurrentLinks={() => handleAddCurrentLinks(detailWorkspace)}
            onAddLink={() => openAddLink(detailWorkspace)}
            onEditSession={() => renameWorkspace(detailWorkspace)}
            onDuplicateSession={() => duplicateWorkspace(detailWorkspace)}
            onExportSession={() => { exportWorkspacesToCsv([detailWorkspace]); showToast("Workspace exported as CSV."); }}
            onArchiveSession={() => { setDetailWorkspaceId(null); archiveSession(detailWorkspace); }}
            onDeleteSession={() => requestDeleteSession(detailWorkspace)}
            onToggleTabSelection={(index, checked) => toggleTabSelection(detailWorkspace.id, index, checked)}
            onClearSelection={() => setSelectedByWorkspace((previous) => { const next = new Map(previous); next.delete(detailWorkspace.id); return next; })}
            onOpenTab={(index) => handleOpenTab(detailWorkspace, index)}
            onEditTab={(index) => openLinkEditor(detailWorkspace, index)}
            onDeleteTab={(index) => requestDeleteTab(detailWorkspace, index)}
            onOpenSelected={() => handleOpenSelected(detailWorkspace, false)}
            onOpenSelectedNewWindow={() => handleOpenSelectedNewWindow(detailWorkspace)}
            onDeleteSelected={() => requestDeleteSelected(detailWorkspace)}
            onReorder={async (from, to) => {
              if (from === to) return;
              const tabs = [...detailWorkspace.tabs];
              tabs.splice(to, 0, tabs.splice(from, 1)[0]);
              await persistSession({ ...detailWorkspace, tabs });
              setSelectedByWorkspace((previous) => { const next = new Map(previous); next.delete(detailWorkspace.id); return next; });
              await refresh();
            }}
            getFaviconUrl={getFaviconUrl}
          /> : !popup && activeSearch ? <SearchResults
            key={activeSearch}
            query={activeSearch}
            sessions={displayedSessions}
            loading={loading}
            renderWorkspace={renderWorkspace}
            onTagClick={searchByTag}
            onOpenTab={handleOpenTab}
            onShowWorkspace={(sessionId) => {
              setExpandedIds((previous) => new Set(previous).add(sessionId));
              requestAnimationFrame(() => {
                const card = [...document.querySelectorAll(".search-workspace-list [data-workspace-id]")].find((element) => element.dataset.workspaceId === sessionId);
                card?.scrollIntoView({ behavior: "smooth", block: "center" });
                card?.querySelector(".modern-ws-info")?.focus({ preventScroll: true });
              });
            }}
            getFaviconUrl={getFaviconUrl}
          /> : <>
          {/* Header */}
          {!popup && <div className="modern-page-header">
            <span className="modern-eyebrow">WORKSPACE LIBRARY</span>
            <h1 className="modern-main-heading">All Workspaces</h1>
            <p className="modern-subtitle">
              Save what you're doing now. Reopen it whenever you need it.
            </p>
          </div>}

          {/* Due Reminders */}
          {popup && <ReminderStack reminders={dueReminders} onDismiss={dismissReminder} />}

          {/* 3 Metric Summary Cards Row */}
          <section className="modern-summary-grid">
            <BrowserWindowsCard
              workspaces={activeSessions}
              saving={saving}
              onSaveCurrent={saveCurrentTabs}
              onSaveWindow={saveBrowserWindow}
            />

            {/* Card 2: Workspaces */}
            {!popup && <>
            <div className="modern-summary-card">
              <span className="modern-card-stat-label">Workspaces</span>
              <div className="modern-card-stat-val">{activeSessions.length}</div>
              <span className="modern-card-stat-sub">
                {activeSessions.length === 0 ? "Ready for your first workspace" : `${updatedThisWeekCount} updated this week`}
              </span>
            </div>

            {/* Card 3: Saved tabs */}
            <div className="modern-summary-card">
              <span className="modern-card-stat-label">Saved tabs</span>
              <div className="modern-card-stat-val">{totalSavedTabs}</div>
              <span className="modern-card-stat-sub">Across all workspaces</span>
            </div>
            <ReminderSummary reminders={reminders} now={now} onOpen={() => { setActiveNav("reminders"); setSearchInput(""); setActiveSearch(""); }} />
            </>}
          </section>

          {popup && <div className="modern-popup-search">{searchField}</div>}

          {/* Workspaces Section */}
          <section className="modern-workspaces-section">
            <div className="modern-section-header">
              <div>
                <h2 className="modern-section-title">My Workspaces</h2>
                {!popup && <span className="modern-section-meta">
                  {displayedSessions.length} of {activeSessions.length} workspaces
                </span>}
              </div>

              {popup ? (
                <button className="modern-card-link" onClick={openFullManager} type="button">View all <Icon name="arrowRight" /></button>
              ) : <button
                className="modern-empty-ws-btn"
                onClick={openEmptyWorkspaceModal}
                type="button"
              >
                <Icon name="plus" /> Create Empty Workspace
              </button>}
            </div>

            {(!popup || dragItem) && <div className={`modern-drag-hint ${dragItem ? "is-active" : ""}`} role="status">
              <Icon name={dragItem ? "move" : "grip"} />
              <span>{dragItem?.type === "link" ? "Drop between links to reorder, or into another workspace to move." : dragItem ? "Drop above or below a workspace to reorder." : "Drag to organize workspaces and move links between them."}</span>
            </div>}
            {/* List */}
            <div className="modern-workspace-stack">
              {loading && <div className="final-empty">Loading workspaces…</div>}

              {!loading && activeSessions.length === 0 && (
                <section className="workspace-empty-state" aria-labelledby="workspace-empty-title">
                  <svg className="workspace-empty-art" viewBox="0 0 144 104" fill="none" aria-hidden="true">
                    <ellipse cx="72" cy="94" rx="53" ry="6" fill="var(--empty-art-shadow)" />
                    <rect x="12" y="29" width="91" height="61" rx="8" transform="rotate(-7 12 29)" fill="var(--empty-art-back)" stroke="var(--empty-art-border)" />
                    <g transform="rotate(6 83 46)">
                      <rect x="43" y="11" width="86" height="67" rx="8" fill="var(--empty-art-front)" stroke="var(--empty-art-border)" />
                      <path d="M44 29H128" stroke="var(--empty-art-border)" />
                      <rect x="52" y="18" width="16" height="4" rx="2" fill="#a78bfa" />
                      <rect x="73" y="18" width="12" height="4" rx="2" fill="#2dd4bf" />
                      <rect x="90" y="18" width="9" height="4" rx="2" fill="#fbbf24" />
                      <rect x="54" y="39" width="53" height="4" rx="2" fill="var(--empty-art-line)" />
                      <rect x="54" y="49" width="39" height="4" rx="2" fill="var(--empty-art-line)" />
                      <rect x="54" y="59" width="47" height="4" rx="2" fill="var(--empty-art-line)" />
                    </g>
                    <rect x="57" y="62" width="38" height="36" rx="11" fill="#8b5cf6" />
                    <rect x="67" y="72" width="18" height="15" rx="3" stroke="white" strokeWidth="1.5" />
                    <path d="M67 77H85M71 74.5H73" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                  <h3 id="workspace-empty-title">No workspaces yet</h3>
                  <p>Save your open tabs as a workspace, or create an empty one and add links later.</p>
                  <div className="workspace-empty-actions">
                    <button className="workspace-empty-save" onClick={() => handleQuickSave()} disabled={saving} type="button">
                      <Icon name="plus" /> {saving ? "Saving…" : "Save Current Tabs"}
                    </button>
                    <button className="workspace-empty-create" onClick={openEmptyWorkspaceModal} type="button">
                      Create Workspace
                    </button>
                  </div>
                </section>
              )}

              {!loading && activeSessions.length > 0 && displayedSessions.length === 0 && (
                <div className="final-empty">No workspaces match your search.</div>
              )}

              {displayedSessions.map(renderWorkspace)}
            </div>
          </section>

          {popup && (
            <div className="modern-popup-create-actions">
              <button className="modern-btn-outline" onClick={openNewWorkspaceModal} type="button"><Icon name="plus" /> New Workspace</button>
              <button className="modern-empty-ws-btn" onClick={openEmptyWorkspaceModal} type="button"><Icon name="plus" /> Create Empty Workspace</button>
            </div>
          )}

          <footer className="modern-footer">
            <span>{activeSessions.length} workspace{activeSessions.length === 1 ? "" : "s"} · {totalSavedTabs} saved tabs</span>
          </footer>
          </>}
        </main>
      </div>

      {/* ── New / Edit workspace modal ── */}
      {newWorkspaceOpen && (
        <div className="new-workspace-backdrop" role="presentation">
          <form
            className="new-workspace-dialog"
            noValidate
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); saveWorkspaceModal(); }}
          >
            <div className="new-workspace-title-row">
              <div>
                <h2>{editingSession ? "Edit Workspace" : "New Workspace"}</h2>
                <p>{editingSession ? "Update this workspace's details." : saveSource ? `Save selected tabs from ${saveSource.label.toLowerCase()}.` : "Save your current browser tabs in one place."}</p>
              </div>
              <button onClick={closeWorkspaceModal} type="button" aria-label="Close"><Icon name="close" /></button>
            </div>
            <label>Workspace name<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Design research" autoFocus /></label>
            <label>Note <span>(optional)</span><textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What is this workspace for?" rows="3" /></label>
            <TagInput value={tags} onChange={setTags} />
            <label>Reminder <span>(optional)</span><input type="datetime-local" min={reminderMinDate} value={reminderAt} onChange={(e) => setReminderAt(e.target.value)} /></label>
            <div className="new-workspace-actions">
              <button className="new-workspace-cancel" onClick={closeWorkspaceModal} type="button">Cancel</button>
              <button className="new-workspace-save" disabled={saving} type="submit">
                {saving ? "Saving…" : editingSession ? "Save Changes" : "Save Workspace"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Add / Edit link modal ── */}
      {editingLink && (
        <div className="new-workspace-backdrop" onClick={closeLinkEditor} role="presentation">
          <form
            className="new-workspace-dialog link-edit-dialog"
            noValidate
            role="dialog"
            aria-modal="true"
            aria-labelledby="link-dialog-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); saveLinkEditor(); }}
          >
            <div className="new-workspace-title-row">
              <div>
                <h2 id="link-dialog-title">{isAddingLink ? "Add Link" : "Edit Link"}</h2>
                <p>{isAddingLink ? `Add a new link to "${editingLink.session.title}".` : "Update this saved link's details."}</p>
              </div>
              <button onClick={closeLinkEditor} type="button" aria-label="Close"><Icon name="close" /></button>
            </div>
            <label>Title<input value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} placeholder="Link title" autoFocus /></label>
            <label>URL<input type="text" inputMode="url" autoCapitalize="none" spellCheck={false} value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="google.com" /></label>
            <label>Notes <span>(optional)</span><textarea value={linkNote} onChange={(e) => setLinkNote(e.target.value)} placeholder="What is this link for?" rows="3" /></label>
            <TagInput key={`${editingLink.session.id}:${editingLink.tabIndex}`} value={linkTags} onChange={setLinkTags} />
            <label>Reminder <span>(optional)</span><input type="datetime-local" min={reminderMinDate} value={linkReminderAt} onChange={(e) => setLinkReminderAt(e.target.value)} /></label>
            <div className="new-workspace-actions">
              <button className="new-workspace-cancel" onClick={closeLinkEditor} type="button">Cancel</button>
              <button className="new-workspace-save" type="submit">{isAddingLink ? "Add Link" : "Save Changes"}</button>
            </div>
          </form>
        </div>
      )}

      {/* ── Confirm dialog ── */}
      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onCancel={confirmState.onCancel || (() => setConfirmState(null))}
          onConfirm={confirmState.onConfirm}
        />
      )}

      {/* ── Toast ── */}
      {toast && <Toast key={toast.id} message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
