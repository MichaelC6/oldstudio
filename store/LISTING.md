# Chrome Web Store submission

Upload `dist/old-studio-analytics-2.3.zip` (rebuild with `./scripts/package.sh`).

## Store listing tab

**Name:** Old Studio Analytics

**Summary** (from manifest, 85/132 chars):
Restores the classic YouTube Studio Analytics pages in place of the new Insights hub.

**Category:** Productivity → Tools (or "Developer Tools")

**Language:** English

**Description:**

> Prefer the old YouTube Studio Analytics? This extension brings it back.
>
> YouTube Studio recently replaced its Analytics section with a new "Insights" hub. Old Studio Analytics switches Studio back to the classic Analytics pages:
>
> • "Analytics" in the left navigation instead of "Insights"
> • Per-video Overview, Reach, Engagement, Audience and Revenue tabs
> • Typical-performance ranges, "What's going on?" explanations and retention key moments
> • Advanced mode with the full report builder
>
> How it works: the classic pages are still in YouTube Studio. The extension tells Studio to use them instead of the new hub. Everything you see is YouTube's own interface with your own live data. Nothing is rebuilt or faked.
>
> The extension runs only on studio.youtube.com and uses Studio’s own services to load your reports. It remembers your switch setting locally and never sends your data to the developer or third parties.
>
> Switch between classic Analytics and the new Insights hub from the toolbar button. Save any edits before switching because open Studio tabs reload automatically.
>
> Not affiliated with or endorsed by YouTube or Google.

**Graphic assets:**
- Store icon 128×128: `extension/icons/icon128.png`
- Small promo tile 440×280: `store/promo-small-440x280.png`
- Screenshots, 1280×800 24-bit PNG: `store/screenshots/1-old-studio-design.png`, `store/screenshots/2-insights-to-analytics.png` (no stats; source: `store/screenshots/mock.html`)

## Privacy practices tab

**Single purpose:**
> Restores the classic YouTube Studio Analytics interface on studio.youtube.com instead of the new Insights hub.

**Host permission justification (`https://studio.youtube.com/*`):**
> The extension runs only on studio.youtube.com. It runs before Studio starts so it can select classic Analytics in the page's local configuration. It uses Studio's own Analytics service to load the classic layout and cards. It reloads open Studio tabs when the user flips the switch.

**`scripting` justification:**
> Used to register and unregister the extension's bundled script on studio.youtube.com when the user turns classic Analytics on or off from the toolbar popup. No code is fetched remotely; only the packaged inject.js is registered.

**`storage` justification:**
> Stores one on/off setting (classic Analytics) locally, so the user's choice from the toolbar popup is remembered. No personal data is stored.

**Are you using remote code?** No. All code is in the package. No eval, no externally loaded scripts.

**Data usage:** check **none** of the data categories. Then certify all three:
- I do not sell or transfer user data to third parties…
- I do not use or transfer user data for purposes unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** not required if no data is collected. If the form asks anyway, publish a one-line policy at a public URL (for example a GitHub Gist) and link it: "Old Studio Analytics does not collect, store, or transmit any user data." The repo itself is private, so don't link it.

## Distribution tab

Visibility: **Public**, or **Unlisted** if you only want to share it by link.
