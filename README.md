# React Extension Starter (Manifest V3 + Vite + CRXJS)

## Setup

```bash
npm install
```

## Development (with hot reload)

```bash
npm run dev
```

Then open Chrome and do the following:
1. Go to `chrome://extensions`
2. Turn on "Developer mode" in the top-right corner
3. Click "Load unpacked"
4. Select the generated `dist` folder inside this project

Any code changes you make will automatically reload the extension without needing a manual reload.

## Production build

```bash
npm run build
```

The output will be generated in the `dist` folder. This is the folder you should zip before uploading to the Chrome Web Store.

## Google Drive sync

TabMorrow can save workspaces, archived items, links, notes, reminders, and preferences in Google Drive's private `appDataFolder`. A local copy remains available when offline. Existing local workspaces are merged into Drive on the first connection. Changes sync automatically while connected; Settings → Data & Backup shows the last successful sync or an error and offers **Sync now**.

Google OAuth requires a client ID for this extension ID:

1. Build and load the unpacked extension, then copy its ID from `chrome://extensions`. Keep the same extension ID for subsequent builds.
2. In Google Cloud Console, enable the Google Drive API and configure the OAuth consent screen. Add your Google account as a test user if the app is in testing mode.
3. Create an OAuth client of type **Chrome Extension** using the extension ID from step 1.
4. Create `.env.local` in the project root with `GOOGLE_OAUTH_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com`, then rebuild and reload the extension. No client secret is used in the extension.
5. Click **Sign in with Google** in the dashboard sidebar or under **Settings → Data & Backup**. Existing data is merged with Drive; later changes sync automatically, with a background check every five minutes.

### Where to get the Google client ID

This is a one-time setup for the developer. Users only need to sign in with Google.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Under **APIs & Services → Library**, search for **Google Drive API** and enable it.
3. Open **Google Auth Platform**. Complete **Branding**, choose your **Audience**, and add your Google account under **Test users** while testing.
4. In **Clients**, select **Create client → Chrome Extension**. Paste TabMorrow's extension ID from `chrome://extensions` into **Application ID**.
5. Copy the resulting **Client ID**, then create `.env.local` in this project:

   ```dotenv
   GOOGLE_OAUTH_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
   ```

6. Run `npm run build` and reload TabMorrow at `chrome://extensions`.

Keep the extension ID stable between development and release; the OAuth client must match it. Before public release, configure the consent screen for your intended audience. See [Chrome's OAuth setup guide](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth) and [Drive app-data documentation](https://developers.google.com/workspace/drive/api/guides/appdata).

Without a configured OAuth client ID, the extension keeps using its existing Chrome storage and the Connect button stays disabled. Google Drive's app-data folder is hidden from the normal Drive file list; use **Download Backup** if you want a visible JSON copy. Stopping sync leaves both the local copy and the existing Drive data intact.

## Usage analytics

When the analytics endpoint is configured, the extension sends page-view and action events to the linked Google Analytics property. Firebase Analytics' browser SDK does not support Chrome extensions, so events go through a Cloudflare Worker to the GA4 Measurement Protocol. The GA4 API secret stays in Cloudflare and is never bundled into the extension. Events use a random, persistent installation ID and contain only allowlisted page names or action names, such as `workspace_created`, `workspace_deleted`, and `reminder_created`. Workspace titles, saved URLs, notes, reminder text, Google account identity, and searches are not sent. The Worker forwards the request IP to Google Analytics as `ip_override` for country estimation; it is not sent as an event parameter.

To deploy the Worker:

1. Confirm the `TabMorrow Extension` GA4 web stream Measurement ID is `G-WFKZ9YDF04`, and create a Measurement Protocol API secret for that stream.
2. Create a Cloudflare account and copy the extension ID from `chrome://extensions`.
3. From the project root, run `npx wrangler login`, then deploy with `npx wrangler deploy --config cloudflare/analytics-worker/wrangler.toml`.
4. In Cloudflare, open **Workers & Pages → tabmorrow-analytics → Settings → Variables and Secrets**. Add a Text variable named `TABMORROW_EXTENSION_ID` with the ID from step 2, and add a Secret named `GA4_API_SECRET` with the API secret from step 1. Deploy the Worker changes.
5. Set `VITE_ANALYTICS_ENDPOINT` in `.env.local` to the Worker URL shown by Cloudflare, such as `https://tabmorrow-analytics.<your-account>.workers.dev`.
6. Run `npm run build` and reload the extension. Its manifest will grant host access only to the configured HTTPS analytics endpoint.
7. Usage analytics runs automatically whenever the analytics endpoint is configured.

The Worker is configured for Cloudflare's Free plan, which currently allows up to 100,000 requests per day. Check [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) for current quotas. This setup does not require deploying the Firebase HTTPS Function or upgrading Firebase to Blaze.

## Project structure

```
manifest.config.js        -> Manifest configuration (JS instead of JSON, supports dynamic values)
vite.config.js             -> Vite + CRXJS plugin setup
src/background/index.js    -> Service worker (background script)
src/pages/fullpage/        -> Full-page UI (React app) opened when the toolbar icon is clicked
  ├── index.html
  ├── main.jsx              -> React entry point
  ├── App.jsx                -> Main component (demo: save/list/restore tabs)
  └── App.css
src/lib/storage.js         -> chrome.storage.sync + local fallback helper
```

## Adding a new page (for example, a popup)

1. Create a new folder such as `src/pages/popup/` with files like `index.html`, `main.jsx`, and `App.jsx`
2. Add the following in `manifest.config.js`:

```js
action.default_popup: "src/pages/popup/index.html"
```

This will make the page open as the browser action popup.
