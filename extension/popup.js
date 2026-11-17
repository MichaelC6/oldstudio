const DEFAULTS = { enabled: true, engaged: false };
const LABELS = {
  enabled: ['On: classic Analytics pages', 'Off: new Insights hub'],
  engaged: ['On: Analytics "Views" show engaged views', 'Off: normal views'],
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

chrome.storage.local.get(DEFAULTS).then((settings) => {
  for (const key of Object.keys(DEFAULTS)) render(key, !!settings[key]);
  setDisabled(false);
});

for (const [key, input] of Object.entries(toggles)) {
  input.addEventListener('change', async () => {
    const value = input.checked;
    setDisabled(true);
    status.className = '';
    render(key, value);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'set', key, value });
      if (!result?.ok) throw new Error(result?.error || 'Unknown error');
      status.textContent = result.reloaded
        ? `Reloaded ${result.reloaded} Studio tab${result.reloaded === 1 ? '' : 's'}.`
        : 'Applies next time you open YouTube Studio.';
    } catch (error) {
      render(key, !value);
      status.className = 'error';
      status.textContent = `Couldn't switch: ${error.message}`;
    } finally {
      setDisabled(false);
    }
  });
}
