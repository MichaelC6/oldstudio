// Registers the page-world script on studio.youtube.com according to the
// popup switch, stored in chrome.storage.local:
//   enabled: classic Analytics (inject.js), default on

const COMMON = {
  matches: ['https://studio.youtube.com/*'],
  runAt: 'document_start',
  world: 'MAIN',
  allFrames: false,
  persistAcrossSessions: true,
};

const SCRIPTS = [
  { setting: 'enabled', fallback: true, script: { ...COMMON, id: 'old-studio-analytics', js: ['inject.js'] } },
];

const DEFAULTS = Object.fromEntries(SCRIPTS.map(({ setting, fallback }) => [setting, fallback]));

let queue = Promise.resolve();

// Serialize storage and registration together. Opening the popup also repairs
// a missing registration without reloading anyone's work.
function sync(change) {
  const run = async () => {
    const saved = await chrome.storage.local.get(DEFAULTS);
    const settings = { ...saved, ...change };
    const repaired = await apply(settings);
    if (change) {
      try {
        await chrome.storage.local.set(change);
      } catch (error) {
        await apply(saved);
        throw error;
      }
    }
    return { settings, repaired };
  };
  queue = queue.then(run, run);
  return queue;
}

async function apply(settings) {
  let changed = false;
  const registered = new Set(
    (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id),
  );
  // Drop registrations left over from removed options (e.g. engaged views).
  const known = new Set(SCRIPTS.map(({ script }) => script.id));
  const stale = [...registered].filter((id) => !known.has(id));
  if (stale.length) {
    await chrome.scripting.unregisterContentScripts({ ids: stale });
    await chrome.storage.local.remove('engaged');
  }
  for (const { setting, script } of SCRIPTS) {
    const on = !!settings[setting];
    if (on === registered.has(script.id)) continue;
    changed = true;
    if (on) {
      await chrome.scripting.registerContentScripts([script]);
    } else {
      await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
    }
  }
  return changed;
}

async function reloadStudioTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://studio.youtube.com/*' });
    const live = tabs.filter((tab) => !tab.discarded && Number.isInteger(tab.id) && tab.id >= 0);
    const results = await Promise.allSettled(live.map(async (tab) => chrome.tabs.reload(tab.id)));
    const reloaded = results.filter((result) => result.status === 'fulfilled').length;
    return { reloaded, reloadFailed: reloaded < live.length };
  } catch {
    return { reloaded: 0, reloadFailed: true };
  }
}

function start() {
  sync().catch(() => console.warn('Old Studio Analytics could not sync. Open the popup to retry.'));
}

chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const setting = message?.type === 'set' && Object.hasOwn(DEFAULTS, message.key);
  if (!setting && message?.type !== 'sync') return false;
  sync(setting ? { [message.key]: !!message.value } : undefined)
    .then(async (result) => ({
      ok: true, ...result, ...(setting ? await reloadStudioTabs() : {}),
    }))
    .catch(async (error) => {
      // A failed repair can leave the saved preference and Chrome out of sync.
      const response = { ok: false, error: String(error) };
      try {
        const registered = await chrome.scripting.getRegisteredContentScripts();
        response.settings = Object.fromEntries(SCRIPTS.map(({ setting, script }) =>
          [setting, registered.some((item) => item.id === script.id)],
        ));
      } catch {}
      return response;
    })
    .then(sendResponse);
  return true; // async response
});
