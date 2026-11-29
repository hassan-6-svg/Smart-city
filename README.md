# SmartCity Budget AI

A complete, offline-first Progressive Web App for renters planning and tracking a monthly salary in a new city. Built with plain HTML, CSS and JavaScript — no build step, no frameworks, no external runtime dependencies.

## Features

- **Setup wizard**: currency, salary, household type, city cost tier, and fixed monthly commitments (rent, utilities, education, savings), with a "Smart Auto-Allocate" button that suggests a renter-adapted 50/30/20 split.
- **Budget engine**: splits your remaining disposable income across Groceries, Commute, Household and Health/Buffer, and calculates a live **daily safe-to-spend limit** that recalculates every time you log a purchase.
- **Rule-based smart advisor**: flags a rent-to-income ratio above 35%, utility bill spikes month-over-month, thin savings rates, overdue bills, and overspending — entirely offline, no API required.
- **Monthly essentials checklist**: auto-generated and tailored to your household (single/couple/family) and city cost tier, with the ability to check off, add your own items, and regenerate.
- **Optional AI Deep Advice**: paste your own free Gemini API key (stored only in your browser's `localStorage`, sent directly from your device to Google — never to any server of ours) to get a custom meal-prep and city-specific saving plan.
- **Daily expense tracker**: quick-add bar with one-tap presets, a monthly ledger view with category filtering, and tap-to-edit/delete entries.
- **Bill due-date tracker**: Paid / Due Soon / Overdue badges for rent, electricity, gas, internet, school fees and any custom bills you add.
- **Canvas charts**: Budget vs. Actual bar chart and a category distribution donut — no chart libraries.
- **Fully offline**: a service worker caches the entire app shell (cache-first), so once loaded it works with no internet connection at all.
- **Backup & restore**: export your full data as JSON, export transactions as CSV, and import a JSON backup at any time.
- **Dark/light theme**, installable as a native-feeling app via `beforeinstallprompt`, bottom tab navigation, and mobile-first responsive design.

All data lives only in your browser's `localStorage` — nothing is sent anywhere unless you explicitly use the optional AI Deep Advice feature or export a backup.

## Project structure

```
smartcity-budget-ai/
├── index.html       # App shell: all views, modals, and the setup wizard
├── styles.css       # All styling, including dark/light theme tokens
├── app.js           # All application logic (state, budget engine, rendering, charts)
├── manifest.json    # Web app manifest (installability)
├── sw.js            # Service worker (cache-first offline strategy)
├── icons/           # Generated app icons (various sizes + maskable + favicon)
└── README.md
```

## Run it locally

No build step is needed. From inside this folder, start any static file server, for example:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser. (Opening `index.html` directly via `file://` will work for most of the UI, but the service worker and `fetch`-based install prompt require a real HTTP server — `localhost` is treated as a secure origin by browsers, so this is enough for local testing.)

## Deploy to GitHub Pages

1. **Create a new GitHub repository** (public, so Pages can serve it for free), e.g. `smartcity-budget-ai`.
2. **Push this folder's contents to the repository root** — do not nest them in a subfolder, so that `index.html` sits at the repo root:
   ```bash
   cd smartcity-budget-ai
   git init
   git add .
   git commit -m "Initial commit: SmartCity Budget AI"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
3. **Enable GitHub Pages**:
   - Go to your repository on GitHub → **Settings** → **Pages**.
   - Under "Build and deployment", set **Source** to **Deploy from a branch**.
   - Set **Branch** to `main` and the folder to `/ (root)`.
   - Click **Save**.
4. GitHub will publish your site at:
   ```
   https://<your-username>.github.io/<your-repo>/
   ```
   It can take a minute or two for the first deployment to go live.
5. **Open that URL on your phone** and use "Add to Home Screen" (iOS Safari) or the install prompt / browser menu → "Install app" (Android Chrome / desktop Chrome) to install it like a native app.

### A note on project-path hosting

Because GitHub Pages serves a normal repo at `https://<user>.github.io/<repo>/` (a sub-path, not a domain root), every path in this project is **relative** (`./`, `icons/...`, etc.) rather than absolute (`/...`). This is already handled for you in `manifest.json`, `sw.js` and `index.html` — you don't need to change anything, whether you deploy to a project page or a user/organization root page (`<user>.github.io`).

If you ever rename the repository, nothing else needs to change — the relative paths adapt automatically.

## Updating the app after deployment

Whenever you change `index.html`, `styles.css`, `app.js`, `manifest.json`, or any icon, **bump `CACHE_VERSION` in `sw.js`** (e.g. `v1` → `v2`). This forces the service worker to drop its old cache and fetch fresh copies of everything, so visitors who already installed the app actually see your update instead of a stale cached version.

## Browser support

Works in all modern evergreen browsers (Chrome, Edge, Safari, Firefox) on both desktop and mobile. The install prompt (`beforeinstallprompt`) is Chromium-specific; on iOS Safari, installation is done via the Share sheet → "Add to Home Screen", which works regardless since the manifest and icons are already in place.
