const DEFAULTS = { enabled: true };
const LABELS = {
  enabled: ['On: classic Analytics pages', 'Off: new Insights hub'],
};

const status = document.getElementById('status');
const toggles = Object.fromEntries(
  Object.keys(DEFAULTS).map((key) => [key, document.querySelector(`input[data-key="${key}"]`)]),
);

function render(key, on) {
  toggles[key].checked = on;
  document.querySelector(`[data-mode="${key}"]`).textContent = LABELS[key][on ? 0 : 1];
}

function setDisabled(disabled) {
  for (const input of Object.values(toggles)) input.disabled = disabled;
}

function renderSettings(settings) {
  for (const key of Object.keys(DEFAULTS)) render(key, !!settings[key]);
}

async function sync(message) {
  setDisabled(true);
  status.className = '';
  status.textContent = '';
  let result;
  try {
    result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || 'Chrome did not respond.');
    renderSettings(result.settings);
    if (message.type === 'sync') {
      if (result.repaired) status.textContent = 'Extension repaired. Refresh open Studio tabs to apply.';
      return;
    }
    if (result.reloadFailed) {
      status.textContent = 'Setting saved. Refresh any Studio tabs that didn’t reload.';
    } else {
      status.textContent = result.reloaded
        ? `Reloaded ${result.reloaded} Studio tab${result.reloaded === 1 ? '' : 's'}.`
        : 'Applies next time you open YouTube Studio.';
    }
  } catch (error) {
    try {
      renderSettings(result?.settings || await chrome.storage.local.get(DEFAULTS));
    } catch {
      for (const key of Object.keys(DEFAULTS)) {
        document.querySelector(`[data-mode="${key}"]`).textContent = 'Status unavailable';
      }
    }
    status.className = 'error';
    status.textContent = `Couldn’t sync the switch. ${error.message}`;
  } finally {
    setDisabled(false);
  }
}

sync({ type: 'sync' });

for (const [key, input] of Object.entries(toggles)) {
  input.addEventListener('change', () => {
    render(key, input.checked);
    return sync({ type: 'set', key, value: input.checked });
  });
}
