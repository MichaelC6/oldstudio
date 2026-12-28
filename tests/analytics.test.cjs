const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(fs.readFileSync(path.join(__dirname, '../extension/inject.js'), 'utf8'));
const tabId = 'ANALYTICS_TAB_ID_OVERVIEW';
const screen = { layout: { desktopLayout: { tabs: [{ tabId }] } }, cards: [] };
const rejected = { error: { code: 400, status: 'FAILED_PRECONDITION' } };
const request = {
  screenConfig: { entity: { channelId: 'current' }, currency: 'USD', timeZoneOffsetSecs: -18000 },
  desktopState: { tabId },
  fetchingType: 'FETCHING_TYPE_FOREGROUND',
  enabledExperiments: ['example'],
  experimentFlags: [{ key: 'example', value: { boolValue: true } }],
};

// Load the packaged script in a fresh page world. No captured Studio data or network.
async function studio({ channel = 'current', direct, join, lateChannel = false,
  load = 'overview', prefetchKey } = {}) {
  const calls = [];
  class Analytics {
    getScreen(body) { calls.push('screen'); return direct(body); }
    getCards(body) { calls.push('cards'); return direct(body); }
    join(body) { calls.push('join'); return join(body); }
  }
  const exports = { unrelated: class { getScreen() {} } };
  if (load !== 'split') exports.arbitraryName = Analytics;
  let finishPreload;
  const app = {
    moduleLoader: {
      loadModule() {
        return new Promise((resolve) => { finishPreload = resolve; });
      },
    },
  };
  const page = vm.createContext({
    location: { pathname: '/channel/current/analytics/tab-overview' },
    addEventListener() {},
    document: { readyState: 'complete', addEventListener() {}, querySelector: () => app },
    customElements: {
      whenDefined(tag) {
        const defined = load === 'overview' ? 'yta-overview-app' : 'ytcp-app';
        return tag === defined ? Promise.resolve() : new Promise(() => {});
      },
    },
    default_cs: exports,
  });
  page.window = page;
  script.runInContext(page);
  const config = lateChannel ? {} : { CHANNEL_ID: 'current' };
  page.ytcfg = { d: () => config, get: (key) => config[key] };
  const cfg = page.ytcfg.d();
  cfg.EXPERIMENT_FLAGS = { WebFEAllStudioByChannel__enable_analytics_hub_tabs_web: true };
  const features = { analyticsHubEligible: { status: 'CREATOR_FEATURE_STATUS_ENABLED' } };
  cfg.CHUNKED_PREFETCH_DATA = [{ key: prefetchKey, data: Promise.resolve({ channelId: channel, features }) }];
  await cfg.CHUNKED_PREFETCH_DATA[0].data;
  if (lateChannel) cfg.CHANNEL_ID = 'current';
  if (load === 'split') {
    exports.lateExport = Analytics;
    finishPreload();
    await Promise.resolve();
  }
  assert.equal(features.analyticsHubEligible.status, 'CREATOR_FEATURE_STATUS_DISABLED');
  assert.equal(cfg.EXPERIMENT_FLAGS.WebFEAllStudioByChannel__enable_analytics_hub_tabs_web, false);
  return { service: new Analytics(), calls, config };
}

const joined = (key, value) => ({ results: [{ key, value }] });

for (const entity of [
  { channelId: 'current' }, { videoId: 'video' }, { playlistId: 'list' }, { artistId: 'artist' },
]) {
  test(`eligible ${Object.keys(entity)[0]} loads the requested layout in one call`, async () => {
    const body = { ...request, screenConfig: { ...request.screenConfig, entity, timePeriod: 'period' } };
    const { service, calls } = await studio({
      join({ nodes, connectors }) {
        assert.equal(nodes.length, 1);
        assert.equal(connectors.length, 0);
        const read = nodes[0].value.getScreen;
        assert.equal(read.screenConfig, body.screenConfig);
        assert.equal(read.desktopState, body.desktopState);
        assert.equal(read.fetchingType, body.fetchingType);
        assert.equal('enabledExperiments' in read || 'experimentFlags' in read, false);
        return joined('GET_SCREEN', { getScreen: screen });
      },
    });
    assert.equal(await service.getScreen(body), screen);
    assert.deepEqual(calls, ['join']);
    assert.deepEqual(body.enabledExperiments, ['example']);
  });
}

for (const load of ['core', 'split']) {
  test(`hooks the ${load} service before overview and handles late channel configuration`, async () => {
    const { service, calls } = await studio({
      load, lateChannel: true, join: () => joined('GET_SCREEN', { getScreen: screen }),
    });
    assert.equal(await service.getScreen(request), screen);
    assert.deepEqual(calls, ['join']);
  });
}

test('unrelated channel eligibility and non-Analytics requests leave direct reads alone', async () => {
  const { service, calls } = await studio({ channel: 'other', direct: async (body) => body });
  assert.equal(await service.getScreen(request), request);
  const other = { screenConfig: request.screenConfig, desktopState: { tabId: 'OTHER' } };
  assert.equal(await service.getScreen(other), other);
  assert.deepEqual(calls, ['screen', 'screen']);
  const otherChannel = { ...request, screenConfig: { entity: { channelId: 'other' } } };
  assert.equal(await service.getScreen(otherChannel), otherChannel);
  assert.deepEqual(calls, ['screen', 'screen', 'screen']);
});

test('without the active channel flag only a failed precondition switches transports', async () => {
  const invalid = { error: { code: 400, status: 'INVALID_ARGUMENT' } };
  let error = invalid;
  const { service, calls } = await studio({
    channel: 'other',
    direct: async () => { throw error; },
    join: () => joined('GET_SCREEN', { getScreen: screen }),
  });
  await assert.rejects(service.getScreen(request), (reason) => reason === invalid);
  assert.deepEqual(calls, ['screen']);
  error = rejected;
  assert.equal(await service.getScreen(request), screen);
  assert.deepEqual(calls, ['screen', 'screen', 'join']);
});

test('a successful direct card read never dispatches a join', async () => {
  const config = { tableCardConfig: { dimension: 'VIDEO' } };
  const response = { cards: [{ config, isHidden: true }] };
  const { service, calls } = await studio({ direct: async () => response });
  const body = { screenConfig: request.screenConfig, cardConfigs: [config], sreDebugId: tabId };
  assert.equal(await service.getCards(body), response);
  assert.deepEqual(calls, ['cards']);
});

test('card reads without a debug ID recover and preserve card selection', async () => {
  const body = { screenConfig: request.screenConfig, cardConfigs: [{ tableCardConfig: {} }] };
  const response = { cards: [{ config: body.cardConfigs[0] }] };
  const { service, calls } = await studio({
    direct: async () => { throw rejected; },
    join({ nodes }) {
      assert.equal(nodes[0].value.getCards.cardConfigs, body.cardConfigs);
      return joined('GET_CARDS', { getCards: response });
    },
  });
  assert.equal(await service.getCards(body), response);
  assert.deepEqual(calls, ['cards', 'join']);
});

test('an unsupported join falls back once and preserves direct errors in either order', async () => {
  for (const code of [400, 404]) {
    const join = async () => { throw { error: { code } }; };
    const first = await studio({ join, direct: async () => screen });
    assert.equal(await first.service.getScreen(request), screen);
    assert.deepEqual(first.calls, ['join', 'screen']);
    const second = await studio({ join, channel: 'other', direct: async () => { throw rejected; } });
    await assert.rejects(second.service.getScreen(request), (error) => error === rejected);
    assert.deepEqual(second.calls, ['screen', 'join']);
  }
});

test('incorrect nodes, failed nodes and missing tabs return to Studio exactly once', async () => {
  for (const response of [
    joined('OTHER', { getScreen: screen }),
    joined('GET_SCREEN', { failure: {}, getScreen: screen }),
    joined('GET_SCREEN', { getScreen: { layout: { desktopLayout: { tabs: [{ tabId: 'OTHER' }] } } } }),
  ]) {
    const { service, calls } = await studio({
      join: () => response,
      direct: async () => { throw rejected; },
    });
    await assert.rejects(service.getScreen(request), (error) => error === rejected);
    assert.deepEqual(calls, ['join', 'screen']);
  }
});

test('auth errors and rate limits never trigger a second request', async () => {
  for (const code of [401, 403, 429, 500, 503]) {
    const failure = { error: { code } };
    const fail = async () => { throw failure; };
    const { service, calls } = await studio({ direct: fail, join: fail });
    await assert.rejects(service.getScreen(request), (error) => error === failure);
    await assert.rejects(service.getCards({ ...request, cardConfigs: [{}] }), (error) => error === failure);
    assert.deepEqual(calls, ['join', 'cards']);
  }
});

const table = { tableCardConfig: { dimension: 'VIDEO', metrics: ['EXTERNAL_VIEWS'] } };
const metric = { keyMetricCardConfig: { metrics: ['WATCH_TIME'] } };
const cardsRequest = { screenConfig: request.screenConfig, cardConfigs: [table] };
const cards = { cards: [{ config: table, isHidden: true }] };

test('learns both directions only after a verified fallback and keeps reads fresh', async () => {
  let supportsJoin = true;
  const { service, calls } = await studio({
    channel: 'other',
    direct() {
      if (supportsJoin) throw rejected;
      return screen;
    },
    join({ nodes }) {
      if (!supportsJoin) throw { error: { code: 404 } };
      return joined('GET_SCREEN', { getScreen: {
        ...screen, period: nodes[0].value.getScreen.screenConfig.timePeriod,
      } });
    },
  });
  const next = { ...request, screenConfig: { ...request.screenConfig, timePeriod: 'week' } };
  await service.getScreen(request);
  assert.equal((await service.getScreen(next)).period, 'week');
  assert.deepEqual(calls, ['screen', 'join', 'join']);
  supportsJoin = false;
  await service.getScreen(request);
  await service.getScreen(request);
  assert.deepEqual(calls.slice(3), ['join', 'screen', 'screen']);
  supportsJoin = true;
  await service.getScreen(request);
  await service.getScreen(next);
  assert.deepEqual(calls.slice(6), ['screen', 'join', 'join']);
});

test('a working direct layout overrides eligibility, but a single missing tab does not', async () => {
  let unsupported = false;
  const { service, calls } = await studio({
    join() {
      if (unsupported) throw { error: { code: 400 } };
      return joined('GET_SCREEN', { getScreen: { layout: { desktopLayout: { tabs: [] } } } });
    },
    direct: () => screen,
  });
  await service.getScreen(request);
  unsupported = true;
  await service.getScreen(request);
  await service.getScreen(request);
  assert.deepEqual(calls, ['join', 'screen', 'join', 'screen', 'screen']);
});

test('learns card routes independently of screens, services, channels and owners', async () => {
  const { service, calls, config } = await studio({
    channel: 'other',
    direct(body) {
      if (body.cardConfigs) throw rejected;
      return screen;
    },
    join: () => joined('GET_CARDS', { getCards: cards }),
  });
  const video = { ...cardsRequest, screenConfig: { entity: { videoId: 'a' } } };
  await service.getCards(cardsRequest);
  await service.getCards(video);
  await service.getScreen(request);
  await new service.constructor().getCards(video);
  assert.deepEqual(calls, ['cards', 'join', 'join', 'screen', 'cards', 'join']);
  config.CHANNEL_ID = 'another';
  await service.getCards(video);
  await service.getCards(video);
  for (const contentOwnerId of ['first', 'second']) {
    await service.getCards({ ...cardsRequest, screenConfig: { entity: { contentOwnerId } } });
  }
  assert.deepEqual(calls.slice(6), ['cards', 'join', 'join', 'cards', 'join', 'cards', 'join']);
});

test('a missing channel ID can use the matching channel prefetch key only', async () => {
  for (const [channel, type, expected] of [
    [null, 'CreatorChannelData', 'join'], ['other', 'CreatorChannelData', 'screen'],
    [null, 'CreatorVideoData', 'screen'],
  ]) {
    const { service, calls } = await studio({
      channel, prefetchKey: { prefetch_type: type, entity_id: 'current' },
      direct: () => screen, join: () => joined('GET_SCREEN', { getScreen: screen }),
    });
    await service.getScreen(request);
    assert.deepEqual(calls, [expected]);
  }
});

test('checks coverage by config, allowing reordered properties, duplicates, hidden and extra cards', async () => {
  const reordered = { tableCardConfig: { metrics: ['EXTERNAL_VIEWS'], dimension: 'VIDEO' } };
  const response = { cards: [{ config: metric }, { config: reordered, isHidden: true }] };
  const { service, calls } = await studio({ direct: () => response });
  assert.equal(await service.getCards({ ...cardsRequest, cardConfigs: [table, table] }), response);
  assert.deepEqual(calls, ['cards']);
});

for (const throughJoin of [false, true]) {
  test(`incomplete ${throughJoin ? 'joined' : 'direct'} chart batches allow Retry without looping or learning`, async () => {
    const body = { ...cardsRequest, cardConfigs: [table, metric] };
    for (const incomplete of [{}, { cards: [] }, cards, { cards: [null, { config: {} }] }]) {
      let response = incomplete;
      const { service, calls } = await studio({
        direct() { if (throughJoin) throw rejected; return response; },
        join: () => joined('GET_CARDS', { getCards: response }),
      });
      await assert.rejects(service.getCards(body), /incomplete Analytics chart/);
      response = { cards: [{ config: metric }, ...cards.cards] };
      assert.equal(await service.getCards(body), response);
      assert.deepEqual(calls, throughJoin ? ['cards', 'join', 'cards', 'join'] : ['cards', 'cards']);
    }
  });
}

test('join node access and quota errors never issue a direct fallback', async () => {
  for (const failure of [{ code: 403 }, { code: 429 }, { status: 'PERMISSION_DENIED' }]) {
    const { service, calls } = await studio({ join: () => joined('GET_SCREEN', { failure }) });
    await assert.rejects(service.getScreen(request), (error) => error.error === failure);
    assert.deepEqual(calls, ['join']);
  }
});
