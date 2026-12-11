/**
 * Automated Verification Suite for Bomb 2.0
 * Tests:
 *  1. Modules Registry <-> solver.html section IDs & init functions integrity
 *  2. Multiplayer Rooms API (create, join, auth validation, sync, host lock/kick/close)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.body = obj; return this; },
    send(txt) { this.body = txt; return this; }
  };
  return res;
}

async function testRegistryIntegrity() {
  global.window = {};
  require(path.join(ROOT, 'core/modules-registry.js'));
  const { MODULES, BY_SECTION, fuzzyScore } = global.window.BombRegistry;
  assert.ok(MODULES.length >= 32, `Expected >=32 registry entries, got ${MODULES.length}`);

  const html = fs.readFileSync(path.join(ROOT, 'solver.html'), 'utf8');
  for (const mod of MODULES) {
    assert.ok(
      html.includes(`id="${mod.sectionId}"`),
      `Missing section #${mod.sectionId} in solver.html for ${mod.name}`
    );
  }
  assert.ok(fuzzyScore(BY_SECTION.whosSection, 'wof') > 0, 'Fuzzy alias wof failed');
  assert.ok(fuzzyScore(BY_SECTION.complexWiresSection, 'cw') > 0, 'Fuzzy alias cw failed');
  console.log(`✓ Registry integrity passed (${MODULES.length} sections verified in solver.html)`);
}

async function testRoomsApi() {
  const handler = require(path.join(ROOT, 'api/rooms.js'));

  // 1. Create room
  let res = mockRes();
  await handler({ method: 'POST', query: { action: 'create' }, body: { displayName: 'HostAlice', initialState: { serial: 'A1B2C3' } } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.ok, true);
  const { code, participantId: hostPid, token: hostToken } = res.body;
  assert.ok(code && code.length === 6);

  // 2. Join room as guest
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'join' }, body: { code, displayName: 'GuestBob' } }, res);
  assert.strictEqual(res.statusCode, 200);
  const { participantId: guestPid, token: guestToken } = res.body;
  assert.strictEqual(res.body.room.participants.length, 2);

  // 3. Unauthorized sync rejected
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'sync' }, body: { code, token: 'bad.token', patch: { serial: 'HACK' } } }, res);
  assert.strictEqual(res.statusCode, 401);

  // 4. Guest syncs shared manual & serial
  res = mockRes();
  await handler({
    method: 'POST',
    query: { action: 'sync' },
    body: {
      code,
      token: guestToken,
      patch: { serial: 'E1ZQGHV1', manuals: { knobs: '{"text":"UP: OOOOXX"}' }, ignoredBadKey: 'nope' }
    }
  }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.room.state.serial, 'E1ZQGHV1');
  assert.ok(res.body.room.state.manuals.knobs.includes('OOOOXX'));
  assert.strictEqual(res.body.room.state.manuals.ignoredBadKey, undefined);

  // 5. Guest cannot perform host actions
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: guestToken, hostOp: 'lock' } }, res);
  assert.strictEqual(res.statusCode, 403);

  // 6. Host locks edits -> guest sync blocked
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: hostToken, hostOp: 'lock' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.room.locked, true);

  res = mockRes();
  await handler({ method: 'POST', query: { action: 'sync' }, body: { code, token: guestToken, patch: { serial: 'ZZZ999' } } }, res);
  assert.strictEqual(res.statusCode, 403);

  // 7. Host kicks guest -> poll shows kicked
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: hostToken, hostOp: 'kick', targetPid: guestPid } }, res);
  assert.strictEqual(res.statusCode, 200);
  res = mockRes();
  await handler({ method: 'GET', query: { action: 'poll', code, since: '0', pid: guestPid } }, res);
  assert.strictEqual(res.body.kicked, true);

  // 8. Host closes room -> join returns 410
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: hostToken, hostOp: 'close' } }, res);
  assert.strictEqual(res.statusCode, 200);
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'join' }, body: { code, displayName: 'LateUser' } }, res);
  assert.strictEqual(res.statusCode, 410);

  console.log('✓ Multiplayer Rooms API tests passed (8/8 assertions)');
}

async function testClientCoreAndBuild() {
  // Verify core scripts evaluate cleanly in a minimal DOM mock
  const noop = () => {};
  const fakeEl = () => ({
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    addEventListener: noop,
    querySelectorAll: () => [],
    style: {},
    value: ''
  });
  global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
  global.document = {
    readyState: 'loading',
    documentElement: { setAttribute: noop, removeAttribute: noop, getAttribute: () => null },
    body: { appendChild: noop, classList: { toggle: noop } },
    addEventListener: noop,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: fakeEl
  };
  global.window = {
    BombRegistry: global.window.BombRegistry,
    location: { search: '', origin: 'http://localhost', pathname: '/solver.html' },
    addEventListener: noop,
    scrollTo: noop
  };

  require(path.join(ROOT, 'core/state-manager.js'));
  assert.ok(global.window.BombState && global.window.BombUI, 'BombState / BombUI missing');
  global.window.BombState.updatePrefs({ theme: 'light', density: 'compact', mode: 'workspace' });
  assert.strictEqual(global.window.BombState.getPrefs().theme, 'light');
  assert.strictEqual(global.window.BombState.getPrefs().mode, 'workspace');
  global.window.BombState.resetPrefs();
  assert.strictEqual(global.window.BombState.getPrefs().theme, 'dark');

  require(path.join(ROOT, 'core/room-client.js'));
  assert.ok(global.window.BombRooms && typeof global.window.BombRooms.createRoom === 'function', 'BombRooms missing');

  require(path.join(ROOT, 'core/app-shell.js'));
  assert.ok(global.window.BombWorkspace && typeof global.window.BombWorkspace.openModule === 'function', 'BombWorkspace missing');

  console.log('✓ Core client modules (State, Rooms, Workspace) verified');
}

(async () => {
  await testRegistryIntegrity();
  await testRoomsApi();
  await testClientCoreAndBuild();
  console.log('\nAll automated checks passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
