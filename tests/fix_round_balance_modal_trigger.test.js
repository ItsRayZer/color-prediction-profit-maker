/**
 * Balance modal trigger tests (owner order 2026-11-06).
 *
 * The "Check your balance" prompt must:
 *  - Have NO blur anywhere: the DhaniWin page (and the balance on it)
 *    must stay visible behind the prompt, so the overlay is a light
 *    scrim with no backdrop-filter and the card is solid.
 *  - Fire ONLY when the colour-prediction timer page is open: on the
 *    web-tab open (delayed, so the game page loads first) or on the
 *    bridge's WinGo proof (APK: timeframe change / WinGo timer URL).
 *    It must NEVER fire on an app-boot timer.
 *  - isWinGoTimerUrl() is the exact timer-page check: the four
 *    /WinGo/WinGo_<TF> paths, case-insensitive, nothing else.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';

import { isWinGoTimerUrl } from '../systems/orb-bridge.js';

const orbBridgeSrc = fs.readFileSync(new URL('../systems/orb-bridge.js', import.meta.url), 'utf8');
const mobileJsSrc = fs.readFileSync(new URL('../mobile.js', import.meta.url), 'utf8');
const mobileHtml = fs.readFileSync(new URL('../mobile.html', import.meta.url), 'utf8');

function modalBlock(html) {
  const start = html.indexOf('id="axoBalanceConfirmModal"');
  assert.ok(start !== -1, 'balance confirm modal must exist');
  return html.slice(start, start + 4000);
}

describe('isWinGoTimerUrl (timer-page check)', () => {
  it('matches all four WinGo timer paths', () => {
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo_30S'), true);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo_1M'), true);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo_3M'), true);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo_5M'), true);
  });

  it('matches with query strings and mixed case', () => {
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/wingo/wingo_1m?x=1'), true);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WINGO/WINGO_30S#/'), true);
  });

  it('rejects home, login, lobby and non-WinGo pages', () => {
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/'), false);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/login'), false);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo'), false);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo'), false);
    assert.equal(isWinGoTimerUrl('https://dhaniwin44.com/WinGo/WinGo_10M'), false);
    assert.equal(isWinGoTimerUrl('https://example.com/WinGo/WinGo_1M'), true, 'path is what matters, not the host');
  });

  it('rejects empty and non-string input', () => {
    assert.equal(isWinGoTimerUrl(''), false);
    assert.equal(isWinGoTimerUrl(null), false);
    assert.equal(isWinGoTimerUrl(undefined), false);
    assert.equal(isWinGoTimerUrl(42), false);
  });
});

describe('balance modal has no blur (bg stays visible)', () => {
  it('overlay has no backdrop-filter and a light scrim', () => {
    const block = modalBlock(mobileHtml);
    assert.ok(!block.includes('backdrop-filter'), 'no backdrop-filter anywhere in the modal');
    assert.ok(block.includes('rgba(0,0,0,0.18)'), 'light scrim so the game page shows through');
  });

  it('card is solid, not frosted glass', () => {
    const block = modalBlock(mobileHtml);
    assert.ok(block.includes('rgba(28,28,32,0.97)'), 'solid card keeps the prompt readable');
    assert.ok(!block.includes('blur('), 'no blur() anywhere in the modal');
  });
});

describe('balance modal fires only on the timer page, never on boot', () => {
  it('no boot timer calls showBalanceConfirm', () => {
    assert.ok(!orbBridgeSrc.includes('setTimeout(() => { try { showBalanceConfirm();'), 'boot ambush timer must be gone');
  });

  it('showBalanceConfirm stops only on an ANSWERED balance, and a dismiss re-arms', () => {
    const fnStart = orbBridgeSrc.indexOf('function showBalanceConfirm(force)');
    assert.ok(fnStart !== -1, 'showBalanceConfirm must exist');
    const body = orbBridgeSrc.slice(fnStart, fnStart + 800);
    assert.ok(body.includes('isOnDhaniGamePage()'), 'still asks only on the game page');
    assert.ok(body.includes('state.balanceConfirmed'), 'an answered balance stops the prompt');
    const disStart = orbBridgeSrc.indexOf('function dismissBalanceConfirm()');
    assert.ok(disStart !== -1, 'dismissBalanceConfirm must exist');
    assert.ok(orbBridgeSrc.slice(disStart, disStart + 500).includes('state.balanceConfirmShown = false'), 'a dismiss re-arms the prompt for the next game-tab open');
  });

  it('leaving the game tab re-arms the ask (resetBalanceAsk)', () => {
    assert.ok(orbBridgeSrc.includes('resetBalanceAsk,'), 'resetBalanceAsk exposed on __smartBall');
    const tabStart = mobileJsSrc.indexOf('function switchMobileTab(tab)');
    assert.ok(tabStart !== -1, 'switchMobileTab must exist');
    const body = mobileJsSrc.slice(tabStart, tabStart + 1200);
    assert.ok(body.includes("if (tab !== 'web')"), 'non-web tab must re-arm');
    assert.ok(body.includes('resetBalanceAsk'), 'tab switch must call resetBalanceAsk');
  });

  it('isWinGoTimerUrl is exposed for mobile.js', () => {
    assert.ok(orbBridgeSrc.includes('isWinGoTimerUrl,'), 'exposed on __smartBall');
  });

  it('web-tab open NEVER asks from the homepage (owner order 2026-12-31)', () => {
    const tabStart = mobileJsSrc.indexOf('function switchMobileTab(tab)');
    assert.ok(tabStart !== -1, 'switchMobileTab must exist');
    const body = mobileJsSrc.slice(tabStart, tabStart + 6000);
    assert.ok(body.includes("if (tab === 'web')"), 'web-tab branch must exist');
    assert.ok(!body.includes('showBalanceConfirm'), 'homepage/tab open must not ask; only WinGo gameplay proof or menu');
  });

  it('menu Balance row asks manually with force (website path)', () => {
    assert.ok(mobileHtml.includes('o101MenuBalance()'), 'menu must carry a Balance row');
    assert.ok(mobileJsSrc.includes('function o101MenuBalance()'), 'menu balance handler must exist');
    assert.ok(mobileJsSrc.includes('showBalanceConfirm(true)'), 'manual ask forces past answered guard');
    assert.ok(orbBridgeSrc.includes('function showBalanceConfirm(force)'), 'force param must exist');
    assert.ok(orbBridgeSrc.includes('if (!force && !isOnDhaniGamePage()) return;'), 'force bypasses game-page guard only when user tapped');
  });

  it('bridge timeframe change asks for the balance (APK timer-page proof)', () => {
    const handlerStart = mobileJsSrc.indexOf('function handleMobileBridgeMessage(msg)');
    assert.ok(handlerStart !== -1, 'bridge handler must exist');
    const body = mobileJsSrc.slice(handlerStart, handlerStart + 6000);
    const tfStart = body.indexOf('DHANIWIN_TIMEFRAME_CHANGE');
    assert.ok(tfStart !== -1, 'timeframe-change branch must exist');
    assert.ok(body.slice(tfStart, tfStart + 1500).includes('showBalanceConfirm'), 'timeframe change must ask for the balance');
  });

  it('bridge handshake with a WinGo timer URL asks for the balance', () => {
    const handlerStart = mobileJsSrc.indexOf('function handleMobileBridgeMessage(msg)');
    const body = mobileJsSrc.slice(handlerStart, handlerStart + 6000);
    assert.ok(body.includes('isWinGoTimerUrl(msg.url)'), 'handshake must check the real page URL');
    assert.ok(body.includes('showBalanceConfirm'), 'WinGo URL must trigger the prompt');
  });
});
