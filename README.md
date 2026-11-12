# Old Studio Analytics

A Chrome extension that brings back the classic **YouTube Studio Analytics** pages in place of the new "Insights" hub.

## How it works

The new Insights hub and the classic Analytics pages are in the same Studio build. A server-sent experiment flag decides which one you get:

```
WebFEAllStudioByChannel__enable_analytics_hub_web: true   -> Insights hub
```

This extension runs before Studio's own scripts (`world: "MAIN"`, `run_at: "document_start"`). It sets that flag, plus the artist and playlist versions, to `false` in `ytcfg`. Studio then works as it did before the rollout:

- Channel nav item reads **Analytics** again, not **Insights**
- `/analytics/hub_*` URLs are redirected by Studio's own router to `/analytics/tab-overview/...`
- Per-video analytics have the Overview / Reach / Engagement / Audience / Revenue tabs, with typical-performance ranges, retention key moments, and Advanced mode

YouTube's own code renders everything, with your live data. The extension never replaces the UI. It only changes which version Studio picks.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**
2. Click **Load unpacked** and select the `extension/` folder
3. Reload any open `studio.youtube.com` tabs

To switch back to Insights, turn the extension off in `chrome://extensions` and reload Studio.

## If it stops working

YouTube may eventually delete the classic analytics code, or rename the flag. To check:

1. In Studio, open DevTools and run `ytcfg.get('EXPERIMENT_FLAGS')`
2. Search the output for keys containing `analytics_hub`
3. Add any new ones to `FORCED_FLAGS` in `extension/inject.js`
