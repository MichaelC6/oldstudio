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
  document.addEventListener('DOMContentLoaded', sweep, { once: true });
  window.addEventListener('load', sweep, { once: true });
})();
