/*
 * Old Studio Analytics — page-world hook.
 *
 * Runs in the page's MAIN world at document_start, before YouTube Studio's own
 * inline <script> tags. Studio boots with:
 *
 *   var ytcfg = { d(){...}, get(){...}, set(){...} };
 *   ytcfg.set({ ..., EXPERIMENT_FLAGS: { ... } });
 *
 * and every feature check in the app goes through `_.I(flagName)`, which reads
 * ytcfg's EXPERIMENT_FLAGS. The new "Insights" hub is gated behind
 * `WebFEAllStudioByChannel__enable_analytics_hub_web`. With it off, Studio's own
 * router redirects every hub_* URL back to the classic
 * /analytics/tab-overview/... pages, the nav item reads "Analytics" again, and
 * the per-video Overview / Reach / Engagement / Audience / Revenue tabs return.
 *
 * We trap `window.ytcfg` so the config store can never expose those flags as
 * true, no matter when or how they are written.
 *
 * Since Studio 1.20261204 the flag is gone: the hub is shown when the channel
 * itself says `features.analyticsHubEligible.status ===
 * "CREATOR_FEATURE_STATUS_ENABLED"`. That channel data reaches the page in
 * three ways, and each is patched to report the feature as disabled:
 *   - inline prefetch: ytcfg CHUNKED_PREFETCH_DATA (promises of channel data)
 *   - older inline prefetch: ytcfg PREFETCH (JSON strings, read via JSON.parse)
 *   - API replies (creator/get_creator_channels etc.), read via JSON.parse or
 *     Response.json() (scoped to channel endpoints and URL-less responses)
 *
 * When classic Analytics is active, we also eliminate classic-only latency and
 * loading-bar flicker:
 *   - Skip the 300–800 ms fade-out/fade-in transition on classic Analytics
 *     pages (which the Insights hub already skips) by wrapping ytcp-app's
 *     fadeOutSpec/fadeInSpec computation.
 *   - Start loading the lazy "analytics" module in the background as soon as
 *     ytcp-app exposes its moduleLoader instead of waiting for channel data or
 *     Studio's 5 s delayed prefetch.
 *   - Smooth the top header progress bar across classic Analytics' sequential
 *     foreground fetch waterfalls (screen layout → card joins → missing entity
 *     metadata) so it stays steady instead of flashing off/on between waves.
 */
(() => {
  'use strict';

  if (window.__oldStudioAnalytics) return;
  Object.defineProperty(window, '__oldStudioAnalytics', { value: true });

  const FORCED_FLAGS = Object.freeze({
    // Channel + video analytics hub ("Insights").
    WebFEAllStudioByChannel__enable_analytics_hub_web: false,
    // Artist-channel and playlist variants of the same hub.
    WebFEAllStudioByChannel__enable_artist_analytics_hub_web: false,
    WebFEAllStudioByChannel__enable_playlist_analytics_hub_web: false,
  });

  const HARDENED = Symbol('oldStudioHardened');

  // ---- channel feature: analyticsHubEligible -------------------------------
  const HUB_FEATURE = 'analyticsHubEligible';
  const DISABLED = 'CREATOR_FEATURE_STATUS_DISABLED';
  const CHANNEL_ENDPOINTS = [
    '/creator/get_creator_channels',
    '/creator/list_creator_channels',
  ];

  // Walk parsed data and mark every analyticsHubEligible feature disabled.
  const disableHub = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 40) return value;
    if (Array.isArray(value)) {
      for (const item of value) disableHub(item, depth + 1);
      return value;
    }
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (key === HUB_FEATURE && child && typeof child === 'object') {
        try { child.status = DISABLED; } catch {}
      } else if (child && typeof child === 'object') {
        disableHub(child, depth + 1);
      }
    }
    return value;
  };

  const isChannelResponse = (response) => {
    try {
      const url = response && typeof response.url === 'string' ? response.url : '';
      return !url || CHANNEL_ENDPOINTS.some((endpoint) => url.includes(endpoint));
    } catch {
      return false;
    }
  };

  const nativeParse = JSON.parse;
  JSON.parse = function (text) {
    const result = nativeParse.apply(this, arguments);
    return typeof text === 'string' && text.includes(HUB_FEATURE) ? disableHub(result) : result;
  };

  if (window.Response && Response.prototype.json) {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = function () {
      const promise = nativeJson.apply(this, arguments);
      return isChannelResponse(this) ? promise.then((data) => disableHub(data)) : promise;
    };
  }

  // ---- classic Analytics fast path: skip fades + preload + smooth bar ------
  const APP_TAG = 'ytcp-app';
  const HEADER_TAG = 'ytcp-header';
  const HEADER_PROGRESS_SELECTOR = '.ytcpAppHeaderPaperProgress';
  const CREATOR_CHAT_DIALOG = 'CREATOR_CHAT_DIALOG';
  const FADE_SPEC_PROPS = ['fadeOutSpec', 'fadeInSpec'];
  const COMPUTE_PREFIX = '__compute__';
  const ANALYTICS_MODULE = 'analytics';
  const BACKGROUND_PRIORITY = 'BACKGROUND';
  const OBSERVER_TIMEOUT_MS = 10000;
  const SMOOTH_BAR_ATTR = 'data-old-studio-smooth-bar';
  const SMOOTH_BAR_ID = 'old-studio-loading-bar';
  const SMOOTH_BAR_VISIBLE_ATTR = 'data-visible';
  // Match ytcp-header's 500 ms show delay, and bridge inter-wave Redux gaps
  // (e.g. GET_SCREEN → DOM stamp → card joins → fetchMissingData) with a short
  // trailing grace period so the bar glides smoothly instead of flashing.
  const LOADING_BAR_SHOW_DELAY_MS = 500;
  const LOADING_BAR_HIDE_GRACE_MS = 400;
  const LOADING_BAR_HEIGHT_PX = 4;
  const WRAPPED = Symbol('oldStudioWrapped');

  // Classic page names produced by Studio's route→page mapper (ACb/mCb); hub
  // pages use *.analytics.hub* and already receive a 0 ms fade from Studio.
  const CLASSIC_ANALYTICS_PAGES = new Set([
    'channel.analytics',
    'video.analytics',
    'playlist.analytics',
    'artist.analytics',
    'artist_roster.analytics',
    'song.analytics',
    'asset.analytics',
    'group.analytics',
    'owner.analytics',
  ]);
  const CLASSIC_ANALYTICS_ROUTE_PREFIXES = Array.from(CLASSIC_ANALYTICS_PAGES);

  let analyticsPreloaded = false;
  let loadingBarSmoothed = false;
  let smoothBarStylesInstalled = false;

  // Troubleshooting switch for the classic speedups and bar smoothing. In the
  // Studio console:
  //   localStorage.oldStudioSpeedups = 'nopreload'   (or 'nofade', 'nosmooth', or space-separated)
  //   delete localStorage.oldStudioSpeedups          (back to normal)
  // then reload the page.
  const SPEEDUPS_OFF = (() => {
    try { return String(localStorage.getItem('oldStudioSpeedups') || ''); } catch { return ''; }
  })();
  const SKIP_FADES = !SPEEDUPS_OFF.includes('nofade');
  const PRELOAD = !SPEEDUPS_OFF.includes('nopreload');
  const SMOOTH_LOADING_BAR = !SPEEDUPS_OFF.includes('nosmooth');
  if (SPEEDUPS_OFF) {
    console.info('[Old Studio] speedups:', {
      skipFades: SKIP_FADES,
      preload: PRELOAD,
      smoothLoadingBar: SMOOTH_LOADING_BAR,
    });
  }

  // Fresh object per call because ytcp-animatable mutates the spec in place.
  const instantFadeSpec = () => ({ duration: 0, fill: 'both' });

  const isClassicAnalyticsTransition = (ctx) =>
    Boolean(
      ctx &&
        (CLASSIC_ANALYTICS_PAGES.has(ctx.currentPage) ||
          CLASSIC_ANALYTICS_PAGES.has(ctx.nextPage)),
    );

  const isClassicAnalyticsRouteName = (name) =>
    typeof name === 'string' &&
    !name.includes('.hub') &&
    CLASSIC_ANALYTICS_ROUTE_PREFIXES.some(
      (prefix) => name === prefix || name.startsWith(prefix + '.'),
    );

  const isClassicAnalyticsRoute = (state, controller) => {
    const routeName = state?.router?.route?.name;
    if (typeof routeName === 'string' && routeName.length > 0) {
      return isClassicAnalyticsRouteName(routeName);
    }
    return isClassicAnalyticsTransition(controller);
  };

  // Mirror ytcp-header's suppression checks (Mdb + Kdb): hide immediately when
  // a non-Ask-Studio modal dialog is open or comments have their own loader.
  const isHeaderBarSuppressed = (state) => {
    const dialogs = state?.ui?.dialogState?.openDialogs;
    if (
      Array.isArray(dialogs) &&
      dialogs.length > 0 &&
      dialogs[dialogs.length - 1] !== CREATOR_CHAT_DIALOG
    ) {
      return true;
    }
    return Boolean(state?.ui?.commentsUiState?.common?.isCommentLoadingItemVisible);
  };

  const SMOOTH_BAR_CSS = `
html[${SMOOTH_BAR_ATTR}] ${HEADER_PROGRESS_SELECTOR} {
  opacity: 0 !important;
  pointer-events: none !important;
}
#${SMOOTH_BAR_ID} {
  position: fixed;
  left: 0;
  width: 100vw;
  height: var(--paper-progress-height, ${LOADING_BAR_HEIGHT_PX}px);
  background: var(--ytcp-icon-disabled, #909090);
  overflow: hidden;
  pointer-events: none;
  z-index: 10;
  display: none;
}
#${SMOOTH_BAR_ID}[${SMOOTH_BAR_VISIBLE_ATTR}] {
  display: block;
}
#${SMOOTH_BAR_ID} .old-studio-loading-bar-fill {
  position: absolute;
  inset: 0;
  background: var(--ytcp-icon-inactive, #606060);
  transform-origin: right center;
  will-change: transform;
  animation: old-studio-indeterminate-bar var(--paper-progress-indeterminate-cycle-duration, 2s) linear infinite;
}
#${SMOOTH_BAR_ID} .old-studio-loading-bar-fill::after {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--ytcp-icon-disabled, #909090);
  transform-origin: center center;
  animation: old-studio-indeterminate-splitter var(--paper-progress-indeterminate-cycle-duration, 2s) linear infinite;
}
@keyframes old-studio-indeterminate-bar {
  0% { transform: scaleX(1) translateX(-100%); }
  50% { transform: scaleX(1) translateX(0); }
  75% { transform: scaleX(1) translateX(0); animation-timing-function: cubic-bezier(.28, .62, .37, .91); }
  100% { transform: scaleX(0) translateX(0); }
}
@keyframes old-studio-indeterminate-splitter {
  0% { transform: scaleX(.75) translateX(-125%); }
  30% { transform: scaleX(.75) translateX(-125%); animation-timing-function: cubic-bezier(.42, 0, .6, .8); }
  90% { transform: scaleX(.75) translateX(125%); }
  100% { transform: scaleX(.75) translateX(125%); }
}
`;

  const ensureSmoothBarStyles = () => {
    if (smoothBarStylesInstalled) return;
    try {
      if (typeof CSSStyleSheet === 'function' && Array.isArray(document.adoptedStyleSheets)) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(SMOOTH_BAR_CSS);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        smoothBarStylesInstalled = true;
        return;
      }
    } catch {}
    try {
      const style = document.createElement('style');
      const existingNonce = document.querySelector('style[nonce]')?.nonce;
      if (existingNonce) style.nonce = existingNonce;
      style.textContent = SMOOTH_BAR_CSS;
      (document.head || document.documentElement)?.appendChild(style);
      smoothBarStylesInstalled = true;
    } catch {}
  };

  const getOrCreateSmoothBar = () => {
    const existing = document.getElementById(SMOOTH_BAR_ID);
    if (existing) return existing;
    const root = document.documentElement;
    if (!root) return null;
    const bar = document.createElement('div');
    bar.id = SMOOTH_BAR_ID;
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('div');
    fill.className = 'old-studio-loading-bar-fill';
    bar.appendChild(fill);
    root.appendChild(bar);
    return bar;
  };

  // Studio's Redux loading middleware (VDb) dispatches LOADING_STATUS_CHANGED
  // on a 0 ms setTimeout whenever foregroundLoadingsCount hits 0, and
  // ytcp-header immediately unmounts its progress bar and restarts a 500 ms
  // show timer. Classic Analytics triggers sequential foreground waves
  // (GET_SCREEN → card joins → fetchMissingData), causing the bar to flash off
  // and on. Subscribe to the store and render a bridged bar on classic
  // Analytics pages without mutating Redux state or Wiz's DOM subtree.
  const smoothLoadingBar = (app) => {
    if (loadingBarSmoothed || !SMOOTH_LOADING_BAR) return true;
    try {
      const controller = app?.inst || app;
      const store = controller?.__store;
      if (typeof store?.getState !== 'function' || typeof store?.subscribe !== 'function') {
        return false;
      }
      const initialState = store.getState();
      if (typeof initialState?.loadingStatus !== 'boolean') return false;

      loadingBarSmoothed = true;
      let visible = false;
      let showTimer = 0;
      let hideTimer = 0;

      const clearTimers = () => {
        if (showTimer) {
          clearTimeout(showTimer);
          showTimer = 0;
        }
        if (hideTimer) {
          clearTimeout(hideTimer);
          hideTimer = 0;
        }
      };

      const hideBarNow = () => {
        clearTimers();
        visible = false;
        const bar = document.getElementById(SMOOTH_BAR_ID);
        if (bar) bar.removeAttribute(SMOOTH_BAR_VISIBLE_ATTR);
      };

      const showBarNow = () => {
        clearTimers();
        const header = document.querySelector(HEADER_TAG);
        const rect = header ? header.getBoundingClientRect() : null;
        if (!rect || rect.height <= 0 || rect.bottom <= 0) return;
        const bar = getOrCreateSmoothBar();
        if (!bar) return;
        bar.style.top = `${Math.max(0, Math.round(rect.bottom - LOADING_BAR_HEIGHT_PX))}px`;
        bar.setAttribute(SMOOTH_BAR_VISIBLE_ATTR, '');
        visible = true;
      };

      const sync = () => {
        const state = store.getState();
        const root = document.documentElement;
        if (!root) return;

        // sync runs on every Redux dispatch, so only touch the DOM on changes.
        if (!isClassicAnalyticsRoute(state, controller)) {
          if (root.hasAttribute(SMOOTH_BAR_ATTR)) root.removeAttribute(SMOOTH_BAR_ATTR);
          if (visible || showTimer || hideTimer) hideBarNow();
          return;
        }

        ensureSmoothBarStyles();
        if (!root.hasAttribute(SMOOTH_BAR_ATTR)) root.setAttribute(SMOOTH_BAR_ATTR, '');

        if (isHeaderBarSuppressed(state)) {
          if (visible || showTimer || hideTimer) hideBarNow();
          return;
        }

        if (state.loadingStatus) {
          if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = 0;
          }
          if (!visible && !showTimer) {
            if (document.querySelector(HEADER_PROGRESS_SELECTOR)) {
              showBarNow();
            } else {
              showTimer = setTimeout(() => {
                showTimer = 0;
                const latest = store.getState();
                if (
                  isClassicAnalyticsRoute(latest, controller) &&
                  !isHeaderBarSuppressed(latest) &&
                  Boolean(latest?.loadingStatus)
                ) {
                  showBarNow();
                }
              }, LOADING_BAR_SHOW_DELAY_MS);
            }
          }
          return;
        }

        if (visible) {
          if (!hideTimer) {
            hideTimer = setTimeout(() => {
              hideTimer = 0;
              hideBarNow();
            }, LOADING_BAR_HIDE_GRACE_MS);
          }
        } else if (showTimer && !hideTimer) {
          hideTimer = setTimeout(() => {
            hideTimer = 0;
            if (showTimer) {
              clearTimeout(showTimer);
              showTimer = 0;
            }
          }, LOADING_BAR_HIDE_GRACE_MS);
        }
      };

      store.subscribe(sync);
      sync();
      return true;
    } catch {
      return false;
    }
  };

  const findDescriptorOwner = (proto, key) => {
    for (let cur = proto; cur && cur !== Object.prototype; cur = Object.getPrototypeOf(cur)) {
      const desc = Object.getOwnPropertyDescriptor(cur, key);
      if (desc) return { owner: cur, desc };
    }
    return null;
  };

  // Studio defines fadeOutSpec/fadeInSpec via Polymer's @computed decorator,
  // which moves the getter onto `__compute__<prop>` on the controller prototype
  // (el.inst). Fall back to plain getters on the prototype if present.
  const wrapFadeSpecProp = (proto, prop) => {
    const computeName = COMPUTE_PREFIX + prop;
    const computeFound = findDescriptorOwner(proto, computeName);
    if (
      computeFound &&
      typeof computeFound.desc.value === 'function' &&
      computeFound.desc.configurable
    ) {
      const original = computeFound.desc.value;
      if (original[WRAPPED]) return;
      const wrapped = function () {
        return isClassicAnalyticsTransition(this)
          ? instantFadeSpec()
          : original.apply(this, arguments);
      };
      wrapped[WRAPPED] = true;
      try {
        Object.defineProperty(computeFound.owner, computeName, {
          ...computeFound.desc,
          value: wrapped,
        });
        return;
      } catch {}
    }

    const getterFound = findDescriptorOwner(proto, prop);
    if (
      getterFound &&
      typeof getterFound.desc.get === 'function' &&
      getterFound.desc.configurable
    ) {
      const originalGet = getterFound.desc.get;
      if (originalGet[WRAPPED]) return;
      const wrappedGet = function () {
        return isClassicAnalyticsTransition(this)
          ? instantFadeSpec()
          : originalGet.call(this);
      };
      wrappedGet[WRAPPED] = true;
      try {
        Object.defineProperty(getterFound.owner, prop, {
          ...getterFound.desc,
          get: wrappedGet,
        });
      } catch {}
    }
  };

  const patchFadeSpecs = (proto) => {
    if (!SKIP_FADES || !proto || typeof proto !== 'object') return;
    for (const prop of FADE_SPEC_PROPS) wrapFadeSpecProp(proto, prop);
  };

  const preloadAnalytics = (app) => {
    if (analyticsPreloaded || !PRELOAD) return true;
    try {
      // Read el.inst directly when present to avoid ytcp-app's external-access proxy.
      const loader = app?.inst?.moduleLoader ?? app?.moduleLoader;
      if (typeof loader?.loadModule !== 'function') return false;
      analyticsPreloaded = true;
      const pending = loader.loadModule(ANALYTICS_MODULE, BACKGROUND_PRIORITY);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      return true;
    } catch {
      return false;
    }
  };

  const hookAppInstance = (app) => {
    if (!app) return false;
    try {
      const controller = app.inst || app;
      patchFadeSpecs(Object.getPrototypeOf(controller));
    } catch {}
    const preloaded = preloadAnalytics(app);
    const smoothed = smoothLoadingBar(app);
    return preloaded && smoothed;
  };

  const initAppHooks = () => {
    if (!window.customElements || typeof customElements.whenDefined !== 'function') return;
    customElements.whenDefined(APP_TAG).then((AppClass) => {
      try {
        if (AppClass && AppClass.prototype) patchFadeSpecs(AppClass.prototype);
      } catch {}

      const findAndHook = () => {
        const app = document.querySelector(APP_TAG);
        if (!app) return { found: false, preloaded: false };
        return { found: true, preloaded: hookAppInstance(app) };
      };

      const initial = findAndHook();
      if (initial.found && initial.preloaded) return;

      if (!initial.found && typeof MutationObserver === 'function') {
        const root = document.documentElement || document;
        if (root) {
          let stopTimer = 0;
          const observer = new MutationObserver(() => {
            if (findAndHook().found) {
              observer.disconnect();
              clearTimeout(stopTimer);
            }
          });
          observer.observe(root, { childList: true, subtree: true });
          stopTimer = setTimeout(() => { observer.disconnect(); }, OBSERVER_TIMEOUT_MS);
        }
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', findAndHook, { once: true });
      }
      if (document.readyState !== 'complete') {
        window.addEventListener('load', findAndHook, { once: true });
      }
    });
  };

  // CHUNKED_PREFETCH_DATA: [{ key, data: Promise<channel> }, ...]
  const patchChunkedPrefetch = (list) => {
    if (!Array.isArray(list)) return list;
    return list.map((entry) =>
      entry && entry.data && typeof entry.data.then === 'function'
        ? Object.assign({}, entry, { data: entry.data.then((data) => disableHub(data)) })
        : entry,
    );
  };

  // Pin each forced flag on a flags object. Returns the object to store
  // (a patched copy if the original can't be modified).
  const patchFlags = (flags) => {
    if (!flags || typeof flags !== 'object') return flags;
    try {
      for (const [name, value] of Object.entries(FORCED_FLAGS)) {
        Object.defineProperty(flags, name, {
          get: () => value,
          set: () => {},
          enumerable: true,
          configurable: true,
        });
      }
      return flags;
    } catch {
      return Object.assign({}, flags, FORCED_FLAGS);
    }
  };

  // Make a ytcfg data store keep EXPERIMENT_FLAGS patched even if the whole
  // flags object is replaced later.
  const hardenConfig = (cfg) => {
    if (!cfg || typeof cfg !== 'object' || cfg[HARDENED]) return cfg;
    let flags = patchFlags(cfg.EXPERIMENT_FLAGS);
    try {
      Object.defineProperty(cfg, 'EXPERIMENT_FLAGS', {
        get: () => flags,
        set: (next) => { flags = patchFlags(next); },
        enumerable: true,
        configurable: true,
      });
      let chunked = patchChunkedPrefetch(cfg.CHUNKED_PREFETCH_DATA);
      Object.defineProperty(cfg, 'CHUNKED_PREFETCH_DATA', {
        get: () => chunked,
        set: (next) => { chunked = patchChunkedPrefetch(next); },
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(cfg, HARDENED, { value: true });
    } catch {
      cfg.EXPERIMENT_FLAGS = patchFlags(cfg.EXPERIMENT_FLAGS);
    }
    return cfg;
  };

  // Wrap ytcfg.d() (the accessor every get/set goes through) so whatever store
  // it returns is hardened before anything reads from it.
  const wrapYtcfg = (ytcfg) => {
    if (!ytcfg || typeof ytcfg !== 'object' || ytcfg[HARDENED]) return ytcfg;
    const originalD = ytcfg.d;
    if (typeof originalD === 'function') {
      ytcfg.d = function () {
        return hardenConfig(originalD.apply(this, arguments));
      };
    }
    if (ytcfg.data_) hardenConfig(ytcfg.data_);
    try { Object.defineProperty(ytcfg, HARDENED, { value: true }); } catch {}
    return ytcfg;
  };

  const sweep = () => {
    if (window.ytcfg) {
      wrapYtcfg(window.ytcfg);
      if (typeof window.ytcfg.d === 'function') hardenConfig(window.ytcfg.d());
    }
    if (window.yt && window.yt.config_) hardenConfig(window.yt.config_);
  };

  // Trap the global so `var ytcfg = {...}` in Studio's first inline script
  // goes through our setter.
  let current = wrapYtcfg(window.ytcfg);
  try {
    Object.defineProperty(window, 'ytcfg', {
      get: () => current,
      set: (value) => { current = wrapYtcfg(value); },
      enumerable: true,
      configurable: true,
    });
  } catch {
    // Already non-configurable (shouldn't happen at document_start); fall back
    // to sweeping at well-known lifecycle points.
  }

  sweep();
  initAppHooks();
  document.addEventListener('DOMContentLoaded', sweep, { once: true });
  window.addEventListener('load', sweep, { once: true });
})();
