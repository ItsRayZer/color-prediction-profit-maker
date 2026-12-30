/**
 * fix_round_hero_verdict_unify.test.js — owner order 2026-10-30 11:47 IST.
 *
 * Screenshot 1000062158_1_wfpk.jpeg: the panel hero showed
 * "AI PREDICTION SIGNAL: RED (COLOR)" from the NATIVE per-type incharge
 * (Approximate Entropy Scanner) while the Axo ball + subtitle showed the
 * GOVERNED verdict (SMALL). Root cause: _updateAllPredictionUI painted the
 * hero from native args; only mobileWebTargetDisplay/assistantConfBadge
 * mirrored window.__o101Verdict (the code comment claimed full mirroring,
 * but the hero badges were never wired to it).
 *
 * Fix: the panel hero is OWNED by the governed verdict. orb-bridge
 * publishes pickType/driverId/driverName on the verdict; mobile.js
 * mirrors it for heroSignalBadge/heroTypeBadge/heroModelName (via
 * window.__o101HeroFields with an inline fallback); the three native
 * heroModelName writers are guarded by !window.__o101Verdict.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  heroFieldsForVerdict,
  ballKeyFor,
  closedOrbPill,
} from '../systems/orb-bridge.js';
import { BOT_EVENTS, botLine } from '../systems/predictBot.js';

const mobileJs = fs.readFileSync('mobile.js', 'utf8');
const orbBridgeJs = fs.readFileSync('systems/orb-bridge.js', 'utf8');

// ── heroFieldsForVerdict: pure contract ──────────────────────────────
test('heroFieldsForVerdict: null verdict -> null (native fallback)', () => {
  assert.equal(heroFieldsForVerdict(null), null);
  assert.equal(heroFieldsForVerdict(undefined), null);
});

test('heroFieldsForVerdict: BET colour verdict -> pick + type + model', () => {
  assert.deepEqual(
    heroFieldsForVerdict({ decision: 'BET', pick: 'RED', pickType: 'COLOR', driverName: 'Entropy Scanner' }),
    { signal: 'RED', type: 'COLOR', modelName: 'Entropy Scanner', confText: '—', wilsonText: '' }
  );
});

test('heroFieldsForVerdict: BET size verdict -> pick + type + model', () => {
  assert.deepEqual(
    heroFieldsForVerdict({ decision: 'BET', pick: 'SMALL', pickType: 'SIZE', driverName: 'Size Leader' }),
    { signal: 'SMALL', type: 'SIZE', modelName: 'Size Leader', confText: '—', wilsonText: '' }
  );
});

test('heroFieldsForVerdict: missing pickType defaults SIZE, missing driverName -> In-Charge', () => {
  assert.deepEqual(
    heroFieldsForVerdict({ decision: 'BET', pick: 'BIG' }),
    { signal: 'BIG', type: 'SIZE', modelName: 'In-Charge', confText: '—', wilsonText: '' }
  );
});

test('heroFieldsForVerdict: NO_PICK/NONE/bet-without-pick -> dash, no model', () => {
  for (const v of [
    { decision: 'NO_PICK', pick: null },
    { decision: 'NONE', pick: null },
    { decision: 'BET', pick: null },
  ]) {
    assert.deepEqual(heroFieldsForVerdict(v), { signal: '—', type: '—', modelName: null, confText: '—', wilsonText: '' });
  }
});

// ── All four surfaces agree on one crafted verdict ───────────────────
function surfacesFor(pick, pickType, driverName) {
  const verdict = { decision: 'BET', pick, pickType, driverName };
  const hero = heroFieldsForVerdict(verdict);
  const ball = ballKeyFor(pick);
  const sub = botLine(BOT_EVENTS.SIGNAL_BET, { pick, belowBar: true, nextStake: 2, ladderLevel: 0 }).line;
  const pill = closedOrbPill({ decision: 'BET', pick, stake: 2, wilson: 0.5 });
  return { hero, ball, sub, pill };
}

test('all surfaces agree: colour case (RED)', () => {
  const { hero, ball, sub, pill } = surfacesFor('RED', 'COLOR', 'Entropy Scanner');
  assert.equal(hero.signal, 'RED');
  assert.equal(hero.type, 'COLOR');
  assert.equal(hero.modelName, 'Entropy Scanner');
  assert.ok(ball, 'ball renders a key for RED');
  assert.ok(sub.includes('RED'), `subtitle names the pick: ${sub}`);
  assert.ok(pill.text.includes('RED'), `pill names the pick: ${pill.text}`);
  assert.equal(pill.ballDigit, ball, 'pill ball matches ball renderer');
});

test('all surfaces agree: size case (SMALL)', () => {
  const { hero, ball, sub, pill } = surfacesFor('SMALL', 'SIZE', 'Size Leader');
  assert.equal(hero.signal, 'SMALL');
  assert.equal(hero.type, 'SIZE');
  assert.equal(hero.modelName, 'Size Leader');
  assert.ok(ball, 'ball renders a key for SMALL');
  assert.ok(sub.includes('SMALL'), `subtitle names the pick: ${sub}`);
  assert.ok(pill.text.includes('SMALL'), `pill names the pick: ${pill.text}`);
  assert.equal(pill.ballDigit, ball, 'pill ball matches ball renderer');
});

// ── Verdict publish shape (orb-bridge) ───────────────────────────────
test('verdict publish carries pickType, driverId, driverName', () => {
  const m = orbBridgeJs.match(/window\.__o101Verdict = \{[^}]*\}/);
  assert.ok(m, 'verdict publish literal found');
  for (const f of ['pickType', 'driverId', 'driverName']) {
    assert.ok(m[0].includes(f), `verdict publish includes ${f}`);
  }
});

test('gate carries driverId from the locked bet driver', () => {
  assert.ok(
    orbBridgeJs.includes('gate.driverId = locked.inchargeId'),
    'driverId rides the gate from the locked bet driver'
  );
});

test('heroFieldsForVerdict is exposed for the classic script', () => {
  assert.ok(
    orbBridgeJs.includes('window.__o101HeroFields = heroFieldsForVerdict'),
    'window.__o101HeroFields assignment present'
  );
});

// ── Hero mirroring (mobile.js) ───────────────────────────────────────
test('hero reads the governed verdict via __o101HeroFields (no native fallback while locked)', () => {
  assert.ok(
    mobileJs.includes('window.__o101HeroFields(governedVerdict)'),
    '_updateAllPredictionUI calls the verdict field helper'
  );
  // The hero signal badge must render the helper's signal, not the
  // native `target` arg, when the lock exists.
  const fn = mobileJs.slice(mobileJs.indexOf('function _updateAllPredictionUI'));
  const heroBlock = fn.slice(0, fn.indexOf('const champTarget'));
  assert.ok(heroBlock.includes('heroFields.signal'), 'hero badge renders heroFields.signal');
  const lockedBranch = heroBlock.slice(
    heroBlock.indexOf('if (heroFields) {'),
    heroBlock.indexOf('} else if (gate.ready)')
  );
  assert.ok(lockedBranch.includes('heroFields.signal'), 'locked branch renders heroFields.signal');
  assert.ok(!/textContent = target/.test(lockedBranch), 'locked branch never writes the native target');
});

test('native heroModelName writers are guarded by the verdict lock', () => {
  const guards = mobileJs.match(/if \(heroName && !window\.__o101Verdict\)/g) || [];
  assert.ok(guards.length >= 2, `expected >=2 guarded heroName writes, found ${guards.length}`);
  assert.ok(
    mobileJs.includes("if (!window.__o101Verdict) setText('heroModelName', name)"),
    'setInChargeModel hero write guarded'
  );
});

test('period alignment: hero reads the single verdict object (no separate period store)', () => {
  const fn = mobileJs.slice(mobileJs.indexOf('function _updateAllPredictionUI'));
  // One lock read at the top; the verdict key already encodes tf:period,
  // so hero and verdict cannot target different periods.
  const reads = (fn.match(/window\.__o101Verdict \|\| null/g) || []).length;
  assert.equal(reads, 1, `exactly one verdict lock read in _updateAllPredictionUI, found ${reads}`);
});
