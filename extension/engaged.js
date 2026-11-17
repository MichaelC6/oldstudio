/*
 * Old Studio Analytics: optional "engaged views" mode (page-world hook).
 *
 * Only registered when the user turns on "Use engaged views" in the popup.
 *
 * Studio loads its numbers from JSON calls to /youtubei/v1/... (analytics
 * uses yta_web/join and friends, the dashboard uses creator/* calls).
 * Normal views are the metric "EXTERNAL_VIEWS"; engaged views are
 * "ENGAGED_VIEWS" (views that stay past the first few seconds; Studio
 * normally only offers it in Advanced mode).
 *
 * For each of those calls that asks for EXTERNAL_VIEWS (and doesn't already
 * ask for ENGAGED_VIEWS), we:
 *   1. send it with ENGAGED_VIEWS in place of EXTERNAL_VIEWS,
 *   2. rename ENGAGED_VIEWS back to EXTERNAL_VIEWS in the reply, so every
 *      card, chart and table that shows "Views" fills in with engaged views,
 *   3. if YouTube rejects the swapped call (some cards, such as realtime,
 *      may not support engaged views), send the original call instead, so
 *      that card shows normal views rather than an error.
 *
 * Requests that already include ENGAGED_VIEWS (for example Advanced mode with
 * both metrics picked) are left alone.
 */
(() => {
  'use strict';

  if (window.__oldStudioEngagedViews) return;
  Object.defineProperty(window, '__oldStudioEngagedViews', { value: true });

  const FROM = '"EXTERNAL_VIEWS"';
  const TO = '"ENGAGED_VIEWS"';
  // Any Studio API call (youtubei) whose body asks for EXTERNAL_VIEWS is
  // swapped, except exports and saved-report edits.
  const API = /\/youtubei\/v1\/([A-Za-z_]+(?:\/[A-Za-z_]+)?)(\?|$)/;
  const SKIP = new Set(['yta_web/csv_export', 'yta_web/google_sheets_export', 'yta_web/upsert_group', 'yta_web/delete_group']);
  const TAG = '[Old Studio engaged views]';
  const log = (...args) => console.info(TAG, ...args);
  log('active on', location.pathname);

  const swapRequest = (body) =>
    typeof body === 'string' && body.includes(FROM) && !body.includes(TO)
      ? body.split(FROM).join(TO)
      : null;
  const swapResponse = (text) => text.split(TO).join(FROM);
  const urlOf = (input) => {
    try { return new URL(typeof input === 'string' ? input : input.url, location.href).href; }
    catch { return ''; }
  };
  const endpointOf = (url) => {
    const m = url.match(API);
    return m && !SKIP.has(m[1]) ? m[1] : null;
  };
  // Log each endpoint once (plus every swap), so the console shows which
  // calls carry the views numbers without flooding it.
  const seen = new Set();
  let calls = 0;
  setTimeout(() => {
    if (!calls) log('no Studio API calls seen after 8s. Studio may be sending them some other way.');
  }, 8000);
  const noteSkip = (endpoint, via, body) => {
    const key = `${endpoint}|${via}`;
    if (seen.has(key)) return;
    seen.add(key);
    log(endpoint, `(${via}) not changed:`, describe(body));
  };
  const describe = (body) =>
    typeof body !== 'string' ? `non-text body (${Object.prototype.toString.call(body)})`
      : body.includes(TO) ? 'already asks for engaged views'
      : 'no EXTERNAL_VIEWS in request';

  // JSON replies may start with an anti-XSSI prefix such as )]}'
  const parse = (text) => {
    const i = text.search(/[{[]/);
    try { return i < 0 ? null : { prefix: text.slice(0, i), json: JSON.parse(text.slice(i)) }; }
    catch { return null; }
  };
  const failedKeys = (json) =>
    ((json && json.results) || []).filter((r) => r && r.value && r.value.failure).map((r) => r.key);

  // Run the swapped call. Returns { status, statusText, headers, text } for the
  // reply Studio should see. Whole-call failures fall back to the original call.
  // For batched join calls, any node YouTube refused with engaged views is
  // re-fetched with the original body and merged in, so it shows normal views.
  const runSwapped = async (send, endpoint, original, swapped) => {
    log(endpoint, 'asks for views, trying engaged views');
    let response;
    try {
      response = await send(swapped);
    } catch (error) {
      log(endpoint, 'swapped call failed, using normal views:', String(error));
      return null;
    }
    if (!response.ok) {
      log(endpoint, `swapped call returned HTTP ${response.status}, using normal views`);
      return null;
    }
    let text = await response.text();
    const parsed = parse(text);
    const failed = failedKeys(parsed && parsed.json);
    if (failed.length) {
      try {
        const retry = await send(original);
        const fallback = parse(await retry.text());
        const byKey = new Map(((fallback && fallback.json.results) || []).map((r) => [r.key, r]));
        parsed.json.results = parsed.json.results.map((r) => (failed.includes(r.key) && byKey.has(r.key) ? byKey.get(r.key) : r));
        text = parsed.prefix + JSON.stringify(parsed.json);
        log(endpoint, `engaged views refused for ${failed.length} card(s), those show normal views:`, failed.join(', '));
      } catch (error) {
        log(endpoint, 'could not re-fetch refused cards:', String(error));
      }
    }
    const count = (text.match(/"ENGAGED_VIEWS"/g) || []).length;
    log(endpoint, `swapped to engaged views (${count} value${count === 1 ? '' : 's'} in reply)`);
    return {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      text: swapResponse(text),
    };
  };

  // ---- fetch ---------------------------------------------------------------
  const nativeFetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = urlOf(input);
    const endpoint = endpointOf(url);
    if (!endpoint) return nativeFetch.apply(this, arguments);
    calls++;

    let body = init && init.body;
    if (body == null && input instanceof Request) {
      try { body = await input.clone().text(); } catch { body = null; }
    }
    const swapped = swapRequest(body);
    if (swapped == null) {
      noteSkip(endpoint, 'fetch', body);
      return nativeFetch.apply(this, arguments);
    }

    const request = new Request(input, init);
    const send = (b) => nativeFetch.call(window, new Request(request, { body: b }));
    const result = await runSwapped(send, endpoint, body, swapped);
    if (!result) return send(body);
    return new Response(result.text, {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
    });
  };

  // ---- XMLHttpRequest ------------------------------------------------------
  // Studio's innertube client mostly uses XHR. For a matching call we run the
  // swapped request with fetch, then point the same XHR object at a blob: URL
  // holding the renamed reply, so Studio's own listeners receive it through
  // the normal XHR events. If the swapped call fails, the XHR is replayed
  // with its original URL, headers and body.
  const XHR = XMLHttpRequest.prototype;
  const nativeOpen = XHR.open;
  const nativeSend = XHR.send;
  const nativeSetHeader = XHR.setRequestHeader;
  const nativeAbort = XHR.abort;
  const state = new WeakMap();

  XHR.open = function (method, url) {
    state.set(this, {
      method: String(method),
      url: urlOf(String(url)),
      args: Array.from(arguments),
      headers: [],
      aborted: false,
    });
    return nativeOpen.apply(this, arguments);
  };

  XHR.setRequestHeader = function (name, value) {
    const s = state.get(this);
    if (s) s.headers.push([name, value]);
    return nativeSetHeader.apply(this, arguments);
  };

  XHR.abort = function () {
    const s = state.get(this);
    if (s) s.aborted = true;
    return nativeAbort.apply(this, arguments);
  };

  XHR.send = function (body) {
    const s = state.get(this);
    const endpoint = s && s.method.toUpperCase() === 'POST' ? endpointOf(s.url) : null;
    if (!endpoint) return nativeSend.apply(this, arguments);
    calls++;
    const swapped = swapRequest(body);
    if (swapped == null) {
      noteSkip(endpoint, 'xhr', body);
      return nativeSend.apply(this, arguments);
    }

    const xhr = this;
    const replay = (args, sendBody) => {
      if (s.aborted) return;
      nativeOpen.apply(xhr, args);
      if (args === s.args) for (const [n, v] of s.headers) nativeSetHeader.call(xhr, n, v);
      nativeSend.call(xhr, sendBody);
    };
    const send = (b) => nativeFetch.call(window, s.url, {
      method: 'POST',
      headers: s.headers,
      body: b,
      credentials: 'include',
    });

    runSwapped(send, endpoint, body, swapped)
      .then((result) => {
        if (!result) return replay(s.args, body);
        const blobUrl = URL.createObjectURL(new Blob([result.text], { type: 'application/json' }));
        replay(['GET', blobUrl, true], null);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      })
      .catch((error) => {
        log(endpoint, 'error, using normal views:', String(error));
        replay(s.args, body);
      });
  };

  // ---- small on-page note --------------------------------------------------
  // Labels still read "Views"; this pill makes it clear they're engaged views.
  const NOTE_ID = 'old-studio-engaged-note';
  const updateNote = () => {
    const show = /\/analytics(\/|$)/.test(location.pathname);
    let note = document.getElementById(NOTE_ID);
    if (!show) { if (note) note.remove(); return; }
    if (note || !document.body) return;
    note = document.createElement('div');
    note.id = NOTE_ID;
    note.textContent = 'Views = engaged views';
    note.title = 'Old Studio Analytics: "Use engaged views" is on. Turn it off from the toolbar button.';
    Object.assign(note.style, {
      position: 'fixed', left: '12px', bottom: '12px', zIndex: '2147483647',
      padding: '4px 10px', borderRadius: '12px', background: 'rgba(62,166,255,.18)',
      border: '1px solid rgba(62,166,255,.5)', color: '#3ea6ff',
      font: '500 12px/1.4 Roboto, Arial, sans-serif', pointerEvents: 'none',
    });
    document.body.appendChild(note);
  };
  setInterval(updateNote, 1000);
})();
