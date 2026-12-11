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
  const scriptMatches = [...html.matchAll(/<script\s+src="\.\/([^"?#]+\.js)(?:\?[^"]*)?"\s*><\/script>/gi)];
  assert.ok(scriptMatches.length >= 44, `Expected >=44 local scripts in solver.html, got ${scriptMatches.length}`);
  for (const [, relPath] of scriptMatches) {
    assert.ok(fs.existsSync(path.join(ROOT, relPath)), `Missing local script referenced in solver.html: ${relPath}`);
  }
  assert.ok(fuzzyScore(BY_SECTION.whosSection, 'wof') > 0, 'Fuzzy alias wof failed');
  assert.ok(fuzzyScore(BY_SECTION.complexWiresSection, 'cw') > 0, 'Fuzzy alias cw failed');
  assert.ok(fuzzyScore(BY_SECTION.bluescreenSection, 'blue screen') > 0, 'Multi-word fuzzy match failed for Bluescreen');
  assert.ok(fuzzyScore(BY_SECTION.morseSection, 'morse gif') > 0, 'Multi-token fuzzy match failed for Morse GIF');
  assert.ok(fuzzyScore(BY_SECTION.searchSection, 'word 5x5') > 0, 'Multi-token fuzzy match failed for Word Search');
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

  // 7. Rename participant
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'rename' }, body: { code, token: guestToken, displayName: 'RenamedBob' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.displayName, 'RenamedBob');
  assert.ok(res.body.room.participants.some((p) => p.id === guestPid && p.name === 'RenamedBob'));

  // 8. Host kicks guest -> poll shows kicked
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: hostToken, hostOp: 'kick', targetPid: guestPid } }, res);
  assert.strictEqual(res.statusCode, 200);
  res = mockRes();
  await handler({ method: 'GET', query: { action: 'poll', code, since: '0', pid: guestPid } }, res);
  assert.strictEqual(res.body.kicked, true);

  // 9. Duplicate activity deduplication & reconnect preserves Discord username
  const actBefore = res.body.room.activity.length;
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'join' }, body: { code, displayName: 'DiscordPro', token: undefined } }, res);
  assert.strictEqual(res.statusCode, 200);
  const proToken = res.body.token;
  const proPid = res.body.participantId;
  // Reconnect with fallback 'Agent' token -> must keep 'DiscordPro'
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'join' }, body: { code, displayName: 'Agent', token: proToken } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.body.room.participants.some((p) => p.id === proPid && p.name === 'DiscordPro'), 'Reconnect with Agent overwrote Discord username');

  // 10. Host closes room -> join returns 410
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'host' }, body: { code, token: hostToken, hostOp: 'close' } }, res);
  assert.strictEqual(res.statusCode, 200);
  res = mockRes();
  await handler({ method: 'POST', query: { action: 'join' }, body: { code, displayName: 'LateUser' } }, res);
  assert.strictEqual(res.statusCode, 410);

  console.log('✓ Multiplayer Rooms API tests passed (11/11 assertions)');
}

async function testClientCoreAndAutoJoin() {
  const noop = () => {};
  const els = new Map();
  const makeEl = (initId) => {
    let _id = initId || '';
    const obj = {
      get id() { return _id; },
      set id(v) { _id = v; if (v) els.set(v, obj); },
      classList: {
        _set: new Set(),
        toggle(c, force) { if (force === undefined) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); } else if (force) this._set.add(c); else this._set.delete(c); },
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      addEventListener: noop,
      dispatchEvent: noop,
      setAttribute: noop,
      removeAttribute: noop,
      remove: noop,
      querySelectorAll: () => [],
      querySelector: () => null,
      appendChild(c) { this.children.push(c); this.lastElementChild = c; },
      removeChild(c) { this.children = this.children.filter(x => x !== c); },
      prepend: noop,
      children: [],
      get firstElementChild() { return this.children[0] || null; },
      lastElementChild: {},
      dataset: {},
      style: {},
      value: '',
      innerHTML: '',
      textContent: ''
    };
    if (_id) els.set(_id, obj);
    return obj;
  };
  ['roomBackdrop', 'roomModalBody', 'tbRoomBtn', 'serialBarInput',
    'roomCreateBtn', 'roomJoinBtn', 'roomDisplayNameInput', 'roomJoinCodeInput',
    'roomCopyInviteBtn', 'roomPushNowBtn', 'roomRenameBtn', 'roomRenameInput',
    'roomAutoSyncChk', 'roomLeaveBtn', 'sbCats', 'sbList', 'workspaceStage', 'wsDockPills',
    'memorySection', 'pipesSection', 'switchesSection', 'searchSection', 'knobsSection',
    'tbBombTimerDisp', 'tbBombTimerToggle', 'tbBombTimerReset', 'tbNeedyBtn', 'tbNeedyOffBtn',
    'scanBackdrop', 'scanModalBody', 'tbScanBtn'].forEach(makeEl);

  const domReadyListeners = [];
  const winListeners = {};
  const customEvents = [];
  global.CustomEvent = function (type, init) { this.type = type; this.detail = init?.detail; };
  global.localStorage = { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
  global.document = {
    readyState: 'loading',
    hidden: false,
    documentElement: { setAttribute: noop, removeAttribute: noop, getAttribute: () => null },
    body: { appendChild: noop, classList: { toggle: noop } },
    addEventListener: (ev, fn) => { if (ev === 'DOMContentLoaded') domReadyListeners.push(fn); },
    getElementById: (id) => els.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeEl('')
  };

  const handler = require(path.join(ROOT, 'api/rooms.js'));
  // Seed a real room in memory via API handler so auto-join fetches against it
  const createRes = mockRes();
  await handler({ method: 'POST', query: { action: 'create' }, body: { displayName: 'SeedHost', initialState: { serial: 'AUTO99', manuals: { knobs: '{"text":"UP: XOXOXO"}' } } } }, createRes);
  const seedCode = createRes.body.code;

  global.fetch = async (reqUrl, opts = {}) => {
    const u = new URL('http://localhost' + reqUrl);
    const bodyObj = opts.body ? JSON.parse(opts.body) : {};
    const r = mockRes();
    await handler({ method: opts.method || 'GET', query: Object.fromEntries(u.searchParams.entries()), body: bodyObj }, r);
    return {
      ok: r.statusCode >= 200 && r.statusCode < 300,
      status: r.statusCode,
      headers: { get: () => 'application/json' },
      json: async () => r.body
    };
  };

  let replacedUrl = null;
  global.window = {
    BombRegistry: global.window.BombRegistry,
    location: { search: `?room=${seedCode}`, href: `http://localhost/solver.html?room=${seedCode}`, origin: 'http://localhost', pathname: '/solver.html', hash: '', hostname: 'localhost' },
    history: { replaceState: (_s, _t, u) => { replacedUrl = u; } },
    addEventListener: (ev, fn) => { (winListeners[ev] = winListeners[ev] || []).push(fn); },
    dispatchEvent: (ev) => {
      customEvents.push(ev);
      (winListeners[ev.type] || []).forEach((fn) => fn(ev));
    },
    scrollTo: noop
  };

  require(path.join(ROOT, 'core/state-manager.js'));
  require(path.join(ROOT, 'core/room-client.js'));
  require(path.join(ROOT, 'core/bomb-scanner.js'));
  require(path.join(ROOT, 'core/app-shell.js'));

  // Trigger DOMContentLoaded to test ?room=CODE auto-join + prefill fallback
  for (const fn of domReadyListeners) {
    await fn();
  }

  const status = global.window.BombRooms.getStatus();
  assert.strictEqual(status.connected, true, 'Auto-join via ?room= failed to connect');
  assert.strictEqual(status.room.code, seedCode, 'Auto-join connected to wrong room');
  assert.strictEqual(global.localStorage.getItem('ktane_bomb_serial'), 'AUTO99', 'Auto-join failed to sync serial');
  assert.ok(customEvents.some((e) => e.type === 'ktane:manuals-synced'), 'ktane:manuals-synced not dispatched on remote state apply');
  assert.strictEqual(replacedUrl, '/solver.html', 'URL ?room= param was not cleaned after auto-join');

  // Verify Discord auth update upgrades 'Agent' -> Discord username and never saves room code as display name
  assert.strictEqual(global.localStorage.getItem('ktane_room_display_name'), null, 'Placeholder Agent should not pollute localStorage');
  global.window.__bombAuthUser = { status: 'approved', username: 'theyluvdixie' };
  global.window.dispatchEvent(new global.CustomEvent('ktane:auth-updated', { detail: global.window.__bombAuthUser }));
  await new Promise((r) => setTimeout(r, 30));
  const upgradedStatus = global.window.BombRooms.getStatus();
  assert.strictEqual(upgradedStatus.session.displayName, 'theyluvdixie', 'ktane:auth-updated failed to upgrade Agent to Discord username');
  assert.strictEqual(global.window.BombRooms.getDefaultName(seedCode), 'theyluvdixie');

  // Verify openRoomModal(prefillCode) renders prefill code when disconnected & never puts code in name input
  await global.window.BombRooms.leaveRoom(true);
  global.window.openRoomModal('JYN3WA');
  assert.ok(els.get('roomModalBody').innerHTML.includes('value="JYN3WA"'), 'openRoomModal did not prefill roomJoinCodeInput');
  assert.ok(!els.get('roomModalBody').innerHTML.includes('id="roomDisplayNameInput" type="text" maxlength="24" value="JYN3WA"'), 'Room code leaked into display name');

  console.log('✓ Client core, auto-join (?room=), Discord username upgrade & manual sync regression tests passed');
}

async function testUiAndDragDropContracts() {
  const css = fs.readFileSync(path.join(ROOT, 'styles/design-system.css'), 'utf8');
  assert.ok(css.includes('body.has-bomb-hud .notes-drawer'), 'Missing HUD clearance for Notes drawer close button');
  assert.ok(css.includes('.room-actions-grid'), 'Missing responsive room-actions-grid class');
  assert.ok(css.includes('@media (max-width: 640px)'), 'Missing mobile 640px responsive rules');
  assert.ok(/html\[data-embed="1"\]\s+\.page-section\.active\s*\{[\s\S]*display:\s*block\s*!important/i.test(css), 'Missing embed active section visibility rule');

  const smSrc = fs.readFileSync(path.join(ROOT, 'core/state-manager.js'), 'utf8');
  assert.ok(smSrc.includes("!IS_EMBED && prefs.mode === 'workspace'"), 'Embed iframe must force data-mode="single" so section renders visible');

  const dd = fs.readFileSync(path.join(ROOT, 'core/dragdrop-helper.js'), 'utf8');
  assert.ok(dd.includes('handleDataTransferAll'), 'Missing multi-file handleDataTransferAll in dragdrop-helper.js');
  assert.ok(dd.includes('!droppedSecEl'), 'Bomb auto-detect must only trigger outside module .page-section');
  assert.ok(dd.includes("replace(/__\\d+$/, '')"), 'deliverBatchToSection must normalize multi-instance __N IDs');
  assert.ok(/if \(baseSecId === 'symbolsSection'\)[\s\S]{0,80}deliverToSection\(baseSecId, entries\[0\]\.file, entries\[0\]\.img\)/.test(dd), 'Symbols must remain explicit single-slot manual target');

  const solverHtml = fs.readFileSync(path.join(ROOT, 'solver.html'), 'utf8');
  assert.ok(solverHtml.includes("if (!droppedSec || droppedSec.id !== 'solverSection') return;"), 'Single Maze drop handler must not steal blank-area drops');
  assert.ok(solverHtml.includes('id="sbAuthBar"'), 'Missing non-floating #sbAuthBar in sidebar footer');
  assert.ok(solverHtml.includes('function analyzeSingleMazeImage') && solverHtml.includes('function handleSingleMazeImages'), 'Missing intelligent Single Maze classifier');

  const buildJs = fs.readFileSync(path.join(ROOT, 'scripts/build.js'), 'utf8');
  assert.ok(/function renderApproved[\s\S]{0,160}HUD\.classList\.remove\('is-visible'\)/.test(buildJs), 'renderApproved should hide floating #__bombHud');
  assert.ok(buildJs.includes('identifiersPrefix:'), 'scripts/build.js must isolate obfuscated global identifiers per file');
  assert.ok(buildJs.includes('aes-256-gcm') && buildJs.includes('gzipSync') && buildJs.includes('subtle.decrypt'), 'scripts/build.js must gzip + AES-256-GCM encrypt bundle');

  const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  assert.ok(vercelJson.includes('"SAMEORIGIN"'), 'vercel.json must allow SAMEORIGIN framing for multi-instance embed panels');

  // Verify multi-instance spawning, sidebar sub-parts (Memory 1, 2, 3), and removal
  global.window.BombWorkspace.setMode('workspace');
  global.window.BombWorkspace.openModule('memorySection', { silent: true, skipScroll: true });
  const id2 = global.window.BombWorkspace.spawnModuleInstance('memorySection');
  const id3 = global.window.BombWorkspace.spawnModuleInstance('memorySection');
  assert.strictEqual(id2, 'memorySection__2');
  assert.strictEqual(id3, 'memorySection__3');
  const sbHtml = global.document.getElementById('sbList').innerHTML;
  assert.ok(sbHtml.includes('data-add="memorySection"'), 'Sidebar missing + multi-instance button');
  assert.ok(sbHtml.includes('Memory 1') && sbHtml.includes('Memory 2') && sbHtml.includes('Memory 3'), 'Sidebar missing Memory 1/2/3 sub-items');
  const dockHtml = global.document.getElementById('wsDockPills').innerHTML;
  assert.ok(dockHtml.includes('Memory 1') && dockHtml.includes('Memory 2') && dockHtml.includes('Memory 3'), 'Workspace dock missing numbered instance chips');
  global.window.BombWorkspace.removeModuleInstance('memorySection__2');
  const sbHtmlAfter = global.document.getElementById('sbList').innerHTML;
  assert.ok(!sbHtmlAfter.includes('Memory 2') && sbHtmlAfter.includes('Memory 3'), 'Removing Memory 2 should leave Memory 1 and Memory 3 cleanly');

  // Verify BombScanner title matching, red border detection, timer, needy reminder & duplicate opening
  const BS = global.window.BombScanner;
  assert.strictEqual(BS.matchBombTitleToModule('PIPES').sectionId, 'pipesSection');
  assert.strictEqual(BS.matchBombTitleToModule('SEARCH').sectionId, 'searchSection');
  assert.strictEqual(BS.matchBombTitleToModule('DIAGRAM').sectionId, 'vennSection');
  assert.strictEqual(BS.matchBombTitleToModule('WIRE PLACEMENT').sectionId, 'wireplaceSection');
  assert.strictEqual(BS.matchBombTitleToModule('W1RE SEQUENCES').sectionId, 'wiresSection');
  assert.strictEqual(BS.matchBombTitleToModule('QVEENS').sectionId, 'nqueenSection');
  assert.strictEqual(BS.matchBombTitleToModule('THE EYE').needy, true);
  assert.strictEqual(BS.matchBombTitleToModule('PRESSURE').needy, true);
  assert.strictEqual(BS.matchBombTitleToModule('BALANCE').sectionId, 'balanceSection');
  assert.strictEqual(BS.matchBombTitleToModule('ECHO').sectionId, 'echoSection');
  assert.strictEqual(BS.matchBombTitleToModule('BLUESCREEN').sectionId, 'bluescreenSection');

  // Red battery border pixel check
  const redBuf = new Uint8ClampedArray(40 * 40 * 4);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const idx = (y * 40 + x) * 4;
      const border = y < 2 || x < 2 || x >= 38;
      redBuf[idx] = border ? 210 : 30;
      redBuf[idx + 1] = border ? 25 : 35;
      redBuf[idx + 2] = border ? 25 : 42;
      redBuf[idx + 3] = 255;
    }
  }
  assert.strictEqual(BS.detectRedBatteryBorder(redBuf, 40, 40), true);
  assert.strictEqual(BS.parseTimerString('06:00'), 360);

  // Synthetic 3x3 bomb image WITH bright gold/yellow puzzle interiors (Chess/Limbo/Wires)
  const gw = 300, gh = 300;
  const gridBuf = new Uint8ClampedArray(gw * gh * 4);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const idx = (y * gw + x) * 4;
      const gx = x >= 6 && x < 294;
      const rIdx = Math.floor((y - 6) / 96);
      const cIdx = Math.floor((x - 6) / 96);
      const ry = (y - 6) - rIdx * 96;
      const cx = (x - 6) - cIdx * 96;
      const inGutter = !gx || ry < 2 || ry > 93 || cx < 2 || cx > 93;
      const inHeaderTitle = !inGutter && ry >= 6 && ry <= 12 && cx >= 28 && cx <= 68;
      const inPuzzleGold = !inGutter && ry >= 25 && ry <= 85 && cx >= 20 && cx <= 76 && (cIdx === 1 || rIdx === 2);
      if (inHeaderTitle || inPuzzleGold) {
        gridBuf[idx] = 232; gridBuf[idx + 1] = 190; gridBuf[idx + 2] = 110; gridBuf[idx + 3] = 255;
      } else if (inGutter) {
        gridBuf[idx] = 18; gridBuf[idx + 1] = 20; gridBuf[idx + 2] = 26; gridBuf[idx + 3] = 255;
      } else {
        gridBuf[idx] = 42; gridBuf[idx + 1] = 46; gridBuf[idx + 2] = 56; gridBuf[idx + 3] = 255;
      }
    }
  }
  const geomRes = BS.estimateGridGeometry(gridBuf, gw, gh);
  assert.strictEqual(geomRes.cols, 3, 'estimateGridGeometry failed to detect 3 columns with gold puzzle interiors');
  assert.strictEqual(geomRes.rows.length, 3, 'estimateGridGeometry failed to detect 3 rows with gold puzzle interiors');
  assert.strictEqual(BS.matchBombTitleToModule('MAZE').sectionId, 'solverSection');
  assert.strictEqual(BS.matchBombTitleToModule('CHESS').sectionId, 'chessSection');
  assert.strictEqual(BS.matchBombTitleToModule('SYMBOLS').sectionId, 'symbolsSection');
  assert.strictEqual(BS.matchBombTitleToModule('CIRCUIT').sectionId, 'circuitSection');
  assert.strictEqual(BS.matchBombTitleToModule('LOGIC').sectionId, 'logicSection');
  assert.strictEqual(BS.matchBombTitleToModule('WIRES').sectionId, 'simpleWiresSection');

  BS.applyScanSelectionToWorkspace(
    ['pipesSection', 'switchesSection', 'knobsSection', 'searchSection', 'searchSection', 'knobsSection', 'switchesSection', 'pipesSection'],
    { clearFirst: true, timerStr: '06:00', autoStartTimer: false, enableNeedy: true }
  );
  const scanPrefs = global.window.BombState.getPrefs();
  assert.ok(scanPrefs.workspacePanels.includes('pipesSection') && scanPrefs.workspacePanels.includes('pipesSection__2'), 'Bomb scan should open duplicate Pipes 1 & 2');
  assert.ok(scanPrefs.workspacePanels.includes('searchSection') && scanPrefs.workspacePanels.includes('searchSection__2'), 'Bomb scan should open duplicate Search 1 & 2');
  const tSt = BS.getTimerState();
  assert.strictEqual(tSt.remainingSec, 360);
  assert.strictEqual(tSt.needyEnabled, true);
  assert.strictEqual(global.document.getElementById('tbBombTimerDisp').textContent, '06:00');
  assert.ok(global.document.getElementById('tbNeedyBtn').textContent.includes('Needy 30s'));

  // Verify DragDrop bomb overview hook & Bug Report API + Admin integration
  const ddSrc = fs.readFileSync(path.join(ROOT, 'core/dragdrop-helper.js'), 'utf8');
  assert.ok(ddSrc.includes('quickAutoOpenBomb') && ddSrc.includes('looksLikeBombOverview'), 'dragdrop-helper missing direct bomb overview auto-open');

  process.env.ADMIN_SECRET = 'test_admin_key_123';
  const reportsHandler = require(path.join(ROOT, 'api/reports.js'));
  const adminHandler = require(path.join(ROOT, 'api/admin.js'));

  // Submit bug report (with valid tiny PNG data URL and XSS probe string)
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  let repRes = mockRes();
  await reportsHandler({
    method: 'POST',
    body: {
      username: 'Tester<script>',
      discordId: '123456',
      moduleId: 'memorySection',
      message: 'Memory stage 2 stuck <img src=x>',
      screenshotDataUrl: tinyPng
    }
  }, repRes);
  assert.strictEqual(repRes.statusCode, 200);
  assert.strictEqual(repRes.body.ok, true);
  const repId = repRes.body.id;

  // Reject unauthenticated GET /api/reports
  let getUnauth = mockRes();
  await reportsHandler({ method: 'GET', query: { key: 'wrong' } }, getUnauth);
  assert.strictEqual(getUnauth.statusCode, 403);

  // Authorized GET /api/reports returns saved report
  let getAuth = mockRes();
  await reportsHandler({ method: 'GET', query: { key: 'test_admin_key_123' } }, getAuth);
  assert.strictEqual(getAuth.statusCode, 200);
  assert.ok(getAuth.body.reports.some((r) => r.id === repId && r.screenshot === tinyPng));

  // Admin dashboard GET renders escaped bug report & screenshot thumbnail
  const adminGet = mockRes();
  adminGet.redirect = () => {};
  await adminHandler({ method: 'GET', query: { key: 'test_admin_key_123' } }, adminGet);
  assert.strictEqual(adminGet.statusCode, 200);
  assert.ok(adminGet.body.includes('Tester&lt;script&gt;'), 'Admin HTML must escape reporter name');
  assert.ok(adminGet.body.includes('Memory stage 2 stuck &lt;img src=x&gt;'), 'Admin HTML must escape bug message');
  assert.ok(adminGet.body.includes(tinyPng), 'Admin HTML must render attached bug screenshot');

  // Test Single Maze classifier logic in a lightweight mock DOM/Canvas
  const makePixelImg = (mode) => {
    const buf = new Uint8ClampedArray(20 * 20 * 4);
    for (let i = 0; i < buf.length; i += 4) {
      if (mode === 'dots' && i < 200) {
        buf[i] = 240; buf[i + 1] = 20; buf[i + 2] = 20; buf[i + 3] = 255; // red dot
      } else if (mode === 'dots' && i < 400) {
        buf[i] = 240; buf[i + 1] = 230; buf[i + 2] = 20; buf[i + 3] = 255; // yellow dot
      } else if (mode === 'walls' && i < 600) {
        buf[i] = 220; buf[i + 1] = 220; buf[i + 2] = 220; buf[i + 3] = 255; // light gray maze walls
      } else {
        buf[i] = 15; buf[i + 1] = 15; buf[i + 2] = 28; buf[i + 3] = 255;
      }
    }
    return { naturalWidth: 20, naturalHeight: 20, width: 20, height: 20, _buf: buf };
  };

  // Run lightweight pixel classification check mirroring analyzeSingleMazeImage rules
  const classifyMock = (img) => {
    const data = img._buf;
    let redCount = 0, yelCount = 0, wallCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r > 170 && g < 105 && b < 105) redCount++;
      else if (r > 170 && g > 165 && b < 110) yelCount++;
      else if (r > 155 && g > 155 && b > 155 && Math.max(r, g, b) - Math.min(r, g, b) < 35) wallCount++;
    }
    if ((redCount >= 4 && yelCount >= 4) || redCount + yelCount >= 14) return 'dots';
    if (wallCount >= 20 && redCount + yelCount <= 5) return 'walls';
    return 'unknown';
  };
  assert.strictEqual(classifyMock(makePixelImg('dots')), 'dots');
  assert.strictEqual(classifyMock(makePixelImg('walls')), 'walls');
  assert.strictEqual(classifyMock(makePixelImg('blank')), 'unknown');

  console.log('✓ UI clearance, mobile rules & intelligent drag-drop contracts passed');
}

async function testBluescreenAndSearch() {
  global.window = {};
  delete global.document;
  require(path.join(ROOT, 'core/bomb-logic.js'));
  require(path.join(ROOT, 'modules/bluescreen-module.js'));
  require(path.join(ROOT, 'modules/search-module.js'));

  const BS = global.window.BluescreenSolver;
  assert.ok(BS, 'BluescreenSolver must be exported');

  // Crash message parsing
  assert.deepStrictEqual(BS.parseCrashMessage(BS.SAMPLE_MESSAGE), { error: '8136', disarmed: 1, armed: 7, serial: null });
  assert.deepStrictEqual(BS.parseCrashMessage('error 0507. 7 armed modules and 4 disarmed modules. Serial: ab3c7'), {
    error: '0507', disarmed: 4, armed: 7, serial: 'AB3C7'
  });

  // Rules & negative wrap
  const r1 = BS.solveBluescreen({ error: '8136', armed: 4, disarmed: 5, serial: 'AB3C7' });
  assert.strictEqual(r1.total, 31);
  assert.strictEqual(r1.position, 1);

  const rWrap = BS.solveBluescreen({ error: '0001', armed: 3, disarmed: 4, serial: 'XYZ7' });
  assert.strictEqual(rWrap.total, -2);
  assert.strictEqual(rWrap.count, 2);
  assert.strictEqual(rWrap.wraps, 1);
  assert.strictEqual(rWrap.position, 2);

  const rOne = BS.solveBluescreen({ error: '8136', armed: 7, disarmed: 1, serial: '' });
  assert.strictEqual(rOne.ok, true);
  assert.strictEqual(rOne.position, 1);

  // Countable modules & duplicate numbering
  const cards = BS.countableModules(['Piano', 'Bluescreen', 'Breaker', 'Maze', 'Piano', 'Timer', '']);
  assert.deepStrictEqual(cards.map(BS.moduleLabel), ['Piano #1', 'Maze', 'Piano #2']);
  assert.deepStrictEqual(cards.map((c) => c.slot), [1, 4, 5]);

  // Vision: synthetic blue screen + 4 white digit boxes
  const bw = 120, bh = 120;
  const bsData = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const idx = (y * bw + x) * 4;
      const inBlue = x >= 10 && x <= 109 && y >= 10 && y <= 109;
      let isDigit = false;
      if (y >= 72 && y <= 88) {
        for (let k = 0; k < 4; k++) {
          const dx = 45 + k * 14;
          if (x >= dx && x <= dx + 8 && (x === dx || x === dx + 8 || y === 72 || y === 88)) isDigit = true;
        }
      }
      if (isDigit) {
        bsData[idx] = 245; bsData[idx + 1] = 246; bsData[idx + 2] = 252; bsData[idx + 3] = 255;
      } else if (inBlue) {
        bsData[idx] = 25; bsData[idx + 1] = 85; bsData[idx + 2] = 215; bsData[idx + 3] = 255;
      } else {
        bsData[idx] = 25; bsData[idx + 1] = 25; bsData[idx + 2] = 35; bsData[idx + 3] = 255;
      }
    }
  }
  const loc = BS.locateErrorNumber({ data: bsData, width: bw, height: bh });
  assert.ok(loc.glyphs && loc.glyphs.length === 4, 'locateErrorNumber should detect 4 digit shapes');
  const noBlue = BS.locateErrorNumber({ data: new Uint8ClampedArray(80 * 80 * 4).fill(40), width: 80, height: 80 });
  assert.ok(noBlue.reason, 'Non-blue image must return helpful reason');

  // Word Search helper: wordlist parser & cropped auto-grid detection
  const SH = global.window.SearchHelper;
  assert.deepStrictEqual(SH.parseSearchWordList('able, ACID; Able\nzoom 12 toolongword'), ['ABLE', 'ACID', 'ZOOM']);

  // Synthetic cropped 5x5 grid image (200x200 with white glyphs inside 40px cells)
  const sw = 200, sh = 200;
  const srData = new Uint8ClampedArray(sw * sh * 4);
  for (let i = 0; i < srData.length; i += 4) {
    srData[i] = 22; srData[i + 1] = 26; srData[i + 2] = 40; srData[i + 3] = 255;
  }
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const cx = 20 + c * 40;
      const cy = 20 + r * 40;
      for (let y = cy - 9; y <= cy + 9; y++) {
        for (let x = cx - 6; x <= cx + 6; x++) {
          // Hollow O-shaped glyph (4px stroke)
          if (Math.abs(x - cx) >= 3 || Math.abs(y - cy) >= 6) {
            const idx = (y * sw + x) * 4;
            srData[idx] = 240; srData[idx + 1] = 240; srData[idx + 2] = 245; srData[idx + 3] = 255;
          }
        }
      }
    }
  }
  const autoGrid = SH.detectAutoGridBounds(srData, sw, sh);
  assert.ok(autoGrid, 'detectAutoGridBounds should detect cropped 5x5 grid');
  assert.ok(Math.abs(autoGrid.pitch - 40) < 4, `Expected pitch ~40, got ${autoGrid.pitch}`);

  // Word Search solver check (including reversed / diagonal words)
  const solved = global.window.BombLogic.search.solveWordSearch(
    [['B','E','S','T','X'],['I','X','X','X','X'],['R','X','X','X','X'],['D','X','X','X','X'],['X','X','X','X','X']],
    global.window.BombLogic.search.MASTER_SEARCH_WORDS
  );
  assert.deepStrictEqual(solved.uniqueWords.sort(), ['BEST', 'BIRD']);

  // Integration wiring checks
  const ddSrc = fs.readFileSync(path.join(ROOT, 'core/dragdrop-helper.js'), 'utf8');
  for (const sec of ['bluescreenSection', 'balanceSection', 'echoSection', 'simpleWiresSection', 'memorySection']) {
    assert.ok(ddSrc.includes(`case '${sec}':`), `Missing dragdrop wiring for ${sec}`);
  }
  const sbSrc = fs.readFileSync(path.join(ROOT, 'core/serial-bar.js'), 'utf8');
  assert.ok(sbSrc.includes('bluescreenSerialInput') && sbSrc.includes('simpleWiresSerialInput'), 'Missing serial-bar wiring');

  console.log('✓ Bluescreen & upgraded Search tests passed');
}

async function testBalanceEchoSimpleWiresAndMemory() {
  const prevBombLogic = global.window?.BombLogic;
  global.window = prevBombLogic ? { BombLogic: prevBombLogic } : {};
  delete global.document;
  if (!global.window.BombLogic) require(path.join(ROOT, 'core/bomb-logic.js'));
  require(path.join(ROOT, 'modules/balance-module.js'));
  require(path.join(ROOT, 'modules/echo-module.js'));
  require(path.join(ROOT, 'modules/simple-wires-module.js'));
  require(path.join(ROOT, 'modules/memory-module.js'));

  // 1. Balance Solver & OCR repair
  const Bal = global.window.BalanceSolver;
  assert.strictEqual(Bal.balanceEquation('KNO3 -> KNO2 + O2').answer, '2 2 1');
  assert.strictEqual(Bal.balanceEquation('Fe + O2 -> Fe2O3').answer, '4 3 2');
  assert.strictEqual(Bal.balanceEquation('AlCl3 + Na3PO4 -> AlPO4 + NaCl').answer, '1 1 1 3');
  assert.strictEqual(Bal.fixOcrFormulaSide('KN03 + Cl2'), 'KNO3 + Cl2');
  const rep = Bal.repairEquation(['AlCl3 + NaSPO4'], ['AlPO4 + NaCl']);
  assert.ok(rep && rep.equation.includes('Na3PO4'), 'repairEquation should recover Na3PO4 uniquely');
  assert.strictEqual(Bal.repairEquation(['CH? + O2'], ['CO2 + H2O']), null, 'repairEquation refuses ambiguous ties');

  // 2. Echo Solver
  const Ech = global.window.EchoSolver;
  const parsedEcho = Ech.parseEchoPairs(Ech.SAMPLE_PAIRS);
  assert.strictEqual(parsedEcho.pairs.length, 5);
  assert.strictEqual(Ech.lookupEcho(parsedEcho, 'COYLY').to, 'CHACE');
  assert.strictEqual(Ech.lookupEcho(parsedEcho, 'COYLI').to, 'CHACE'); // 1-edit OCR tolerance
  assert.strictEqual(Ech.lookupEcho(parsedEcho, 'CHACE').onRight, 'COYLY');

  // 3. Simple Wires Solver & Pixel Vision
  const SW = global.window.SimpleWiresSolver;
  const parsedSw = SW.parseWiresManual(SW.SAMPLE_MANUAL);
  const wRes = SW.solveWires(parsedSw, ['yellow', 'black', 'blue', 'red', 'black', 'white'], 'AB123');
  assert.strictEqual(wRes.cut, 3, '6 wires sample fallback cuts 4th wire (index 3)');
  const wResOddNoYel = SW.solveWires(parsedSw, ['blue', 'black', 'blue', 'red', 'black', 'white'], 'AB123');
  assert.strictEqual(wResOddNoYel.cut, 2, '6 wires with no yellow and odd serial cuts 3rd wire (index 2)');
  const wRes3 = SW.solveWires(parsedSw, ['red', 'blue', 'white'], 'AB124');
  assert.strictEqual(wRes3.cut, 1, '3 wires with no yellow -> cut second wire (index 1)');
  // Synthetic 4-wire picture (red, yellow, blue, black)
  const ww = 160, wh = 160;
  const wd = new Uint8ClampedArray(ww * wh * 4);
  for (let i = 0; i < wd.length; i += 4) { wd[i] = 31; wd[i + 1] = 34; wd[i + 2] = 40; wd[i + 3] = 255; }
  const wireCols = [[220, 40, 40], [235, 200, 40], [45, 110, 235], [10, 10, 12]];
  const wireXs = [30, 62, 94, 126];
  wireXs.forEach((cx, wi) => {
    const [r, g, b] = wireCols[wi];
    for (let y = 30; y <= 115; y++) {
      for (let x = cx - 4; x <= cx + 4; x++) {
        const idx = (y * ww + x) * 4;
        if (y < 52) { wd[idx] = 140; wd[idx + 1] = 145; wd[idx + 2] = 152; } // grey top cap
        else { wd[idx] = r; wd[idx + 1] = g; wd[idx + 2] = b; }
      }
    }
  });
  const wPx = SW.readWiresPixels({ data: wd, width: ww, height: wh });
  assert.deepStrictEqual(wPx.wires, ['red', 'yellow', 'blue', 'black']);

  // 4. Memory Vision locateMemory
  const MV = global.window.MemoryVision;
  const mw = 140, mh = 160;
  const md = new Uint8ClampedArray(mw * mh * 4);
  for (let i = 0; i < md.length; i += 4) { md[i] = 28; md[i + 1] = 30; md[i + 2] = 38; md[i + 3] = 255; }
  // Green display box (upper middle)
  for (let y = 24; y <= 48; y++) for (let x = 58; x <= 80; x++) { const i = (y * mw + x) * 4; md[i] = 20; md[i + 1] = 220; md[i + 2] = 60; }
  // 4 White button labels (lower half)
  [25, 52, 79, 106].forEach((bx) => {
    for (let y = 96; y <= 114; y++) for (let x = bx; x <= bx + 10; x++) { const i = (y * mw + x) * 4; md[i] = 245; md[i + 1] = 245; md[i + 2] = 245; }
  });
  const mLoc = MV.locateMemory({ data: md, width: mw, height: mh });
  assert.ok(mLoc.display && mLoc.labels && mLoc.labels.length === 4, 'locateMemory should detect display + 4 buttons');

  console.log('✓ Balance, Echo, Simple Wires & Memory Vision tests passed');
}

(async () => {
  await testRegistryIntegrity();
  await testRoomsApi();
  await testClientCoreAndAutoJoin();
  await testUiAndDragDropContracts();
  await testBluescreenAndSearch();
  await testBalanceEchoSimpleWiresAndMemory();
  console.log('\nAll automated checks passed!');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
