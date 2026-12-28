# Old Studio Analytics

A Chrome extension that brings back the classic **YouTube Studio Analytics** pages in place of the new "Insights" hub.

## How it works

When the toolbar switch is on, Chrome runs `inject.js` in Studio's main page at `document_start`. It disables the Insights flags and changes the page's local copy of `analyticsHubEligible`. Your channel settings on YouTube stay the same.

Studio's router opens the classic Analytics pages, including the video Overview, Reach, Engagement, Audience and Revenue tabs where available. Studio renders the charts using your live data.

Studio can reject a classic layout request with HTTP 400 `FAILED_PRECONDITION`. For channels enrolled in Insights, the extension starts with Studio's own `yta_web/join` service for layouts. Chart requests start with Studio's usual `get_cards` service.

Version 2.3 remembers a working route for each kind of request after a successful fallback. That choice stays in page memory and is scoped to the channel or owner. Every request still uses the current report settings. The extension never stores chart data. If a chart response is incomplete, Studio can show its usual **Retry** button.

Analytics pages load the module immediately. On other Studio pages, the extension waits until you point at or focus an Analytics link, or until the page has had time to load and the browser is idle.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**
2. Click **Load unpacked** and select the `extension/` folder
3. Reload any open `studio.youtube.com` tabs

The **Classic Analytics** switch in the toolbar popup is on by default. Changing it reloads open Studio tabs, so save any edits first. Discarded tabs pick up the change when you reopen them.

To update an unpacked copy, click **Reload** on the extension in `chrome://extensions` and refresh Studio.

## If it stops working

If Insights returns, open the toolbar popup. It checks whether Chrome has registered the script and repairs a missing registration without reloading your tabs. If it reports a repair, refresh Studio.

If a chart fails, try **Retry**. For persistent errors, open DevTools → Network, filter for `yta_web`, and refresh. Check the status of `join`, `get_screen` and `get_cards`. Share only the endpoint name, HTTP code and error status. Saved pages and full request logs can contain private account information.

## Optional startup experiment

Parallel channel loading is off by default. It asks Studio to start loading channel details while the Analytics module downloads. It only runs on direct visits to the active channel's Analytics page. Changes to Studio's data requirements could cause extra requests.

To try it for one Studio tab, open channel Analytics and run the following in that tab's DevTools console.

```js
sessionStorage.setItem('oldStudioParallel', '1')
location.reload()
```

Check that the report appears and compare the number of `get_creator_channels` requests with the default. Close the tab to end the experiment, or turn it off immediately with the following commands.

```js
sessionStorage.removeItem('oldStudioParallel')
location.reload()
```

## Development

Run `node --test tests/*.test.cjs` for the offline regression tests. Build the Chrome upload ZIP with `./scripts/package.sh`.
