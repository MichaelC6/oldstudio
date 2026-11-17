// Safari build. Safari reliably honors the MAIN world only for scripts
// registered at runtime (Safari 16.4+), so the hook is registered here too.
// The static manifest entry is a fallback; inject.js guards against running twice.
const api = globalThis.browser ?? globalThis.chrome;
const SCRIPT = {
  id: 'old-studio-analytics',
  matches: ['https://studio.youtube.com/*'],
  js: ['inject.js'],
  runAt: 'document_start',
  world: 'MAIN',
  allFrames: false,
};

async function register() {
  try { await api.scripting.unregisterContentScripts({ ids: [SCRIPT.id] }); } catch {}
  try { await api.scripting.registerContentScripts([SCRIPT]); }
  catch (e) { console.warn('Old Studio Analytics: registerContentScripts failed', e); }
}

api.runtime.onInstalled.addListener(register);
api.runtime.onStartup.addListener(register);

// Toolbar button opens Studio analytics.
api.action.onClicked.addListener(() => {
  api.tabs.create({ url: 'https://studio.youtube.com/' });
});
