/**
 * Round 32 (owner order 2026-12-31): menu similar to Unlimited Mind,
 * update logic + UI, fix logical problems. Always-win is impossible;
 * these tests pin honest counting and display only. No bar, stake,
 * P&L factor, or governance rule changes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { describe, it } from 'node:test';

const mobileSrc = fs.readFileSync(new URL('../mobile.js', import.meta.url), 'utf8');
const mobileHtml = fs.readFileSync(new URL('../mobile.html', import.meta.url), 'utf8');
const mobileCss = fs.readFileSync(new URL('../mobile.css', import.meta.url), 'utf8');
const orbSrc = fs.readFileSync(new URL('../systems/orb-bridge.js', import.meta.url), 'utf8');
const workerSrc = fs.readFileSync(new URL('../src/workers/modelWorker.js', import.meta.url), 'utf8');

function sliceFn(src, start, end) {
  const s = src.indexOf(start);
  const e = src.indexOf(end, s);
  assert.ok(s !== -1 && e !== -1, 'marker missing: ' + start);
  return src.slice(s, e);
}

describe('Round 32 menu (Unlimited Mind style)', () => {
  it('one list icon in header, LIVE + settings inside sheet, dock untouched', () => {
    assert.ok(mobileHtml.includes('id="o101MenuBtn"'));
    assert.ok(mobileHtml.includes('fa-solid fa-list'));
    assert.ok(!mobileHtml.includes('id="headerSettingsBtn"'), 'gear replaced by menu');
    const sheet = sliceFn(mobileHtml, 'id="o101MenuSheet"', '</nav>');
    for (const label of ['LIVE', 'Game', 'Analyse', 'Leaderboard', 'Settings']) {
      assert.ok(sheet.includes(label), 'menu row missing: ' + label);
    }
    assert.ok(sheet.includes("o101MenuGo('web')") && sheet.includes("o101MenuGo('home')") && sheet.includes("o101MenuGo('ai')"));
    assert.ok(sheet.includes('toggleMobileSettings()'));
    const dock = sliceFn(mobileHtml, 'id="mobileBottomDock"', '</nav>');
    assert.ok(!dock.includes('o101Menu'), 'menu must not live in dock');
  });

  it('menu wiring: close-then-go, aria, protected selectors, matte css', () => {
    assert.ok(mobileSrc.includes('function toggleO101Menu(open)'));
    assert.ok(mobileSrc.includes('function o101MenuGo(tab)'));
    assert.ok(mobileSrc.includes("aria-expanded"));
    assert.ok(mobileSrc.includes('#o101MenuBtn, #o101MenuSheet'), 'gesture-protected');
    assert.ok(mobileCss.includes('.o101-menu-card'));
    assert.ok(!sliceFn(mobileCss, '.o101-menu{', '.o101-menu-card button.is-active').includes('backdrop-filter'), 'matte, no blur');
    assert.ok(mobileHtml.includes('#o101MenuBtn, #o101MenuSheet { display: none'), 'hidden in embeds');
  });

  it('compact dock on Analyse and Leaderboard, labels hidden by css', () => {
    assert.ok(mobileSrc.includes("if (tab === 'ai' || tab === 'home')"));
    assert.ok(mobileCss.includes('#mobileBottomDock.dock-compact .dock-btn span.tab-title'));
  });
});

describe('Round 32 counting: exactly one evaluation per model per round', () => {
  function makeUimsSandbox() {
    const store = new Map();
    const model = { id: 'm1', name: 'M1', wins: 500, losses: 500, totalEvaluated: 1000, streak: 0, bestStreak: 0, historyPath: [],
      predict: () => ({ predTarget: 'BIG', predType: 'SIZE' }) };
    const sandbox = {
      console,
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: k => store.delete(k),
      },
      MobileState: { timeframe: '30s', historyByTf: { '30s': [] }, autoMode: false, cloudUniversalState: {} },
      __model: model,
      __store: store,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const evalSrc = sliceFn(mobileSrc, 'function evaluatePredictionCorrectness', 'window.evaluatePredictionCorrectness');
    const uimsSrc = sliceFn(mobileSrc, 'function updateIndividualModelSettlement', 'window.updateIndividualModelSettlement');
    vm.runInContext(`
      function renderModelRosterUI() {}
      function ensureSessionTracking(tf) {
        if (!localStorage.getItem('quant_user_ai_reset_' + tf)) {
          localStorage.setItem('quant_user_ai_reset_' + tf, '1');
          localStorage.setItem('quant_user_model_stats_' + tf, '{}');
        }
      }
      function getCanonicalModelsForTf() { return [__model]; }
      ${evalSrc}
      ${uimsSrc}
      window.updateIndividualModelSettlement = updateIndividualModelSettlement;
    `, sandbox);
    return sandbox;
  }

  it('duplicate settle of same period counts once; session delta ignores replay totals', () => {
    const sb = makeUimsSandbox();
    sb.updateIndividualModelSettlement('30s', '1001', 7, 'BIG', 'GREEN', null);
    sb.updateIndividualModelSettlement('30s', '1001', 7, 'BIG', 'GREEN', null);
    sb.updateIndividualModelSettlement('30s', '1001', 7, 'BIG', 'GREEN', null);
    const map = JSON.parse(sb.__store.get('quant_user_model_stats_30s'));
    assert.equal(map.M1.wins, 1, 'session wins must be delta 1, not pool 501');
    assert.equal(map.M1.totalEvaluated, 1);
    assert.equal(sb.__model.totalEvaluated, 1001, 'pool incremented exactly once');
    sb.updateIndividualModelSettlement('30s', '1002', 2, 'SMALL', 'RED', null);
    const map2 = JSON.parse(sb.__store.get('quant_user_model_stats_30s'));
    assert.equal(map2.M1.wins, 1);
    assert.equal(map2.M1.losses, 1);
    assert.equal(map2.M1.totalEvaluated, 2);
  });

  it('worker duplicate round and repeat replay never recount', () => {
    const messages = [];
    const sandbox = {
      console,
      postMessage: m => messages.push(m),
      importScripts: () => {},
      ARENA_CANONICAL_MODELS: [{ id: 'm1', name: 'M1', predTarget: 'BIG', predType: 'SIZE' }],
      evaluatePredictionCorrectness: (t, n, size) => t === size,
      generateModelNextPrediction: () => ({ predTarget: 'BIG', predType: 'SIZE' }),
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(workerSrc + '\n;self.__t = { processNewRound, processHistoryReplay, tfStates };', sandbox);
    const hist = [1, 2, 3, 4, 5].map(i => ({ period: '200' + i, number: 7, size: 'BIG', color: 'GREEN' }));
    sandbox.__t.processHistoryReplay('30s', hist, null);
    const afterReplay = sandbox.__t.tfStates['30s'].models[0].totalEvaluated;
    assert.ok(afterReplay > 0);
    sandbox.__t.processHistoryReplay('30s', hist, null);
    assert.equal(sandbox.__t.tfStates['30s'].models[0].totalEvaluated, afterReplay, 'repeat replay idempotent');
    // Live dispatch of replay-counted latest: session counts once, all-time not again
    sandbox.__t.processNewRound('30s', { period: '2005', number: 7, size: 'BIG', color: 'GREEN' });
    sandbox.__t.processNewRound('30s', { period: '2005', number: 7, size: 'BIG', color: 'GREEN' });
    const m = sandbox.__t.tfStates['30s'].models[0];
    assert.equal(m.totalEvaluated, afterReplay, 'all-time not recounted');
    assert.equal(m.sessionEvaluated, 1, 'session counted exactly once');
  });

  it('dispatch dedupe and monotonic settle gates are wired', () => {
    assert.ok(mobileSrc.includes('_dispatchedPeriodsByTf'));
    assert.ok(mobileSrc.includes('_evaluatedPeriodsByTf'));
    assert.ok(mobileSrc.includes('String(latestNew.period) > String(latestOld.period)'));
    assert.ok(workerSrc.includes('_countedAllTime') && workerSrc.includes('_countedSession'));
  });
});

describe('Round 32 verdict-sourced display + honest labels', () => {
  it('hero conf/model/champion follow verdict; strip active cell follows verdict', () => {
    assert.ok(orbSrc.includes('confText: verdict.confText'));
    assert.ok(mobileSrc.includes('heroFields.confText'));
    assert.ok(mobileSrc.includes("heroFields ? (heroFields.modelName || '—')"));
    assert.ok(mobileSrc.includes('function o101VerdictForTf(tf)'));
    assert.ok(mobileSrc.includes('o101VerdictForTf(t)'));
  });

  it('bench/blacklist sink in roster via bridge getter', () => {
    assert.ok(orbSrc.includes('window.__o101ExcludedModelIds'));
    assert.ok(mobileSrc.includes('__o101ExcludedModelIds(tf)'));
    assert.ok(mobileSrc.includes('_isExcluded(a)'));
  });

  it('AP missed BET labelled on P&L box, stamped record used', () => {
    assert.ok(orbSrc.includes('state.lastMissedBet'));
    assert.ok(orbSrc.includes('missed BET not counted'));
    assert.ok(orbSrc.includes('recordTypeCalibration(settleTarget, _missedProb'));
    assert.ok(mobileHtml.includes('AP-on missed BETs excluded'));
  });

  it('desktop root redirects to working app; bridge taps never silent', () => {
    const redirects = fs.readFileSync(new URL('../_redirects', import.meta.url), 'utf8');
    assert.equal(redirects.trim(), '/ /mobile 302');
    assert.ok(mobileSrc.includes('Axo still loading'));
  });

  it('governance constants untouched by this round', () => {
    const gate = fs.readFileSync(new URL('../systems/signalGate.js', import.meta.url), 'utf8');
    assert.ok(gate.includes('DISPLAY_ONLY_IDS'));
    assert.ok(gate.includes('cold-big-20'));
    assert.ok(!mobileSrc.includes("removeItem('ar_token')"));
    assert.ok(!orbSrc.includes("removeItem('ar_token')"));
  });
});
