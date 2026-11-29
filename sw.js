/*!
 * SmartCity Budget AI — service worker
 * Cache-first strategy for all static assets so the app runs 100% offline
 * once it has been opened at least once.
 *
 * Bump CACHE_VERSION whenever any cached file changes so clients pick up
 * the new version instead of serving stale assets forever.
 */
"use strict";

const CACHE_VERSION = "v1";
const CACHE_NAME = "smartcity-budget-ai-" + CACHE_VERSION;

// Everything needed for the app shell to work fully offline.
// Paths are relative so this works whether the app is hosted at a domain
// root (user.github.io) or a project path (user.github.io/repo-name/).
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon-72.png",
  "./icons/icon-96.png",
  "./icons/icon-128.png",
  "./icons/icon-144.png",
  "./icons/icon-152.png",
  "./icons/icon-192.png",
  "./icons/icon-384.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/favicon.ico",
];

/* ---------------------------- install ---------------------------- */
// Pre-cache the full app shell. Each URL is added individually (instead of
// a single cache.addAll) so one missing/renamed asset doesn't abort the
// whole install — it's just logged and skipped.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const request = new Request(url, { cache: "reload" });
            const response = await fetch(request);
            if (response && (response.ok || response.type === "opaque")) {
              await cache.put(url, response);
            } else {
              console.warn("[SW] Skipped pre-cache (bad response):", url);
            }
          } catch (err) {
            console.warn("[SW] Skipped pre-cache (fetch failed):", url, err);
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

/* ---------------------------- activate ---------------------------- */
// Remove any caches from a previous version of this app.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("smartcity-budget-ai-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* ---------------------------- fetch (cache-first) ---------------------------- */
// Cache-first for everything same-origin: serve from cache instantly when
// present, and only hit the network on a cache miss, then store the result
// for next time. Falls back to the cached app shell for navigations made
// while fully offline (e.g. a deep link opened with no connection).
self.addEventListener("fetch", (event) => {
  const req = event.request;

  // Only handle GET requests; let everything else (POST to an external API
  // like the optional Gemini call, etc.) pass straight through to the
  // network untouched.
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;

  if (!isSameOrigin) {
    // Cross-origin requests (e.g. the optional Gemini API call) always go
    // straight to the network — never cached, never intercepted further.
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;

      try {
        const networkResponse = await fetch(req);
        if (networkResponse && networkResponse.ok) {
          cache.put(req, networkResponse.clone());
        }
        return networkResponse;
      } catch (err) {
        // Fully offline and not in cache: for a page navigation, fall back
        // to the cached app shell rather than showing the browser's own
        // offline error page.
        if (req.mode === "navigate") {
          const shell = await cache.match("./index.html");
          if (shell) return shell;
        }
        throw err;
      }
    })()
  );
});

/* ---------------------------- messages ---------------------------- */
// Allow the page to ask a waiting worker to activate immediately
// (used for a "new version available" style refresh flow, if ever added).
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
