# Old Studio Analytics

A Chrome extension that brings back the classic **YouTube Studio Analytics** pages in place of the new "Insights" hub.

## How it works

The new Insights hub and the classic Analytics pages are in the same Studio build. A server-sent experiment flag decides which one you get:

```
WebFEAllStudioByChannel__enable_analytics_hub_web: true   -> Insights hub
```

This extension registers `inject.js` to run before Studio's own scripts (`world: "MAIN"`, `runAt: "document_start"`) whenever the popup toggle is on. It sets that flag, plus the artist and playlist versions, to `false` in `ytcfg`. Studio then works as it did before the rollout:

- Channel nav item reads **Analytics** again, not **Insights**
- `/analytics/hub_*` URLs are redirected by Studio's own router to `/analytics/tab-overview/...`
- Per-video analytics have the Overview / Reach / Engagement / Audience / Revenue tabs, with typical-performance ranges, retention key moments, and Advanced mode

YouTube's own code renders everything, with your live data. The extension never replaces the UI. It only changes which version Studio picks.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**
2. Click **Load unpacked** and select the `extension/` folder
3. Reload any open `studio.youtube.com` tabs

Click the toolbar icon to open the menu. Flipping a switch reloads open Studio tabs right away.

- **Classic Analytics** (default on): classic Analytics pages instead of the Insights hub. Studio can only show one design per page load, so you can't have both menus at once.
- **Use engaged views** (default off): Analytics "Views" show engaged views instead.

## Engaged views (optional)

Studio's normal views metric is `EXTERNAL_VIEWS`. Engaged views (`ENGAGED_VIEWS`) only count plays that last past the first few seconds, and Studio normally only offers them in Advanced mode. YouTube now counts a view from the first frame, so normal views run well above engaged views.

When the switch is on, `background.js` also registers `engaged.js` in the page. For any Studio API call (`/youtubei/v1/...`, sent by `fetch` or `XMLHttpRequest`) that asks for `EXTERNAL_VIEWS`, except exports and saved-report edits, it:

1. Sends the call with `ENGAGED_VIEWS` in place of `EXTERNAL_VIEWS`.
2. Renames `ENGAGED_VIEWS` back to `EXTERNAL_VIEWS` in the reply, so every "Views" card, chart and table shows engaged views.
3. Sends the original call if YouTube rejects the swapped one. In batched `join` calls, only the cards YouTube refused are re-fetched with normal views.

Every step is logged to the DevTools console with the prefix `[Old Studio engaged views]`.

Calls that already ask for `ENGAGED_VIEWS` (Advanced mode with both metrics picked) aren't changed. Labels still say "Views", so a small "Views = engaged views" note shows in the corner of Analytics pages. The Content list, the Dashboard and YouTube's public view counts use other systems and still show normal views.

## If it stops working

YouTube may eventually delete the classic analytics code, or rename the flag. To check:

1. In Studio, open DevTools and run `ytcfg.get('EXPERIMENT_FLAGS')`
2. Search the output for keys containing `analytics_hub`
3. Add any new ones to `FORCED_FLAGS` in `extension/inject.js`
