const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = (name) =>
  new vm.Script(fs.readFileSync(path.join(__dirname, '../extension', name + '.js'), 'utf8'));
const worker = script('background');
const popup = script('popup');
const scriptId = 'old-studio-analytics';

function extension({ enabled = true, registered = enabled, tabs = [] } = {}) {
  const state = { enabled, registered, reloads: [], registrations: 0 };
  let receive, startup;
  const chrome = {
    storage: { local: {
      get: async () => ({ enabled: state.enabled }),
      set: async (settings) => {
        if (state.storageError) throw new Error('Could not save');
        state.enabled = settings.enabled;
      },
    } },
    scripting: {
      getRegisteredContentScripts: async () => state.registered ? [{ id: scriptId }] : [],
      registerContentScripts: async ([script]) => {
        if (state.registrationError) throw new Error('Registration unavailable');
        assert.equal(script.id, scriptId);
        assert.equal(script.runAt, 'document_start');
        assert.equal(script.world, 'MAIN');
        assert.equal(state.registered, false);
        state.registered = true;
        state.registrations++;
      },
      unregisterContentScripts: async () => { state.registered = false; },
    },
    tabs: {
      query: async () => {
        if (state.queryError) throw new Error('Unavailable');
        return tabs;
      },
      reload: async (id) => {
        state.reloads.push(id);
        if (id === 11) throw new Error('Tab closed');
      },
    },
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener(fn) { startup = fn; } },
      onMessage: { addListener(fn) { receive = fn; } },
      sendMessage: (msg) => new Promise((resolve) => {
        if (!receive(msg, {}, resolve)) resolve(undefined);
      }),
    },
  };
  worker.runInNewContext({ chrome });
  const open = async () => {
    const input = { disabled: true, addEventListener(name, handler) { this.change = handler; } };
    const status = {}, label = {};
    const document = {
      getElementById: () => status,
      querySelector: (selector) => selector.startsWith('input') ? input : label,
    };
    popup.runInNewContext({ chrome, document });
    await new Promise(setImmediate);
    assert.equal(input.disabled, false);
    const toggle = async () => {
      input.checked = !input.checked;
      await input.change();
      assert.equal(input.disabled, false);
    };
    return { input, toggle, status, label };
  };
  return { state, open, startup, send: chrome.runtime.sendMessage };
}

test('a closed tab cannot reverse the switch, discarded tabs stay asleep', async () => {
  const { state, open } = extension({ tabs: [{ id: 10 }, { id: 11 }, { id: 12, discarded: true }, {}] });
  const { input, toggle, status, label } = await open();
  await toggle();
  assert.equal(state.enabled, false);
  assert.equal(state.registered, false);
  assert.equal(input.checked, false);
  assert.match(label.textContent, /^Off/);
  assert.match(status.textContent, /Setting saved/);
  assert.deepEqual(state.reloads, [10, 11]);
});

test('opening the popup repairs a missing or stale registration without reloading tabs', async () => {
  for (const enabled of [true, false]) {
    const { state, open } = extension({ enabled, registered: !enabled, tabs: [{ id: 1 }] });
    const { input, status } = await open();
    assert.equal(input.checked, enabled);
    assert.equal(state.registered, enabled);
    assert.match(status.textContent, /repaired/);
    assert.equal((await open()).status.textContent, '');
    assert.deepEqual(state.reloads, []);
  }
});

test('failed registration and failed storage writes preserve the previous state', async () => {
  for (const failure of ['registrationError', 'storageError']) {
    const { state, open } = extension({ enabled: false, tabs: [{ id: 1 }] });
    const { input, toggle, status } = await open();
    state[failure] = true;
    await toggle();
    assert.equal(input.checked, false);
    assert.equal(state.enabled, false);
    assert.equal(state.registered, false);
    assert.equal(status.className, 'error');
    assert.deepEqual(state.reloads, []);
    state[failure] = false;
    await toggle();
    assert.equal(input.checked, true);
    assert.equal(state.registered, true);
    assert.equal(state.enabled, true);
    assert.match(status.textContent, /Reloaded 1 Studio tab\./);
  }
});

test('failed registration repair reports effective state and retries on the next open', async () => {
  const { state, open } = extension({ registered: false });
  state.registrationError = true;
  const first = await open();
  assert.equal(first.input.checked, false);
  assert.equal(first.status.className, 'error');
  assert.equal(state.enabled, true);
  state.registrationError = false;
  assert.equal((await open()).input.checked, true);
  assert.equal(state.registered, true);
});

test('startup and simultaneous popups only register once, even when tab queries fail', async () => {
  const { state, startup, open, send } = extension({ registered: false });
  startup();
  const [first, second] = await Promise.all([open(), open()]);
  assert.ok(first.input.checked && second.input.checked);
  assert.equal(state.registrations, 1);
  state.queryError = true;
  await first.toggle();
  assert.equal(state.enabled, false);
  assert.equal(state.registered, false);
  assert.equal(first.input.checked, false);
  assert.match(first.status.textContent, /Setting saved/);
  assert.equal(await send({ type: 'set', key: 'toString', value: true }), undefined);
});
