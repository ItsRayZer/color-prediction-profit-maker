/**
 * fix_round_round31_observer_road.test.js — Round 31 (owner order 2026-11-22)
 *
 * Two display bugs from the 18 Nov computer test, both diagnosed with
 * the real code (repro: analysis/repro_round31_observer_gap.mjs):
 *
 * 1. Observer card showed cold-big-20 at n=0 while the leaderboard
 *    showed 7W/4L. Root cause: the Observer top-5 reads the bridge
 *    store (governed record), which on a fresh tab is empty for
 *    minutes — the deep backfill walks the full catalog at ~2.7s a
 *    round (~14 min for 300 rounds) — while the leaderboard already
 *    shows the native session record within seconds. The card now
 *    falls back to the native session map for a model with NO
 *    bridge-store record yet, labelled "session". The governed record
 *    always wins when it exists; selection/bench/blacklist untouched.
 *    A second, structural hole fed the same gap: the bridge's
 *    no-pendingPicks fallback scored walk-forward entries on the
 *    10-round live list, which can never score a model that needs 20
 *    prior rounds (cold-big-20). It now scores on the same 24-round
 *    merged window the picks path uses.
 *
 * 2. Sequential Prediction Road listed W/L beads but the inspector
 *    strip below read "Period -- : Pred -- Actual: -- --". Root cause:
 *    selectSequenceBead only ever ran on a bead tap — nothing filled
 *    the strip on load or on render. The road now auto-selects the
 *    latest settled bead until the user taps one. A latent second bug
 *    rode the same function: its list filter (aiCorrect only) differed
 *    from the road's (aiTarget required, paused excluded), so a tap
 *    index could land on another round. Both lists now share the
 *    road's filter, and the handler reads the exact list rendered.
 *
 * PINS:
 *  1. Session fallback helpers: parse (never throws), name-then-id
 *     lookup, empty map -> null, session row labelled "session",
 *     bridge record always wins when present.
 *  2. Bridge fallback uses the merged 24-round window: cold-big-20
 *     fires for the settled round on 24 rounds, never on the 10-round
 *     live list.
 *  3. Road: first render auto-selects the latest bead (detail filled
 *     with no tap); a user tap sticks across re-renders and new rounds;
 *     a round with aiCorrect set but aiTarget null is never selectable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const arenaSrc = fs.readFileSync(new URL('../algorithms/arena_models.js', import.meta.url), 'utf8');
const mobileSrc = fs.readFileSync(new URL('../mobile.js', import.meta.url), 'utf8');
const bridgeSrc = fs.readFileSync(new URL('../systems/orb-bridge.js', import.meta.url), 'utf8');

const {
  readSessionModelMap,
  sessionStatsForModel,
  observerFollowRowStats,
  walkForwardEntries
} = await import('../systems/orb-bridge.js');

function loadArena() {
  const sandbox = { window: {}, self: {}, console };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(arenaSrc, sandbox);
  return sandbox;
}

function sliceFn(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s + 1);
  assert.ok(s !== -1 && e !== -1 && e > s, `markers not found: ${startMarker} .. ${endMarker}`);
  return src.slice(s, e);
}

// Rounds with explicit size fields matching the number derivation.
function mkRounds(nums, startPeriod = 100) {
  return nums.map((n, i) => ({
    period: '202611151000' + String(startPeriod + i),
    number: n,
    size: n >= 5 ? 'BIG' : 'SMALL',
    color: n % 2 === 1 ? 'GREEN' : 'RED'
  }));
}

const COLD = { id: 'cold-big-20', predType: 'SIZE', streak: 0, dopamine: 0.5, lossPain: 0 };

// ---- 1. Session fallback helpers ----

test('session fallback: map parses, never throws, name-then-id lookup', () => {
  const store = { getItem: k => (k === 'quant_user_model_stats_30s' ? JSON.stringify({
    'Cold Big 20': { wins: 7, losses: 4, totalEvaluated: 11, streak: 2 },
    'other-id': { wins: 1, losses: 1, totalEvaluated: 2, streak: 0 }
  }) : null) };
  const map = readSessionModelMap(store, '30s');
  assert.equal(map['Cold Big 20'].wins, 7, 'map must parse');
  const byName = sessionStatsForModel(map, { id: 'cold-big-20', name: 'Cold Big 20' });
  assert.deepEqual(byName, { wins: 7, losses: 4, totalEvaluated: 11, winRate: 7 / 11, streak: 2 }, 'name lookup wins');
  const byId = sessionStatsForModel(map, { id: 'other-id', name: 'Other Model' });
  assert.equal(byId.totalEvaluated, 2, 'id lookup is the fallback when the name misses');
  assert.equal(sessionStatsForModel(map, { id: 'nope', name: 'Nope' }), null, 'missing model -> null');
  assert.equal(sessionStatsForModel({}, { id: 'cold-big-20', name: 'Cold Big 20' }), null, 'empty map -> null');
  assert.deepEqual(readSessionModelMap(null, '30s'), {}, 'null storage -> {}');
  assert.deepEqual(readSessionModelMap({ getItem: () => '{broken' }, '30s'), {}, 'corrupt JSON -> {}');
  assert.deepEqual(readSessionModelMap({ getItem: () => null }, '30s'), {}, 'missing key -> {}');
  const zero = sessionStatsForModel({ 'Cold Big 20': { wins: 0, losses: 0 } }, { id: 'cold-big-20', name: 'Cold Big 20' });
  assert.equal(zero, null, '0W/0L session record is not a record');
});

test('session fallback: row text — bridge wins, else session labelled, else n=0', () => {
  const bridge = { id: 'cold-big-20', last100Wilson: 0.55, last100N: 12, fullWilson: 0.5, totalEvaluated: 12, streak: 1 };
  assert.ok(observerFollowRowStats(bridge, { wins: 7, losses: 4, totalEvaluated: 11, winRate: 7 / 11, streak: 2 }).includes('last-100 55.0% (n=12)'), 'bridge record renders the bridge line');
  assert.ok(!observerFollowRowStats(bridge, { wins: 7, losses: 4, totalEvaluated: 11, winRate: 7 / 11, streak: 2 }).includes('session'), 'bridge record never carries the session label');
  const noBridge = { id: 'cold-big-20', last100Wilson: null, last100N: 0, fullWilson: null, totalEvaluated: 0, streak: 0 };
  const sessionLine = observerFollowRowStats(noBridge, { wins: 7, losses: 4, totalEvaluated: 11, winRate: 7 / 11, streak: 2 });
  assert.ok(sessionLine.includes('session 7W/4L'), 'no bridge record + session record shows the session line');
  assert.ok(sessionLine.includes('WR 63.6%'), 'session line shows the session win rate');
  const neither = observerFollowRowStats(noBridge, null);
  assert.ok(neither.includes('(n=0)'), 'no record anywhere still reads n=0, never invented');
});

test('session fallback: Observer card wires the fallback (source pin)', () => {
  assert.ok(bridgeSrc.includes('const sessionMap = readSessionModelMap(safeStorage(), tf);'), 'renderObserverSection must read the session map once per render');
  assert.ok(bridgeSrc.includes('observerFollowRowStats(m, sessionStatsForModel(sessionMap, m))'), 'top-5 rows must render through the fallback-aware formatter');
});

// ---- 2. Bridge fallback window ----

test('bridge fallback: 24-round merged window scores cold-big-20, 10-round live list cannot', () => {
  const { generateModelNextPrediction: gen, evaluatePredictionCorrectness: ev } = loadArena();
  // Last 20 before the settled round are cold: 7 BIG of 20 (0.35).
  const cold20 = [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1, 2, 5, 6, 7, 8, 9, 0, 1];
  const merged24 = mkRounds([5, 6, 7, 8, ...cold20], 100); // 24 prior rounds
  const settled = mkRounds([7], 124)[0]; // the round being settled: BIG
  const full = [...merged24, settled];
  const entries24 = walkForwardEntries([COLD], full, full.length - 1, gen, ev, null, 'backfill');
  assert.equal(entries24.length, 1, '24-round window must fire cold-big-20 for the settled round');
  assert.equal(entries24[0].correct, true, 'BIG pick wins on 7');
  const live10 = full.slice(-10);
  const entries10 = walkForwardEntries([COLD], live10, live10.length - 1, gen, ev, null, 'backfill');
  assert.equal(entries10.length, 0, '10-round live list must never fire cold-big-20 (window < 20)');
});

test('bridge fallback: fallback path uses predictionHistory (source pin)', () => {
  assert.ok(bridgeSrc.includes('const ph = predictionHistory(tf);'), 'fallback must build the merged window');
  assert.ok(bridgeSrc.includes('const phIdx = ph.findIndex(r => r && String(r.period) === String(latestPeriod));'), 'fallback must evaluate the settled round inside that window');
});

// ---- 3. Sequential road inspector ----

function loadRoad() {
  const fnSrc = sliceFn(mobileSrc, 'let seqRoadSettled = [];', 'function renderNeuralMatrix');
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', className: '' });
    return elements.get(id);
  };
  const sandbox = {
    MobileState: { timeframe: '30s', historyByTf: { '30s': [] } },
    $: id => el(id),
    setText: (id, val) => { el(id).textContent = val; },
    shortPeriodStr: p => (p === null || p === undefined ? '' : String(p).slice(-4)),
    console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fnSrc, sandbox);
  return { sandbox, el };
}

function roadRows() {
  // 4 settled rounds the road shows, plus a decoy: aiCorrect set but
  // aiTarget null (never a real prediction — must never be selectable).
  const rows = [
    { period: '20261118000000460', number: 7, size: 'BIG', aiTarget: 'BIG', aiCorrect: true },
    { period: '20261118000000461', number: 2, size: 'SMALL', aiTarget: 'BIG', aiCorrect: false },
    { period: '20261118000000462', number: 8, size: 'BIG', aiTarget: 'BIG', aiCorrect: true },
    { period: '20261118000000463', number: 9, size: 'BIG', aiTarget: 'BIG', aiCorrect: true }
  ];
  const decoy = { period: '20261118000000461', number: 2, size: 'SMALL', aiTarget: null, aiCorrect: false };
  return { rows, decoy };
}

test('road: first render auto-selects the latest bead (no tap needed)', () => {
  const { sandbox, el } = loadRoad();
  const { rows } = roadRows();
  sandbox.MobileState.historyByTf['30s'] = rows;
  sandbox.renderSequentialRoad(rows);
  assert.equal(el('detailPeriod').textContent, '0463', 'detail must show the latest period');
  assert.equal(el('detailPred').textContent, 'BIG', 'detail must show the latest pick');
  assert.equal(el('detailActual').textContent, '9 (BIG)', 'detail must show the latest actual');
  assert.equal(el('detailResultBadge').textContent, 'WIN', 'detail badge must show WIN for the latest round');
});

test('road: a user tap sticks across re-renders and new rounds', () => {
  const { sandbox, el } = loadRoad();
  const { rows } = roadRows();
  sandbox.MobileState.historyByTf['30s'] = rows;
  sandbox.renderSequentialRoad(rows);
  sandbox.selectSequenceBead(0, true); // user taps the first bead
  assert.equal(el('detailPeriod').textContent, '0460', 'tap must show the first round');
  sandbox.renderSequentialRoad(rows); // re-render: selection must hold
  assert.equal(el('detailPeriod').textContent, '0460', 're-render must not yank a user selection back to latest');
  const extended = [...rows, { period: '20261118000000464', number: 1, size: 'SMALL', aiTarget: 'SMALL', aiCorrect: true }];
  sandbox.MobileState.historyByTf['30s'] = extended;
  sandbox.renderSequentialRoad(extended); // new round settles: selection must hold
  assert.equal(el('detailPeriod').textContent, '0460', 'a new round must not yank a user selection back to latest');
});

test('road: a round with aiCorrect but no aiTarget is never selectable', () => {
  const { sandbox, el } = loadRoad();
  const { rows, decoy } = roadRows();
  // Fresh sandbox: render never ran, so the handler falls back to
  // recomputing from historyByTf — with the road's filter (aiTarget
  // required, paused excluded). History order: real, decoy, real...
  sandbox.MobileState.historyByTf['30s'] = [rows[0], decoy, rows[1], rows[2], rows[3]];
  sandbox.selectSequenceBead(1);
  assert.equal(el('detailPeriod').textContent, '0461', 'index 1 must be the second REAL settled round, not the decoy');
  assert.equal(el('detailPred').textContent, 'BIG', 'the second real round carries a pick');
  // And the road itself never renders the decoy as a bead.
  sandbox.renderSequentialRoad(rows);
  const beadCount = (sandbox.$('aiSequenceRoad').innerHTML.match(/cursor-pointer/g) || []).length;
  assert.equal(beadCount, 4, 'road must render exactly one bead per real settled prediction');
  assert.equal(el('seqRoadCountBadge').textContent, '4 Predictions', 'badge counts only real settled predictions');
});

test('road: bead taps carry the user flag (source pin)', () => {
  assert.ok(mobileSrc.includes('onclick="selectSequenceBead(${idx}, true)"'), 'beads must mark taps as user-initiated');
  assert.ok(mobileSrc.includes('if (!seqBeadUserSelected) selectSequenceBead(settled.length - 1);'), 'road must auto-select latest until the user taps');
  assert.ok(mobileSrc.includes('let seqRoadSettled = [];'), 'road must keep the exact list it rendered');
});
