/*
 * Old Studio Analytics: optional "engaged views" mode (page-world hook).
 *
 * Only registered when the user turns on "Use engaged views" in the popup.
 *
 * Studio's analytics pages load their numbers from JSON calls to
 * /youtubei/v1/yta_web/{get_cards,join,get_screen,get_video_snapshot_data}.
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
  const ENDPOINT = /\/youtubei\/v1\/yta_web\/(get_cards|join|get_screen|get_video_snapshot_data)(\?|$)/;

  const swapRequest = (body) =>
    typeof body === 'string' && body.includes(FROM) && !body.includes(TO)
      ? body.split(FROM).join(TO)
      : null;
  const swapResponse = (text) => text.split(TO).join(FROM);
  const urlOf = (input) => {
    try { return new URL(typeof input === 'string' ? input : input.url, location.href).href; }
    catch { return ''; }
  };

  // ---- fetch ---------------------------------------------------------------
  const nativeFetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = urlOf(input);
    if (!ENDPOINT.test(url)) return nativeFetch.apply(this, arguments);

    let body = init && init.body;
    if (body == null && input instanceof Request) {
      try { body = await input.clone().text(); } catch { body = null; }
    }
    const swapped = swapRequest(body);
    if (swapped == null) return nativeFetch.apply(this, arguments);

    const request = new Request(input, init);
    try {
      const response = await nativeFetch.call(this, new Request(request, { body: swapped }));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = swapResponse(await response.text());
      return new Response(text, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } catch {
      return nativeFetch.call(this, new Request(request, { body }));
    }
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
    const swapped = s && s.method.toUpperCase() === 'POST' && ENDPOINT.test(s.url) ? swapRequest(body) : null;
    if (swapped == null) return nativeSend.apply(this, arguments);

    const xhr = this;
    const replay = (args, sendBody) => {
      if (s.aborted) return;
      nativeOpen.apply(xhr, args);
      if (args === s.args) for (const [n, v] of s.headers) nativeSetHeader.call(xhr, n, v);
      nativeSend.call(xhr, sendBody);
    };

    nativeFetch(s.url, {
      method: 'POST',
      headers: s.headers,
      body: swapped,
      credentials: 'include',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = swapResponse(await response.text());
        const blobUrl = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        replay(['GET', blobUrl, true], null);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      })
      .catch(() => replay(s.args, body));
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
