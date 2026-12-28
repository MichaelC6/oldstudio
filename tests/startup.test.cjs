const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const inject = new vm.Script(fs.readFileSync(path.join(__dirname, '../extension/inject.js'), 'utf8'));
const analytics = '/channel/current/analytics/tab-overview';
const origin = 'https://studio.youtube.com';

// Run Studio's definition, controller attachment and idle work independently.
async function boot({ pathname = analytics, late = false, disabled = '', parallel = false,
  cached = false, owner = '', loading = false, fail = false, split = false } = {}) {
  let time = 0, subscriptions = 0, nextId = 0;
  const timers = new Map(), idle = new Map(), listeners = new Map();
  const loads = [], fetches = [];
  const on = (name, fn) => listeners.set(name, fn);
  const off = (name) => listeners.delete(name);
  const element = {};
  const exports = {};
  if (!split) exports.analytics = class { getScreen() {} getCards() {} join() {} };
  const controller = {
    currentContentOwnerId: owner, entityCache: {},
    channelFetcher: {
      get: () => cached ? { status: 'SUCCESS' } : null,
      fetch(id, fields, options) {
        fetches.push({ id, fields, options });
        if (fail) throw new Error('fetch unavailable');
        return Promise.resolve();
      },
    },
    moduleLoader: {
      loadModule(name, priority) {
        loads.push([name, priority]);
        return Promise.resolve('loaded');
      },
    },
    __store: {
      getState: () => ({ loadingStatus: false }),
      subscribe() { subscriptions++; },
    },
  };
  const attach = () => { element.inst = controller; };
  if (!late) attach();
  const page = vm.createContext({
    Date: { now: () => time },
    location: { pathname, origin }, localStorage: { getItem: () => disabled },
    sessionStorage: { getItem: () => parallel ? '1' : null },
    ytcfg: { get: (key) => key === 'CHANNEL_ID' ? 'current' : undefined },
    customElements: {
      whenDefined: (tag) => tag === 'ytcp-app' ? Promise.resolve(class App {}) : new Promise(() => {}),
    },
    setTimeout(fn, ms) { timers.set(++nextId, { fn, ms }); return nextId; },
    clearTimeout: (id) => timers.delete(id),
    requestIdleCallback(fn) { idle.set(++nextId, fn); return nextId; },
    cancelIdleCallback: (id) => idle.delete(id),
    document: {
      readyState: loading ? 'loading' : 'complete',
      querySelector: (tag) => tag === 'ytcp-app' ? element : null,
      addEventListener: on, removeEventListener: off,
    },
    addEventListener: on, removeEventListener: off, default_cs: exports,
  });
  page.window = page;
  inject.runInContext(page);
  await Promise.resolve();
  function tick() {
    const [id, { fn, ms }] = timers.entries().next().value;
    timers.delete(id);
    time += ms;
    fn();
  }
  function signal(name, pathname, urlOrigin = origin) {
    listeners.get(name)?.({ target: { closest: () => ({ origin: urlOrigin, pathname }) } });
  }
  return { controller, exports, loads, fetches, attach, tick, signal, timers, idle,
    subscriptions: () => subscriptions, elapsed: () => time };
}

test('Analytics pages start loading immediately and only once', async () => {
  for (const pathname of [analytics, '/video/123/analytics', '/playlist/abc/analytics/tab-overview']) {
    const app = await boot({ pathname });
    assert.deepEqual(app.loads, [['analytics', 'BACKGROUND']]);
    assert.equal(app.subscriptions(), 1);
    assert.equal(app.timers.size, 0);
    assert.equal(app.fetches.length, 0);
  }
});

test('waits for the controller even after load, and stops waiting for absent dependencies', async () => {
  const app = await boot({ late: true });
  app.tick();
  assert.equal(app.loads.length, 0);
  app.attach();
  app.tick();
  assert.equal(app.loads.length, 1);
  assert.equal(app.subscriptions(), 1);
  assert.equal(app.timers.size, 0);
  const missing = await boot({ late: true });
  for (let i = 0; i < 40 && missing.timers.size; i++) missing.tick();
  assert.equal(missing.timers.size, 0);
  assert.ok(missing.elapsed() <= 10500);
});

test('unrelated pages wait for load and idle, or a same-origin Analytics link', async () => {
  for (const event of ['pointerover', 'focusin', 'idle']) {
    const app = await boot({ pathname: '/channel/current', loading: true });
    app.signal('focusin', '/channel/current/comments');
    app.signal('pointerover', analytics, 'https://example.org');
    assert.equal(app.loads.length, 0);
    assert.equal(app.timers.size, 0);
    app.signal('load');
    app.tick();
    assert.equal(app.loads.length, 0);
    assert.equal(app.idle.size, 1);
    if (event === 'idle') app.idle.values().next().value();
    else app.signal(event, analytics);
    app.signal('focusin', analytics);
    assert.deepEqual(app.loads, [['analytics', 'BACKGROUND']]);
    assert.equal(app.idle.size, 0);
  }
});

test('a native module load wins the race with idle and hooks split builds before the caller runs', async () => {
  for (const disabled of ['', 'nopreload']) {
    const app = await boot({ pathname: '/channel/current/comments', disabled, split: true });
    const loader = app.controller.moduleLoader;
    assert.equal(await loader.loadModule('other', 'FOREGROUND'), 'loaded');
    const calls = [];
    class Analytics {
      getScreen() { calls.push('screen'); throw { error: { code: 400, status: 'FAILED_PRECONDITION' } }; }
      getCards() {}
      join() { calls.push('join'); return { results: [{ key: 'GET_SCREEN', value: { getScreen: screen } }] }; }
    }
    const desktopState = { tabId: 'ANALYTICS_TAB_ID_OVERVIEW' };
    const screen = { layout: { desktopLayout: { tabs: [desktopState] } } };
    const ready = loader.loadModule('analytics', 'FOREGROUND');
    app.exports.newExport = Analytics;
    await ready.then((result) => {
      assert.equal(result, 'loaded');
      return new Analytics().getScreen({ screenConfig: { entity: { channelId: 'current' } }, desktopState });
    });
    app.signal('pointerover', analytics);
    app.tick();
    assert.deepEqual(calls, ['screen', 'join']);
    assert.equal(app.timers.size, 0);
    assert.deepEqual(app.loads, [['other', 'FOREGROUND'], ['analytics', 'FOREGROUND']]);
  }
});

test('finds a service exported after module completion without loading the module again', async () => {
  const app = await boot({ split: true });
  await Promise.resolve();
  class Service { getScreen() {} getCards() {} join() {} }
  const original = Service.prototype.getScreen;
  app.exports.late = Service;
  app.tick();
  assert.notEqual(Service.prototype.getScreen, original);
  assert.equal(app.loads.length, 1);
  assert.equal(app.subscriptions(), 1);
  assert.equal(app.timers.size, 0);
});

test('parallel metadata is opt-in, only for uncached matching channels, and never blocks the module', async () => {
  for (const options of [{ cached: true }, { owner: 'owner' }, { disabled: 'nopreload' },
    { pathname: '/channel/other/analytics' }, { pathname: '/video/abc/analytics' }]) {
    const app = await boot({ parallel: true, ...options });
    assert.equal(app.fetches.length, 0);
  }
  for (const fail of [true, false]) {
    const app = await boot({ parallel: true, fail });
    assert.equal(app.fetches.length, 1);
    const [{ id, fields, options }] = app.fetches;
    assert.equal(id, 'current');
    assert.equal(fields.mask.settings.coreSettings.featureCountry, true);
    assert.equal(options.freshnessRequirement, 'CACHED_DATA');
    assert.equal(options.fetchingType, 'BACKGROUND');
    assert.equal(options.isPrefetch, undefined);
    assert.equal(app.loads.length, 1);
  }
});
