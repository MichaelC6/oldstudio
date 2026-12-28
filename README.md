# Old Studio Analytics

[![Follow @Toasted_6 on X](https://img.shields.io/badge/Follow_on_X-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/Toasted_6)
[![Buy me a coffee](https://img.shields.io/badge/Buy_me_a_coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/toasted_6)

A Chrome extension that brings back the classic **YouTube Studio Analytics** pages in place of the new "Insights" hub.

This is an unofficial project. It is not affiliated with or endorsed by YouTube or Google.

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

## Privacy

The extension runs only on `studio.youtube.com`. It has no server, analytics or tracking, and it never sends your data to the developer or third parties. Reports load through Studio's own services. The only thing it saves is your switch setting, in Chrome's local extension storage.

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

The Safari port in `safari/` is unfinished.

Never commit saved Studio pages or full request logs, or attach them to an issue. They contain session tokens and channel data. `.gitignore` blocks saved `.html` pages and their `_files` folders.

## License

[MIT](LICENSE). The loading-bar animation comes from Polymer's `paper-progress` and keeps its BSD license. See [THIRD_PARTY_NOTICES.txt](extension/THIRD_PARTY_NOTICES.txt).

YouTube and YouTube Studio are trademarks of Google LLC.
