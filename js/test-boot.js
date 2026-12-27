// test-boot.js — v6検証(決定的版: 各ステップ間で手動render)
import { state, getCurrentPath } from './main.js';
import { updateEngine } from './engine.js';
import { updateTowers } from './towers.js';
import { updateFx } from './fx.js';
import { render } from './ui.js';
import { allocPoint as metaAllocPoint } from './meta.js';

function clickText(text) {
  const el = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  if (el) el.click();
  return !!el;
}

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function pump(n) {
  const path = getCurrentPath();
  for (let i = 0; i < n; i++) {
    const active = state.phase === 'build' || state.phase === 'wave';
    if (active) {
      updateEngine(state, path, 16.67);
      updateTowers(state, 16.67);
    }
    updateFx(state, active ? 16.67 : 0);
    render(state, ctx, path); // DOM同期もここで走る
  }
}

const diag = document.createElement('pre');
diag.id = 'diag';
diag.style.cssText = 'position:fixed;left:4px;bottom:4px;color:#0f0;font:10px monospace;z-index:999;margin:0';
document.body.appendChild(diag);

window.addEventListener('load', () => {
  const mode = new URLSearchParams(location.search).get('shot') || 'combat';
  setTimeout(() => {
    pump(1);
    clickText('ゲーム開始');
    pump(1);
    // ステージ1をクリック(厳密に: グリッド内のボタンで数値1)
    if (mode === 'stageselect') {
      // 画面を撮るだけでクリックしない
    } else if (mode === 'endless') {
      clickText('エンドレス');
      pump(1);
    } else {
      const stageBtns = [...document.querySelectorAll('button')].filter((b) => /^1\s*$|^1\n/.test(b.textContent.trim()) || b.textContent.trim() === '1');
      const btn = stageBtns[0] || [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('1') && !b.textContent.includes('G'));
      if (btn) btn.click();
      pump(1);
    }
    const st = document.getElementById('stage');
    const uiEl = document.getElementById('ui');
    diag.textContent = JSON.stringify({
      phase: state.phase, wave: state.wave,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      stageW: st?.offsetWidth, canvasW: canvas.offsetWidth, uiW: uiEl?.offsetWidth,
    });

    if (mode === 'combat') {
      state.gold = 5000;
      const rect = canvas.getBoundingClientRect();
      const spots = [
        ['マシンガン', 312, 216], ['サポート', 360, 264], ['サークル', 264, 312],
        ['ヘキサゴン', 456, 360], ['スター', 552, 264], ['ペンタゴン', 168, 408],
      ];
      for (const [name, cx, cy] of spots) {
        clickText(name);
        canvas.dispatchEvent(new MouseEvent('click', { clientX: rect.left + cx, clientY: rect.top + cy, bubbles: true }));
      }
      for (const t of state.towers) t.level = 3;
      clickText('WAVE');
      pump(200);
    } else if (mode === 'lockedshop') {
      // 新規meta(クリア0)でのショップロック表示確認。何も置かず撮る
      pump(2);
    } else if (mode === 'unlockwin') {
      // stagewin解放通知の確認: cleared=0でstagewinにすると、
      // mainの検出ロジックが自然にunlockedNowを計算する(本番と同じ経路)
      state.meta.stages = { cleared: 0, best: {} };
      state.unlockedNow = [
        { kind: 'tower', key: 'square', label: '新タワー解放: スクエア' },
        { kind: 'feature', key: 'growth', label: '育成画面が解放された!' },
      ];
      state.score = 500;
      state.wave = 8;
      state.phase = 'stagewin';
      pump(2);
    } else if (mode === 'growth') {
      // 育成画面の確認: GP沢山持ち+割振済みの状態で開く
      state.meta.totalKills = 50000;
      metaAllocPoint(state.meta, 'circle', 'dmg', 123);
      metaAllocPoint(state.meta, 'machinegun', 'speed', 45);
      clickText('育成');
      pump(2);
    } else if (mode === 'metashop') {
      state.meta.dp = 12345;
      clickText('メタショップ');
      pump(2);
    } else if (mode === 'autowave') {
      // オートカウントダウン表示の確認
      state.autoWaveTimer = 2300;
      pump(2);
    } else if (mode === 'stagewin') {
      state.wave = 8;
      state.score = 1234;
      state.dpEarned = 56;
      state.phase = 'stagewin';
      pump(2);
    }
    diag.textContent = JSON.stringify({
      phase: state.phase, wave: state.wave, towers: state.towers.length,
      enemies: state.enemies.length, score: state.score, stage: state.stage?.n,
    });
  }, 250);
});

// 幅計測はレイアウト確定後に更新
setTimeout(() => {
  const st = document.getElementById('stage');
  const uiEl = document.getElementById('ui');
  diag.textContent = JSON.stringify({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    stageW: st?.offsetWidth, canvasW: canvas.offsetWidth, uiW: uiEl?.offsetWidth,
    stageMinW: st ? getComputedStyle(st).minWidth : '?',
  });
}, 400);
