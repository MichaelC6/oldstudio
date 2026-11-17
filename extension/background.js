// Registers the page-world scripts on studio.youtube.com according to the
// popup switches, stored in chrome.storage.local:
//   enabled: classic Analytics (inject.js), default on
//   engaged: use engaged views (engaged.js), default off

const COMMON = {
  matches: ['https://studio.youtube.com/*'],
  runAt: 'document_start',
  world: 'MAIN',
  allFrames: false,
  persistAcrossSessions: true,
};

const SCRIPTS = [
  { setting: 'enabled', fallback: true, script: { ...COMMON, id: 'old-studio-analytics', js: ['inject.js'] } },
  { setting: 'engaged', fallback: false, script: { ...COMMON, id: 'old-studio-engaged-views', js: ['engaged.js'] } },
];

const DEFAULTS = Object.fromEntries(SCRIPTS.map(({ setting, fallback }) => [setting, fallback]));

let queue = Promise.resolve();

// Serialize so overlapping events never double-register the same id.
function sync() {
  queue = queue.then(apply, apply);
  return queue;
}

async function apply() {
  const settings = await chrome.storage.local.get(DEFAULTS);
  const registered = new Set(
    (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id),
  );
  for (const { setting, script } of SCRIPTS) {
    const on = !!settings[setting];
    if (on && !registered.has(script.id)) {
      await chrome.scripting.registerContentScripts([script]);
    } else if (!on && registered.has(script.id)) {
      await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
    }
  }
  return settings;
}

async function reloadStudioTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://studio.youtube.com/*' });
  await Promise.all(tabs.map((tab) => chrome.tabs.reload(tab.id)));
  return tabs.length;
}

chrome.runtime.onInstalled.addListener(() => { sync(); });
chrome.runtime.onStartup.addListener(() => { sync(); });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'set' || !(message.key in DEFAULTS)) return false;
  chrome.storage.local.set({ [message.key]: !!message.value })
    .then(sync)
    .then(async (settings) => ({ ok: true, settings, reloaded: await reloadStudioTabs() }))
    .catch((error) => ({ ok: false, error: String(error) }))
    .then(sendResponse);
  return true; // async response
});
