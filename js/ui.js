import { TILE, COLS, ROWS, TOWER_TYPES, ENEMY_TYPES, SKILLS } from './config.js';
import { canMerge, mergeTowers, upgradeCost, towerStats } from './towers.js';
import { PERKS, buyPerk, perkCost, masteryLevel, towerStartLevel, isTowerUnlocked, isFeatureUnlocked, towerUnlockStage, featureUnlockStage } from './meta.js';
import { sfx, setMuted, isMuted } from './audio.js';

const WIDTH = COLS * TILE;
const HEIGHT = ROWS * TILE;
const hover = { x: 0, y: 0, tx: -1, ty: -1, inside: false };
const particleMaxLife = new WeakMap();

let uiActions = null;
let els = null;
let cache = null;
let overlayCanvas = null;
let fallbackMetaShopOpen = false;

function fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function setText(el, key, value) {
  if (cache[key] !== value) {
    cache[key] = value;
    el.textContent = value;
  }
}

function setVisible(el, key, visible, display = 'flex') {
  if (cache[key] !== visible) {
    cache[key] = visible;
    el.style.display = visible ? display : 'none';
  }
}

function applyStyles(el, styles) {
  Object.assign(el.style, styles);
}

function svgNgonPoints(cx, cy, radius, sides) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / sides;
    pts.push(`${(cx + Math.cos(a) * radius).toFixed(2)},${(cy + Math.sin(a) * radius).toFixed(2)}`);
  }
  return pts.join(' ');
}

function svgStarPoints(cx, cy, outer, inner) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

function swatchSvg(kind, color) {
  let body;
  if (kind === 'triangle') {
    body = `<polygon points="8,1 15,14 1,14" fill="${color}"/>`;
  } else if (kind === 'square') {
    body = `<rect x="2" y="2" width="12" height="12" fill="${color}"/>`;
  } else if (kind === 'diamond') {
    body = `<polygon points="8,1 15,8 8,15 1,8" fill="${color}"/>`;
  } else if (kind === 'pentagon') {
    body = `<polygon points="8,1 14.7,5.8 12.1,13.2 3.9,13.2 1.3,5.8" fill="${color}"/>`;
  } else if (kind === 'hexagon') {
    body = `<polygon points="${svgNgonPoints(8, 8, 7, 6)}" fill="${color}"/>`;
  } else if (kind === 'star') {
    body = `<polygon points="${svgStarPoints(8, 8, 7, 7 * 0.45)}" fill="${color}"/>`;
  } else if (kind === 'machinegun') {
    body = `<rect x="1" y="5" width="10" height="6" rx="1" fill="${color}"/><rect x="10" y="6.5" width="5" height="3" rx="0.7" fill="${color}"/>`;
  } else if (kind === 'support') {
    body = `<circle cx="8" cy="8" r="6" fill="none" stroke="${color}" stroke-width="2.4"/><path d="M8 4v8M4 8h8" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>`;
  } else if (kind === 'boss') {
    body = `<rect x="1.5" y="1.5" width="13" height="13" fill="${color}" stroke="#ffd166" stroke-width="1"/>`;
  } else {
    body = `<circle cx="8" cy="8" r="7" fill="${color}"/>`;
  }
  return `<svg width="16" height="16" viewBox="0 0 16 16" style="display:block" aria-hidden="true">${body}</svg>`;
}

// ポートレート回転モード(縦持ちスマホで盤面を90°回転。DESIGN.md参照)
const ROT_BOARD_QUERY = '(orientation: portrait) and (max-width: 980px)';
const rotBoard = () => typeof document !== 'undefined' && !!document.body && document.body.classList.contains('rot-board');

// 回転表示の canvas 内で文字だけ正立させる(要素の +90° を打ち消す -90° を先に掛ける)
function drawTextRot(ctx, draw, x, y) {
  if (!rotBoard()) { draw(x, y); return; }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 2);
  draw(0, 0);
  ctx.restore();
}

function canvasPoint(canvas, e) {
  const rect = canvas.getBoundingClientRect();
  if (rotBoard()) {
    // 回転後の外形(rect)は 576k x 960k。盤面座標 bx=py/k, by=576-px/k
    const k = rect.width / HEIGHT;
    const x = (e.clientY - rect.top) / k;
    const y = HEIGHT - (e.clientX - rect.left) / k;
    return { x, y, tx: Math.floor(x / TILE), ty: Math.floor(y / TILE) };
  }
  const x = (e.clientX - rect.left) * (canvas.width / rect.width);
  const y = (e.clientY - rect.top) * (canvas.height / rect.height);
  return { x, y, tx: Math.floor(x / TILE), ty: Math.floor(y / TILE) };
}

function setHover(pos) {
  hover.x = pos.x;
  hover.y = pos.y;
  hover.tx = pos.tx;
  hover.ty = pos.ty;
  hover.inside = pos.tx >= 0 && pos.tx < COLS && pos.ty >= 0 && pos.ty < ROWS;
}

function towerAt(state, x, y) {
  return state.towers.find((tower) => Math.hypot(tower.x - x, tower.y - y) <= 20) || null;
}

function makeButton(label, className) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  return btn;
}

function safeSfx(name) {
  try {
    sfx(name);
  } catch {
    // 音は任意演出なので失敗してもゲームを止めない
  }
}

function hasAction(name) {
  return !!(uiActions && typeof uiActions[name] === 'function');
}

function callAction(name, ...args) {
  if (!hasAction(name)) return undefined;
  return uiActions[name](...args);
}

function towerCost(state, type) {
  const base = TOWER_TYPES[type];
  if (!base) return 0;
  return Math.max(1, Math.floor(base.cost * (1 - (state.discountRate ?? 0))));
}

function boardInteractive(state) {
  return state.phase === 'build' || state.phase === 'wave';
}

function masteryLabel(state, type) {
  if (!state.meta) return '';
  const xp = state.meta.mastery?.[type] ?? 0;
  const startLevel = typeof state.startLevelFor === 'function'
    ? state.startLevelFor(type)
    : towerStartLevel(state.meta, type);
  return `熟練${masteryLevel(xp)}・初期Lv${startLevel}`;
}

function statsFor(state, type, level) {
  let bonuses;
  if (state && typeof state.bonusesFor === 'function') {
    try {
      bonuses = state.bonusesFor(type);
    } catch {
      bonuses = undefined;
    }
  }

  try {
    return towerStats(type, level, bonuses);
  } catch {
    try {
      return towerStats(type, level);
    } catch {
      const base = TOWER_TYPES[type] || {};
      return {
        damage: base.damage ?? 0,
        range: base.range ?? 0,
        rate: base.rate ?? 0,
        splash: base.splash ?? 0,
        slowMs: base.slowMs ?? 0,
      };
    }
  }
}

function masteryProgress(xpValue) {
  const xp = Math.max(0, Math.floor(Number.isFinite(xpValue) ? xpValue : 0));
  const level = masteryLevel(xp);
  const current = 25 * level * level;
  const next = 25 * (level + 1) * (level + 1);
  const span = Math.max(1, next - current);
  return {
    xp,
    level,
    current,
    next,
    ratio: clamp((xp - current) / span, 0, 1),
  };
}

function allocationFor(meta, type) {
  const src = meta?.gp?.alloc?.[type];
  const read = (key) => {
    const value = src?.[key];
    return Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  };
  return { dmg: read('dmg'), range: read('range'), speed: read('speed') };
}

function allocatedGpTotal(meta) {
  const alloc = meta?.gp?.alloc;
  if (!alloc || typeof alloc !== 'object') return 0;
  let total = 0;
  for (const stats of Object.values(alloc)) {
    if (!stats || typeof stats !== 'object') continue;
    for (const key of ['dmg', 'range', 'speed']) {
      const value = stats[key];
      total += Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
    }
  }
  return total;
}

function gpInfoFor(state) {
  const meta = state?.meta;
  const allocated = allocatedGpTotal(meta);
  const totalKills = Math.max(0, Math.floor(Number.isFinite(meta?.totalKills) ? meta.totalKills : 0));
  const fallbackEarned = Math.floor(totalKills / 10);
  const rawEarned = state?.gpInfo?.earned;
  const rawAvailable = state?.gpInfo?.available;
  const earned = Number.isFinite(rawEarned) ? rawEarned : fallbackEarned;
  const available = Number.isFinite(rawAvailable) ? rawAvailable : Math.max(0, earned - allocated);
  return { available, earned, allocated };
}

function isMetaShopOpen(state) {
  if (typeof state.metaShopOpen === 'boolean') return state.metaShopOpen || fallbackMetaShopOpen;
  return fallbackMetaShopOpen;
}

function openMetaShopUi() {
  fallbackMetaShopOpen = true;
  if (hasAction('openMetaShop')) {
    callAction('openMetaShop');
  }
}

function closeMetaShopUi() {
  fallbackMetaShopOpen = false;
  if (hasAction('closeMetaShop')) {
    callAction('closeMetaShop');
  }
}

function toggleMuteUi(state) {
  if (hasAction('toggleMute')) {
    callAction('toggleMute');
    return;
  }
  const next = !(typeof state.muted === 'boolean' ? state.muted : isMuted());
  state.muted = next;
  setMuted(next);
}

function buyPerkUi(state, key) {
  if (hasAction('buyPerk')) {
    callAction('buyPerk', key);
    return;
  }
  if (!state.meta) return;
  const ok = buyPerk(state.meta, key);
  safeSfx(ok ? 'upgrade' : 'error');
}

function layoutCanvasOverlays() {
  if (!els || !overlayCanvas) return;
  const rot = rotBoard();
  const stage = overlayCanvas.parentElement;
  // 回転時は #stage が回転後の外形なのでオーバーレイはそれをそのまま覆う
  const left = rot ? 0 : (overlayCanvas.offsetLeft || 0);
  const top = rot ? 0 : (overlayCanvas.offsetTop || 0);
  const width = rot ? (stage?.clientWidth || overlayCanvas.width || WIDTH) : (overlayCanvas.offsetWidth || overlayCanvas.width || WIDTH);
  const height = rot ? (stage?.clientHeight || overlayCanvas.height || HEIGHT) : (overlayCanvas.offsetHeight || overlayCanvas.height || HEIGHT);
  const key = `${rot ? 'r' : ''}${left}:${top}:${width}:${height}`;
  if (cache.overlayLayout === key) return;
  cache.overlayLayout = key;
  for (const overlay of [els.titleOverlay, els.gameOverOverlay, els.stageSelectOverlay, els.stageWinOverlay]) {
    if (!overlay) continue;
    applyStyles(overlay, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  }
}

function createTitleOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'title-overlay';
  applyStyles(overlay, {
    position: 'absolute',
    display: 'none',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '14px',
    zIndex: '10',
    borderRadius: '8px',
    background: 'linear-gradient(180deg, rgba(8, 11, 25, 0.92), rgba(11, 14, 26, 0.82))',
    boxShadow: 'inset 0 0 80px rgba(77, 216, 255, 0.08)',
    textAlign: 'center',
    pointerEvents: 'auto',
  });

  const title = document.createElement('div');
  title.textContent = 'SHAPE DEFENSE';
  applyStyles(title, {
    fontSize: '58px',
    fontWeight: '900',
    letterSpacing: '7px',
    color: '#e8ecff',
    textShadow: '0 0 22px rgba(77, 216, 255, 0.65), 0 4px 0 rgba(0, 0, 0, 0.45)',
  });

  const subtitle = document.createElement('div');
  subtitle.textContent = '図形タワーディフェンス';
  applyStyles(subtitle, {
    fontSize: '20px',
    fontWeight: '700',
    letterSpacing: '5px',
    color: '#8fa0d8',
    marginTop: '-8px',
  });

  const best = document.createElement('div');
  applyStyles(best, {
    marginTop: '10px',
    fontSize: '15px',
    fontWeight: '700',
    color: '#ffd166',
  });

  const buttonColumn = document.createElement('div');
  applyStyles(buttonColumn, {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    marginTop: '12px',
    width: '220px',
  });

  const startBtn = makeButton('ゲーム開始', 'action-btn');
  applyStyles(startBtn, {
    width: '100%',
    margin: '0',
    padding: '13px 18px',
    fontSize: '17px',
  });
  startBtn.addEventListener('click', () => {
    callAction('startGame');
    updateDom(state);
  });

  const metaBtn = makeButton('メタショップ', 'action-btn secondary');
  applyStyles(metaBtn, {
    width: '100%',
    margin: '0',
    padding: '12px 18px',
    fontSize: '15px',
  });
  metaBtn.addEventListener('click', () => {
    openMetaShopUi();
    updateDom(state);
  });

  const growthBtn = makeButton('育成', 'action-btn secondary');
  applyStyles(growthBtn, {
    width: '100%',
    margin: '0',
    padding: '12px 18px',
    fontSize: '15px',
  });
  growthBtn.addEventListener('click', () => {
    callAction('openGrowth');
    updateDom(state);
  });

  buttonColumn.append(startBtn, growthBtn, metaBtn);
  overlay.append(title, subtitle, best, buttonColumn);
  return { overlay, best, growthBtn, metaBtn };
}

function createGameOverOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'gameover-overlay';
  applyStyles(overlay, {
    position: 'absolute',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: '12',
    pointerEvents: 'none',
  });

  const restartBtn = makeButton('もう一度', 'action-btn');
  applyStyles(restartBtn, {
    width: '180px',
    margin: '0',
    padding: '13px 20px',
    fontSize: '17px',
    pointerEvents: 'auto',
    boxShadow: '0 4px 18px rgba(0, 0, 0, 0.45)',
  });
  restartBtn.addEventListener('click', () => {
    callAction('restart');
    updateDom(state);
  });

  overlay.appendChild(restartBtn);
  return { overlay, restartBtn };
}

function stageEntriesFor(state) {
  const list = Array.isArray(state?.stageList) ? state.stageList : null;
  const byNumber = new Map();
  if (list) {
    for (const raw of list) {
      const n = Number(raw?.n);
      if (Number.isInteger(n) && n >= 1 && n <= 100 && !byNumber.has(n)) {
        byNumber.set(n, raw);
      }
    }
  }

  const metaClearedRaw = state?.meta?.stages?.cleared;
  const metaCleared = clamp(
    Math.floor(Number.isFinite(metaClearedRaw) ? metaClearedRaw : 0),
    0,
    100,
  );
  const metaBest = state?.meta?.stages?.best;
  const entries = [];

  for (let n = 1; n <= 100; n++) {
    const raw = byNumber.get(n);
    const fallbackUnlocked = !list && n <= metaCleared + 1;
    const fallbackCleared = !list && n <= metaCleared;
    const metaScore = metaBest && typeof metaBest === 'object' ? metaBest[n]?.score : 0;
    const rawScore = raw?.bestScore ?? raw?.best?.score;
    const bestScore = Number.isFinite(rawScore)
      ? rawScore
      : (Number.isFinite(metaScore) ? metaScore : 0);

    entries.push({
      n,
      unlocked: raw ? Boolean(raw.unlocked || raw.cleared) : fallbackUnlocked,
      cleared: raw ? Boolean(raw.cleared) : fallbackCleared,
      bestScore,
    });
  }
  return entries;
}

function createStageSelectOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'stage-select-overlay';
  applyStyles(overlay, {
    position: 'absolute',
    display: 'none',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    zIndex: '11',
    borderRadius: '8px',
    background: 'linear-gradient(180deg, rgba(8, 11, 25, 0.94), rgba(11, 14, 26, 0.86))',
    boxShadow: 'inset 0 0 80px rgba(77, 216, 255, 0.08)',
    textAlign: 'center',
    pointerEvents: 'auto',
  });

  const heading = document.createElement('div');
  applyStyles(heading, {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    alignItems: 'center',
  });

  const title = document.createElement('div');
  title.textContent = 'STAGE SELECT';
  applyStyles(title, {
    fontSize: '30px',
    fontWeight: '900',
    letterSpacing: '5px',
    color: '#e8ecff',
    textShadow: '0 0 18px rgba(77, 216, 255, 0.55)',
  });

  const subtitle = document.createElement('div');
  subtitle.textContent = 'ステージをえらんでください';
  applyStyles(subtitle, {
    fontSize: '11px',
    fontWeight: '700',
    letterSpacing: '3px',
    color: '#8fa0d8',
  });
  heading.append(title, subtitle);

  const grid = document.createElement('div');
  grid.className = 'stage-grid';
  applyStyles(grid, {
    display: 'grid',
    gridTemplateColumns: 'repeat(10, 50px)',
    gap: '5px',
    justifyContent: 'center',
  });

  const buttons = {};
  for (let n = 1; n <= 100; n++) {
    const btn = makeButton('', 'stage-btn');
    btn.dataset.stage = String(n);
    applyStyles(btn, {
      width: '50px',
      height: '36px',
      margin: '0',
      padding: '2px',
      display: 'grid',
      gridTemplateRows: '13px 9px 8px',
      alignItems: 'center',
      justifyItems: 'center',
      borderRadius: '7px',
      border: '1px solid #35406f',
      background: '#202747',
      color: '#e8ecff',
      fontFamily: 'inherit',
      lineHeight: '1',
      cursor: 'pointer',
    });

    const num = document.createElement('span');
    num.textContent = String(n);
    applyStyles(num, {
      fontSize: '13px',
      fontWeight: '900',
    });

    const status = document.createElement('span');
    applyStyles(status, {
      fontSize: '10px',
      height: '11px',
      color: '#ffd75e',
    });

    const best = document.createElement('span');
    applyStyles(best, {
      fontSize: '8px',
      height: '10px',
      color: '#8fa0d8',
      fontWeight: '700',
    });

    btn.append(num, status, best);
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      callAction('selectStage', n);
      updateDom(state);
    });
    grid.appendChild(btn);
    buttons[n] = { btn, num, status, best };
  }

  const backBtn = makeButton('もどる', 'action-btn secondary');
  applyStyles(backBtn, {
    width: '170px',
    margin: '0',
    padding: '10px 16px',
    fontSize: '14px',
  });
  backBtn.addEventListener('click', () => {
    callAction('restart');
    updateDom(state);
  });

  const endlessBtn = makeButton('', 'stage-endless-btn');
  applyStyles(endlessBtn, {
    width: '520px',
    margin: '0',
    padding: '9px 12px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    borderRadius: '9px',
    border: '1px solid rgba(255, 94, 207, 0.55)',
    background: 'linear-gradient(135deg, rgba(120, 30, 110, 0.45), rgba(50, 20, 90, 0.5))',
    color: '#ffd7f2',
    fontFamily: 'inherit',
    fontWeight: '900',
    fontSize: '14px',
    letterSpacing: '2px',
    cursor: 'pointer',
    textShadow: '0 0 12px rgba(255, 94, 207, 0.6)',
  });
  const endlessBest = document.createElement('span');
  endlessBest.className = 'endless-best';
  applyStyles(endlessBest, {
    fontSize: '10px',
    fontWeight: '700',
    color: '#e8a9e0',
    letterSpacing: '1px',
  });
  endlessBtn.append('∞ エンドレス', endlessBest);
  endlessBtn.addEventListener('click', () => {
    if (!isFeatureUnlocked(state.meta, 'endless')) return;
    callAction('selectStage', 0);
    updateDom(state);
  });

  overlay.append(heading, endlessBtn, grid, backBtn);
  return { overlay, buttons, endlessBest };
}

function createStageWinOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'stagewin-overlay';
  applyStyles(overlay, {
    position: 'absolute',
    display: 'none',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '18px',
    zIndex: '12',
    borderRadius: '8px',
    background: 'rgba(5, 8, 20, 0.78)',
    boxShadow: 'inset 0 0 90px rgba(255, 215, 94, 0.08)',
    textAlign: 'center',
    pointerEvents: 'auto',
  });

  const title = document.createElement('div');
  title.textContent = 'STAGE CLEAR';
  applyStyles(title, {
    fontSize: '56px',
    fontWeight: '900',
    letterSpacing: '7px',
    color: '#ffd75e',
    textShadow: '0 0 24px rgba(255, 215, 94, 0.65), 0 4px 0 rgba(0, 0, 0, 0.45)',
  });

  const info = document.createElement('div');
  applyStyles(info, {
    fontSize: '20px',
    fontWeight: '800',
    color: '#e8ecff',
    letterSpacing: '2px',
  });

  const buttonRow = document.createElement('div');
  applyStyles(buttonRow, {
    display: 'flex',
    gap: '12px',
    justifyContent: 'center',
  });

  const nextBtn = makeButton('つぎへ', 'action-btn');
  applyStyles(nextBtn, {
    width: '170px',
    margin: '0',
    padding: '13px 18px',
    fontSize: '16px',
  });
  nextBtn.addEventListener('click', () => {
    callAction('nextStage');
    updateDom(state);
  });

  const stagesBtn = makeButton('ステージ選択', 'action-btn secondary');
  applyStyles(stagesBtn, {
    width: '170px',
    margin: '0',
    padding: '13px 18px',
    fontSize: '15px',
  });
  stagesBtn.addEventListener('click', () => {
    callAction('backToStages');
    updateDom(state);
  });

  const unlocksBox = document.createElement('div');
  applyStyles(unlocksBox, {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    alignItems: 'center',
  });

  buttonRow.append(nextBtn, stagesBtn);
  overlay.append(title, info, unlocksBox, buttonRow);
  return { overlay, info, nextBtn, stagesBtn, unlocksBox };
}

function createGrowthOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'growth-overlay';
  applyStyles(overlay, {
    position: 'fixed',
    inset: '0',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '18px',
    background: 'rgba(0, 0, 0, 0.7)',
    zIndex: '42',
  });

  const panel = document.createElement('div');
  panel.className = 'growth-panel';
  applyStyles(panel, {
    width: 'min(1120px, calc(100vw - 36px))',
    maxHeight: '86vh',
    overflowY: 'auto',
    background: '#1a2040',
    border: '1px solid #35406f',
    borderRadius: '12px',
    boxShadow: '0 14px 50px rgba(0, 0, 0, 0.55)',
    padding: '18px',
    color: '#e8ecff',
  });

  const head = document.createElement('div');
  applyStyles(head, {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: '12px',
    marginBottom: '12px',
  });

  const title = document.createElement('h2');
  title.textContent = '育成';
  applyStyles(title, {
    fontSize: '22px',
    letterSpacing: '1px',
    margin: '0',
  });

  const gp = document.createElement('div');
  applyStyles(gp, {
    color: '#ffd166',
    fontSize: '16px',
    fontWeight: '800',
  });
  head.append(title, gp);

  const rows = document.createElement('div');
  applyStyles(rows, {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
  });

  const growthRows = {};
  const statLabels = { dmg: '攻撃', range: '射程', speed: '速度' };

  for (const [type, def] of Object.entries(TOWER_TYPES)) {
    const row = document.createElement('div');
    row.className = 'growth-row';
    applyStyles(row, {
      display: 'flex',
      flexDirection: 'column',
      gap: '7px',
      background: '#252c52',
      borderRadius: '8px',
      padding: '9px 10px',
      border: '1px solid rgba(120, 160, 255, 0.12)',
      minWidth: '0',
    });

    const left = document.createElement('div');
    applyStyles(left, {
      display: 'flex',
      flexDirection: 'row',
      alignItems: 'center',
      gap: '8px',
      minWidth: '0',
    });

    const identity = document.createElement('div');
    applyStyles(identity, {
      display: 'flex',
      alignItems: 'center',
      gap: '7px',
    });
    const icon = document.createElement('span');
    icon.innerHTML = swatchSvg(type, def.color);
    applyStyles(icon, {
      width: '16px',
      height: '16px',
      display: 'inline-flex',
      flex: '0 0 auto',
    });
    const name = document.createElement('span');
    name.textContent = def.name ?? type;
    applyStyles(name, {
      fontSize: '13px',
      fontWeight: '800',
    });
    const lockNote = document.createElement('span');
    applyStyles(lockNote, {
      fontSize: '9px',
      color: '#9aa6d0',
      fontWeight: '800',
      marginLeft: '4px',
    });
    identity.append(icon, name, lockNote);

    const mastery = document.createElement('div');
    applyStyles(mastery, {
      fontSize: '12px',
      color: '#ffd166',
      fontWeight: '800',
    });

    const xpText = document.createElement('div');
    applyStyles(xpText, {
      fontSize: '10px',
      color: '#aab6e8',
    });

    const xpOuter = document.createElement('div');
    applyStyles(xpOuter, {
      flex: '1',
      minWidth: '40px',
      height: '7px',
      borderRadius: '5px',
      background: 'rgba(0, 0, 0, 0.38)',
      overflow: 'hidden',
      border: '1px solid rgba(120, 160, 255, 0.14)',
    });
    const xpFill = document.createElement('div');
    applyStyles(xpFill, {
      width: '0%',
      height: '100%',
      borderRadius: '5px',
      background: 'linear-gradient(90deg, #4dd8ff, #ffd75e)',
      boxShadow: '0 0 8px rgba(77, 216, 255, 0.5)',
    });
    xpOuter.appendChild(xpFill);

    const resetBtn = makeButton('リセット', 'action-btn secondary');
    applyStyles(resetBtn, {
      width: 'auto',
      flexShrink: '0',
      margin: '0',
      padding: '3px 8px',
      fontSize: '9px',
      height: 'auto',
    });
    resetBtn.addEventListener('click', () => {
      callAction('resetAllocType', type);
      updateDom(state);
    });

    left.append(identity, mastery, xpText, xpOuter, resetBtn);

    const allocWrap = document.createElement('div');
    applyStyles(allocWrap, {
      display: 'flex',
      flexDirection: 'column',
      gap: '5px',
      alignContent: 'start',
      justifyContent: 'center',
    });

    const allocRefs = {};
    for (const stat of ['dmg', 'range', 'speed']) {
      // 横1ライン式: [label][-1k][-100][-10][-1][count][+1][+10][+100][+1k][effect]
      // 全要素を同一ベースラインに揃えて「そろってない」感を解消する
      const cell = document.createElement('div');
      applyStyles(cell, {
        background: 'rgba(0, 0, 0, 0.18)',
        borderRadius: '7px',
        padding: '4px 8px',
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '6px',
        height: '28px',
      });

      const label = document.createElement('div');
      label.textContent = statLabels[stat];
      applyStyles(label, {
        width: '28px',
        flexShrink: '0',
        fontSize: '10px',
        color: '#8fa0d8',
        fontWeight: '800',
        letterSpacing: '1px',
        textAlign: 'left',
        lineHeight: '1',
      });

      const batchBtn = (labelText, delta, isMinus) => {
        const btn = makeButton(labelText, 'action-btn secondary');
        applyStyles(btn, {
          flex: '1',
          height: '20px',
          margin: '0',
          padding: '0',
          fontSize: '9px',
          fontWeight: '900',
          lineHeight: '1',
          minWidth: '0',
          borderRadius: '4px',
          color: isMinus ? '#ff9d9d' : '#8cffc1',
          borderColor: isMinus ? 'rgba(255, 120, 120, 0.3)' : 'rgba(77, 255, 166, 0.3)',
        });
        btn.addEventListener('click', () => {
          callAction('allocPoint', type, stat, delta);
          updateDom(state);
        });
        return btn;
      };

      const minusBtns = [];
      for (const [labelText, d] of [['-1k', -1000], ['-100', -100], ['-10', -10], ['-1', -1]]) {
        minusBtns.push(batchBtn(labelText, d, true));
      }
      const plusBtns = [];
      for (const [labelText, d] of [['+1', 1], ['+10', 10], ['+100', 100], ['+1k', 1000]]) {
        plusBtns.push(batchBtn(labelText, d, false));
      }

      const count = document.createElement('span');
      applyStyles(count, {
        width: '48px',
        flexShrink: '0',
        textAlign: 'center',
        fontSize: '12px',
        color: '#e8ecff',
        fontWeight: '800',
        lineHeight: '1',
      });

      const effect = document.createElement('div');
      applyStyles(effect, {
        width: '44px',
        flexShrink: '0',
        fontSize: '10px',
        color: '#4dffa6',
        fontWeight: '800',
        textAlign: 'left',
        lineHeight: '1',
      });

      cell.append(label, ...minusBtns, count, ...plusBtns, effect);
      allocWrap.appendChild(cell);
      allocRefs[stat] = { minusBtns, plusBtns, count, effect };
    }

    const skillWrap = document.createElement('div');
    applyStyles(skillWrap, {
      gridColumn: '1 / -1',
      display: 'flex',
      flexWrap: 'wrap',
      gap: '5px',
    });

    const skillRefs = [];
    const skillDefs = Array.isArray(SKILLS?.[type]) ? SKILLS[type] : [];
    for (let i = 0; i < 4; i++) {
      const skill = skillDefs[i] ?? { mlv: (i + 1) * 5, id: '', name: '未設定', desc: '' };
      const chip = document.createElement('div');
      chip.className = 'growth-skill';
      chip.textContent = `mlv${skill.mlv} ${skill.name}`;
      chip.title = `${skill.name}\n${skill.desc}`;
      applyStyles(chip, {
        fontSize: '10px',
        fontWeight: '800',
        padding: '4px 7px',
        borderRadius: '999px',
        border: '1px solid rgba(120, 160, 255, 0.16)',
        background: 'rgba(255, 255, 255, 0.04)',
        color: '#6f7a9d',
      });
      skillWrap.appendChild(chip);
      skillRefs.push({ el: chip, mlv: skill.mlv });
    }

    row.append(left, allocWrap, skillWrap);
    rows.appendChild(row);
    growthRows[type] = { mastery, xpText, xpFill, allocRefs, skillRefs, resetBtn, lockNote };
  }

  const closeBtn = makeButton('閉じる', 'action-btn secondary');
  applyStyles(closeBtn, {
    width: '100%',
    margin: '14px 0 0',
    padding: '10px',
  });
  closeBtn.addEventListener('click', () => {
    callAction('closeGrowth');
    updateDom(state);
  });

  overlay.addEventListener('click', (e) => {
    if (e.target !== overlay) return;
    callAction('closeGrowth');
    updateDom(state);
  });

  panel.append(head, rows, closeBtn);
  overlay.appendChild(panel);
  return { overlay, gp, rows: growthRows };
}

function updateStageSelect(state) {
  if (!els?.stageButtons) return;
  if (els.endlessBest) {
    const eLocked = !isFeatureUnlocked(state.meta, 'endless');
    const eb = state.meta?.endlessBest;
    const txt = eLocked
      ? `🔒 ステージ${featureUnlockStage('endless')}クリアで解放`
      : eb && eb.wave > 0 ? `BEST WAVE ${eb.wave} / ${eb.score}` : '無限のwaveに挑戦';
    if (cache.endlessBest !== txt) {
      cache.endlessBest = txt;
      els.endlessBest.textContent = txt;
    }
    if (cache.endlessLocked !== eLocked) {
      cache.endlessLocked = eLocked;
      els.endlessBest.parentElement.style.opacity = eLocked ? '0.45' : '';
      els.endlessBest.parentElement.style.cursor = eLocked ? 'not-allowed' : 'pointer';
    }
  }
  for (const entry of stageEntriesFor(state)) {
    const refs = els.stageButtons[entry.n];
    if (!refs) continue;

    const statusText = !entry.unlocked ? '🔒' : (entry.cleared ? '★' : '');
    const bestText = entry.cleared && entry.bestScore > 0 ? fmt(entry.bestScore) : '';
    const signature = `${entry.unlocked ? 1 : 0}|${entry.cleared ? 1 : 0}|${bestText}`;
    if (cache.stageButtons[entry.n] === signature) continue;
    cache.stageButtons[entry.n] = signature;

    refs.btn.disabled = !entry.unlocked;
    refs.status.textContent = statusText;
    refs.best.textContent = bestText;
    refs.btn.title = !entry.unlocked
      ? `STAGE ${entry.n} (locked)`
      : entry.cleared
        ? `STAGE ${entry.n} BEST ${fmt(entry.bestScore)}`
        : `STAGE ${entry.n}`;
    refs.status.style.color = entry.cleared ? '#ffd75e' : '#c4cdea';

    if (!entry.unlocked) {
      applyStyles(refs.btn, {
        background: 'rgba(35, 39, 62, 0.72)',
        borderColor: '#3a405c',
        color: '#66708f',
        cursor: 'not-allowed',
        opacity: '0.55',
        boxShadow: 'none',
      });
    } else if (entry.cleared) {
      applyStyles(refs.btn, {
        background: 'rgba(82, 224, 122, 0.16)',
        borderColor: '#52e07a',
        color: '#e8ecff',
        cursor: 'pointer',
        opacity: '1',
        boxShadow: '0 0 9px rgba(82, 224, 122, 0.22)',
      });
    } else {
      applyStyles(refs.btn, {
        background: '#202747',
        borderColor: '#4dd8ff',
        color: '#e8ecff',
        cursor: 'pointer',
        opacity: '1',
        boxShadow: '0 0 8px rgba(77, 216, 255, 0.16)',
      });
    }
  }
}

function updateStageWin(state) {
  if (!els?.stageWinInfo) return;
  setText(
    els.stageWinInfo,
    'stageWinInfo',
    `SCORE: ${fmt(state.score)}　／　WAVE: ${fmt(state.wave)}`,
  );

  // 新要素の解放通知
  if (els.stageWinUnlocks) {
    const unlocks = Array.isArray(state.unlockedNow) ? state.unlockedNow : [];
    const key = unlocks.map((u) => u.label).join('|');
    if (cache.stageWinUnlocks !== key) {
      cache.stageWinUnlocks = key;
      els.stageWinUnlocks.innerHTML = '';
      for (const u of unlocks) {
        const line = document.createElement('div');
        line.textContent = `✨ ${u.label} ✨`;
        applyStyles(line, {
          fontSize: '18px',
          fontWeight: '900',
          color: '#8cffc1',
          textShadow: '0 0 14px rgba(77, 255, 166, 0.6)',
          letterSpacing: '2px',
        });
        els.stageWinUnlocks.appendChild(line);
      }
    }
  }
}

function updateGrowth(state) {
  if (!els?.growthRows) return;
  const gp = gpInfoFor(state);
  setText(els.growthGp, 'growthGp', `GP残量: ${fmt(gp.available)} / 累計 ${fmt(gp.earned)}`);

  for (const [type, row] of Object.entries(els.growthRows)) {
    const rawXp = state.meta?.mastery?.[type];
    const progress = masteryProgress(Number.isFinite(rawXp) ? rawXp : 0);
    const alloc = allocationFor(state.meta, type);
    const locked = !isTowerUnlocked(state.meta, type);
    const skillSignature = row.skillRefs.map((skill) => (progress.level >= skill.mlv ? '1' : '0')).join('');
    const signature = [
      progress.xp,
      progress.level,
      progress.next,
      alloc.dmg,
      alloc.range,
      alloc.speed,
      gp.available,
      skillSignature,
      locked ? 1 : 0,
    ].join('|');
    if (cache.growth[type] === signature) continue;
    cache.growth[type] = signature;

    if (row.lockNote) {
      row.lockNote.textContent = locked ? `🔒 St.${towerUnlockStage(type)}で解放` : '';
    }
    row.mastery.textContent = `熟練Lv ${fmt(progress.level)}`;
    row.xpText.textContent = `XP ${fmt(progress.xp)} / ${fmt(progress.next)}`;
    row.xpFill.style.width = `${Math.round(progress.ratio * 1000) / 10}%`;

    let allocTotal = 0;
    for (const stat of ['dmg', 'range', 'speed']) {
      const refs = row.allocRefs[stat];
      const points = alloc[stat] ?? 0;
      allocTotal += points;
      refs.count.textContent = `${fmt(points)}pt`;
      refs.effect.textContent = `+${fmt(points * 2)}%`;
      for (const btn of refs.minusBtns) {
        btn.disabled = points <= 0;
        btn.style.opacity = btn.disabled ? '0.38' : '1';
        btn.style.cursor = btn.disabled ? 'not-allowed' : 'pointer';
      }
      for (const btn of refs.plusBtns) {
        btn.disabled = gp.available <= 0;
        btn.style.opacity = btn.disabled ? '0.38' : '1';
        btn.style.cursor = btn.disabled ? 'not-allowed' : 'pointer';
      }
    }
    if (row.resetBtn) {
      row.resetBtn.disabled = allocTotal <= 0;
      row.resetBtn.style.opacity = allocTotal <= 0 ? '0.38' : '1';
      row.resetBtn.style.cursor = allocTotal <= 0 ? 'not-allowed' : 'pointer';
    }

    for (const skill of row.skillRefs) {
      const unlocked = progress.level >= skill.mlv;
      applyStyles(skill.el, {
        background: unlocked ? 'rgba(255, 215, 94, 0.16)' : 'rgba(255, 255, 255, 0.04)',
        borderColor: unlocked ? 'rgba(255, 215, 94, 0.7)' : 'rgba(120, 160, 255, 0.16)',
        color: unlocked ? '#ffd75e' : '#6f7a9d',
        boxShadow: unlocked ? '0 0 8px rgba(255, 215, 94, 0.24)' : 'none',
      });
    }
  }
}

function createMetaShopOverlay(state) {
  const overlay = document.createElement('div');
  overlay.className = 'meta-shop-overlay';
  applyStyles(overlay, {
    position: 'fixed',
    inset: '0',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '18px',
    background: 'rgba(0, 0, 0, 0.68)',
    zIndex: '40',
  });

  const panel = document.createElement('div');
  applyStyles(panel, {
    width: 'min(460px, calc(100vw - 36px))',
    maxHeight: '82vh',
    overflowY: 'auto',
    background: '#1a2040',
    border: '1px solid #35406f',
    borderRadius: '12px',
    boxShadow: '0 14px 50px rgba(0, 0, 0, 0.55)',
    padding: '18px',
    color: '#e8ecff',
  });

  const head = document.createElement('div');
  applyStyles(head, {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: '12px',
    marginBottom: '12px',
  });

  const title = document.createElement('h2');
  title.textContent = 'メタショップ';
  applyStyles(title, {
    fontSize: '22px',
    letterSpacing: '1px',
  });

  const dp = document.createElement('div');
  applyStyles(dp, {
    color: '#ffd166',
    fontSize: '16px',
    fontWeight: '800',
  });
  head.append(title, dp);

  const rows = document.createElement('div');
  applyStyles(rows, {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
  });

  const perkRows = {};
  for (const [key, perk] of Object.entries(PERKS)) {
    const row = document.createElement('div');
    applyStyles(row, {
      display: 'grid',
      gridTemplateColumns: '1fr auto',
      gap: '8px 12px',
      alignItems: 'center',
      background: '#252c52',
      borderRadius: '8px',
      padding: '10px',
    });

    const textWrap = document.createElement('div');
    const name = document.createElement('div');
    name.textContent = perk.name ?? key;
    applyStyles(name, {
      fontSize: '14px',
      fontWeight: '800',
    });
    const desc = document.createElement('div');
    desc.textContent = perk.desc ?? '';
    applyStyles(desc, {
      fontSize: '12px',
      color: '#aab6e8',
      marginTop: '2px',
    });
    const rank = document.createElement('div');
    applyStyles(rank, {
      fontSize: '12px',
      color: '#ffd166',
      marginTop: '4px',
    });
    const cost = document.createElement('div');
    applyStyles(cost, {
      fontSize: '12px',
      color: '#c4cdea',
      marginTop: '2px',
    });
    textWrap.append(name, desc, rank, cost);

    const buyBtn = makeButton('購入', 'action-btn');
    applyStyles(buyBtn, {
      width: '86px',
      margin: '0',
      padding: '9px 10px',
      fontSize: '13px',
    });
    buyBtn.addEventListener('click', () => {
      buyPerkUi(state, key);
      updateDom(state);
    });

    row.append(textWrap, buyBtn);
    rows.appendChild(row);
    perkRows[key] = { rank, cost, buyBtn };
  }

  const closeBtn = makeButton('閉じる', 'action-btn secondary');
  applyStyles(closeBtn, {
    width: '100%',
    margin: '14px 0 0',
    padding: '10px',
  });
  closeBtn.addEventListener('click', () => {
    closeMetaShopUi();
    updateDom(state);
  });

  panel.append(head, rows, closeBtn);
  overlay.appendChild(panel);
  return { overlay, dp, perkRows };
}

export function initUI(state, canvas, actions) {
  uiActions = actions || {};
  overlayCanvas = canvas;
  fallbackMetaShopOpen = false;

  // ポートレート回転モード: 縦持ちモバイルでは body.rot-board を付け、
  // CSSが盤面を90°回転する(style.css末尾参照)。向き変更・リサイズで追従。
  const rotMedia = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(ROT_BOARD_QUERY) : null;
  const syncRotBoard = () => document.body.classList.toggle('rot-board', !!(rotMedia && rotMedia.matches));
  syncRotBoard();
  if (rotMedia) {
    if (rotMedia.addEventListener) rotMedia.addEventListener('change', syncRotBoard);
    else if (rotMedia.addListener) rotMedia.addListener(syncRotBoard);
  }

  const root = document.getElementById('ui');
  root.textContent = '';

  const app = canvas.parentElement;
  if (app) app.style.position = 'relative';
  const overlayParent = app || document.body;

  const hud = document.createElement('div');
  hud.className = 'hud';
  applyStyles(hud, {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  });

  const hudStats = document.createElement('div');
  applyStyles(hudStats, {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '6px',
  });
  const hudGold = document.createElement('span');
  const hudLives = document.createElement('span');
  const hudWave = document.createElement('span');
  const hudScore = document.createElement('span');
  hudStats.append(hudGold, hudLives, hudWave, hudScore);

  const hudButtons = document.createElement('div');
  applyStyles(hudButtons, {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '6px',
  });

  const pauseBtn = makeButton('⏸', 'action-btn secondary');
  pauseBtn.title = 'ポーズ (P)';
  applyStyles(pauseBtn, {
    width: '38px',
    margin: '0',
    padding: '5px 0',
    fontSize: '16px',
    lineHeight: '1',
  });
  pauseBtn.addEventListener('click', () => {
    callAction('togglePause');
    updateDom(state);
  });

  const muteBtn = makeButton('🔊', 'action-btn secondary');
  muteBtn.title = 'ミュート切替';
  applyStyles(muteBtn, {
    width: '38px',
    margin: '0',
    padding: '5px 0',
    fontSize: '15px',
    lineHeight: '1',
  });
  muteBtn.addEventListener('click', () => {
    toggleMuteUi(state);
    updateDom(state);
  });

  hudButtons.append(pauseBtn, muteBtn);
  hud.append(hudStats, hudButtons);

  const wavePreview = document.createElement('div');
  wavePreview.className = 'wave-preview';
  applyStyles(wavePreview, {
    display: 'none',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '6px',
    background: '#1a2040',
    borderRadius: '8px',
    padding: '7px 9px',
    fontSize: '12px',
  });

  const shopPanel = document.createElement('div');
  shopPanel.className = 'panel shop-panel';
  const shopTitle = document.createElement('h3');
  shopTitle.textContent = 'ショップ';
  shopPanel.appendChild(shopTitle);

  const shopButtons = {};
  for (const [type, def] of Object.entries(TOWER_TYPES)) {
    const btn = makeButton('', 'shop-btn');
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.innerHTML = swatchSvg(type, def.color);

    const labelWrap = document.createElement('span');
    applyStyles(labelWrap, {
      display: 'flex',
      flexDirection: 'column',
      minWidth: '0',
      flex: '1',
    });
    const name = document.createElement('span');
    name.textContent = def.name;
    const mastery = document.createElement('span');
    applyStyles(mastery, {
      fontSize: '10px',
      color: '#8fa0d8',
      lineHeight: '1.2',
      marginTop: '2px',
      whiteSpace: 'nowrap',
    });
    labelWrap.append(name, mastery);

    const price = document.createElement('span');
    price.className = 'price';
    price.textContent = `${def.cost}G`;
    btn.append(swatch, labelWrap, price);
    // ロック表示用のバッジ
    const lockChip = document.createElement('div');
    lockChip.className = 'lock-chip';
    applyStyles(lockChip, {
      fontSize: '9px',
      fontWeight: '800',
      color: '#9aa6d0',
      lineHeight: '1.2',
      marginTop: '1px',
    });

    btn.addEventListener('click', () => {
      if (!isTowerUnlocked(state.meta, type)) {
        state.msg = `${def.name}はステージ${towerUnlockStage(type)}クリアで解放`;
        updateDom(state);
        return;
      }
      if (!boardInteractive(state)) return;
      if (state.gold < towerCost(state, type)) return;
      state.placingType = state.placingType === type ? null : type;
      safeSfx('click');
      updateDom(state);
    });
    labelWrap.append(name, mastery, lockChip);
    shopButtons[type] = { btn, price, mastery, lockChip };
    shopPanel.appendChild(btn);
  }

  const msg = document.createElement('div');
  msg.className = 'msg';

  const startBtn = makeButton('WAVE開始', 'action-btn');
  startBtn.addEventListener('click', () => {
    callAction('startWave');
    updateDom(state);
  });

  const speedBtn = makeButton('速度 x1', 'action-btn secondary');
  speedBtn.addEventListener('click', () => {
    callAction('toggleSpeed');
    updateDom(state);
  });

  const autoBtn = makeButton('AUTO', 'action-btn secondary');
  autoBtn.addEventListener('click', () => {
    callAction('toggleAutoWave');
    updateDom(state);
  });

  const selPanel = document.createElement('div');
  selPanel.className = 'panel';
  selPanel.style.display = 'none';
  const selTitle = document.createElement('h3');
  selTitle.textContent = 'タワー';
  const selInfo = document.createElement('div');
  selInfo.id = 'sel-info';
  selInfo.style.whiteSpace = 'pre-line';
  const upgradeBtn = makeButton('強化', 'action-btn');
  const mergeBtn = makeButton('合成', 'action-btn secondary');
  const sellBtn = makeButton('売却', 'action-btn danger');
  upgradeBtn.addEventListener('click', () => {
    callAction('upgrade');
    updateDom(state);
  });
  mergeBtn.addEventListener('click', () => {
    callAction('merge');
    updateDom(state);
  });
  sellBtn.addEventListener('click', () => {
    callAction('sell');
    updateDom(state);
  });
  const selBtnRow = document.createElement('div');
  selBtnRow.className = 'ctrl-row';
  selBtnRow.append(upgradeBtn, mergeBtn, sellBtn);
  selPanel.append(selTitle, selInfo, selBtnRow);

  const ctrlRow = document.createElement('div');
  ctrlRow.className = 'ctrl-row';
  ctrlRow.append(startBtn, speedBtn, autoBtn);
  root.append(hud, wavePreview, shopPanel, msg, ctrlRow, selPanel);

  const titleParts = createTitleOverlay(state);
  const gameOverParts = createGameOverOverlay(state);
  const stageSelectParts = createStageSelectOverlay(state);
  const stageWinParts = createStageWinOverlay(state);
  const metaShopParts = createMetaShopOverlay(state);
  const growthParts = createGrowthOverlay(state);
  overlayParent.append(
    titleParts.overlay,
    gameOverParts.overlay,
    stageSelectParts.overlay,
    stageWinParts.overlay,
    metaShopParts.overlay,
    growthParts.overlay,
  );

  els = {
    uiRoot: root,
    hudGold,
    hudLives,
    hudWave,
    hudScore,
    pauseBtn,
    muteBtn,
    wavePreview,
    shopButtons,
    msg,
    startBtn,
    speedBtn,
    autoBtn,
    selPanel,
    selInfo,
    upgradeBtn,
    mergeBtn,
    sellBtn,
    titleOverlay: titleParts.overlay,
    titleBest: titleParts.best,
    titleGrowthBtn: titleParts.growthBtn,
    titleMetaBtn: titleParts.metaBtn,
    gameOverOverlay: gameOverParts.overlay,
    restartBtn: gameOverParts.restartBtn,
    metaShopOverlay: metaShopParts.overlay,
    metaDp: metaShopParts.dp,
    perkRows: metaShopParts.perkRows,
    stageSelectOverlay: stageSelectParts.overlay,
    stageButtons: stageSelectParts.buttons,
    endlessBest: stageSelectParts.endlessBest,
    stageWinOverlay: stageWinParts.overlay,
    stageWinInfo: stageWinParts.info,
    stageWinUnlocks: stageWinParts.unlocksBox,
    growthOverlay: growthParts.overlay,
    growthGp: growthParts.gp,
    growthRows: growthParts.rows,
  };
  cache = {
    shop: {},
    perks: {},
    growth: {},
    stageButtons: {},
    selVisible: null,
    overlayLayout: '',
    uiVisible: null,
    wavePreviewVisible: null,
    wavePreviewSignature: null,
  };

  canvas.addEventListener('mousemove', (e) => {
    setHover(canvasPoint(canvas, e));
  });

  canvas.addEventListener('mouseleave', () => {
    hover.inside = false;
    hover.tx = -1;
    hover.ty = -1;
  });

  canvas.addEventListener('click', (e) => {
    if (e.button !== 0) return;
    if (!boardInteractive(state)) return;

    const pos = canvasPoint(canvas, e);
    setHover(pos);
    const target = towerAt(state, pos.x, pos.y);

    if (state.mergeSource) {
      if (target && canMerge(state.mergeSource, target)) {
        if (mergeTowers(state, state.mergeSource, target)) {
          state.mergeSource = null;
        }
      } else {
        state.msg = '合成できません';
        safeSfx('error');
      }
      updateDom(state);
      return;
    }

    if (state.placingType) {
      const ok = hover.inside
        && hasAction('canPlace')
        && callAction('canPlace', pos.tx, pos.ty)
        && hasAction('placeTower')
        && callAction('placeTower', state.placingType, pos.tx, pos.ty);
      if (!ok) {
        state.msg = 'そこには置けません';
        safeSfx('error');
      }
      updateDom(state);
      return;
    }

    state.selected = target;
    updateDom(state);
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    state.placingType = null;
    state.selected = null;
    state.mergeSource = null;
    updateDom(state);
  });

  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key !== 'p' && e.key !== 'P' && e.key !== 'Pause') return;
    if (state.phase !== 'build' && state.phase !== 'wave' && state.phase !== 'paused') return;
    e.preventDefault();
    callAction('togglePause');
    updateDom(state);
  });

  updateDom(state);
}

function updateWavePreview(state) {
  const normalized = normalizeWaveComp(state.waveComp);
  const visible = normalized.length > 0;
  setVisible(els.wavePreview, 'wavePreviewVisible', visible, 'flex');
  if (!visible) {
    cache.wavePreviewSignature = null;
    return;
  }

  const signature = normalized.map(({ type, count }) => `${type}:${count}`).join('|');
  if (cache.wavePreviewSignature === signature) return;
  cache.wavePreviewSignature = signature;

  els.wavePreview.textContent = '';
  const label = document.createElement('span');
  label.textContent = '次WAVE';
  applyStyles(label, {
    color: '#8fa0d8',
    fontWeight: '800',
    marginRight: '2px',
  });
  els.wavePreview.appendChild(label);

  for (const { type, count } of normalized) {
    const def = ENEMY_TYPES[type] || { color: '#ffffff' };
    const item = document.createElement('span');
    applyStyles(item, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      padding: '2px 5px',
      borderRadius: '5px',
      background: type === 'boss' ? 'rgba(255, 49, 49, 0.24)' : 'rgba(255, 255, 255, 0.05)',
      border: type === 'boss' ? '1px solid #ff3131' : '1px solid transparent',
      color: type === 'boss' ? '#ff6b6b' : '#e8ecff',
      fontWeight: type === 'boss' ? '900' : '600',
    });

    const icon = document.createElement('span');
    icon.innerHTML = swatchSvg(type, def.color);
    applyStyles(icon, {
      width: '16px',
      height: '16px',
      display: 'inline-flex',
    });

    const countEl = document.createElement('span');
    countEl.textContent = `×${count}`;
    item.append(icon, countEl);
    els.wavePreview.appendChild(item);
  }
}

function normalizeWaveComp(comp) {
  const result = [];
  const indexByType = new Map();
  if (!Array.isArray(comp)) return result;

  for (const entry of comp) {
    let type = null;
    let count = 1;
    if (typeof entry === 'string') {
      type = entry;
    } else if (entry && typeof entry.type === 'string') {
      type = entry.type;
      if (typeof entry.count === 'number' && Number.isFinite(entry.count)) count = entry.count;
    }
    if (!type || count <= 0) continue;

    if (indexByType.has(type)) {
      result[indexByType.get(type)].count += count;
    } else {
      indexByType.set(type, result.length);
      result.push({ type, count });
    }
  }
  return result;
}

function updateMetaShop(state) {
  const meta = state.meta;
  const dp = meta?.dp ?? 0;
  setText(els.metaDp, 'metaDp', `DP: ${fmt(dp)}`);

  for (const [key, row] of Object.entries(els.perkRows)) {
    const perk = PERKS[key];
    if (!perk) continue;
    const maxRank = perk.maxRank ?? 0;
    const rank = clamp(meta?.perks?.[key] ?? 0, 0, maxRank);
    const maxed = rank >= maxRank;
    const cost = maxed ? 0 : perkCost(key, rank);
    const disabled = maxed || dp < cost;

    const rankText = `rank ${rank}/${maxRank}`;
    const costText = maxed ? 'MAX' : `次rank: ${fmt(cost)} DP`;
    const buttonText = maxed ? 'MAX' : '購入';
    const keySig = `${rankText}|${costText}|${buttonText}|${disabled ? 1 : 0}`;
    if (cache.perks[key] === keySig) continue;
    cache.perks[key] = keySig;

    row.rank.textContent = rankText;
    row.cost.textContent = costText;
    row.buyBtn.textContent = buttonText;
    row.buyBtn.disabled = disabled;
    row.buyBtn.style.opacity = disabled ? '0.42' : '1';
    row.buyBtn.style.cursor = disabled ? 'not-allowed' : 'pointer';
  }
}

function updateDom(state) {
  if (!els) return;
  layoutCanvasOverlays();

  // タイトルの機能ボタンのロック状態
  if (els.titleGrowthBtn) {
    const gLocked = !isFeatureUnlocked(state.meta, 'growth');
    const gLabel = gLocked ? `育成 🔒St.${featureUnlockStage('growth')}` : '育成';
    setText(els.titleGrowthBtn, 'titleGrowth', gLabel);
    if (cache.titleGLocked !== gLocked) {
      cache.titleGLocked = gLocked;
      els.titleGrowthBtn.disabled = gLocked;
      els.titleGrowthBtn.style.opacity = gLocked ? '0.45' : '';
    }
    const mLocked = !isFeatureUnlocked(state.meta, 'metashop');
    const mLabel = mLocked ? `メタショップ 🔒St.${featureUnlockStage('metashop')}` : 'メタショップ';
    setText(els.titleMetaBtn, 'titleMeta', mLabel);
    if (cache.titleMLocked !== mLocked) {
      cache.titleMLocked = mLocked;
      els.titleMetaBtn.disabled = mLocked;
      els.titleMetaBtn.style.opacity = mLocked ? '0.45' : '';
    }
  }

  setText(els.hudGold, 'gold', `金${fmt(state.gold)}`);
  setText(els.hudLives, 'lives', `命${fmt(state.lives)}`);
  setText(els.hudWave, 'wave', `波${fmt(state.wave)}`);
  setText(els.hudScore, 'score', `点${fmt(state.score)}`);
  setText(els.msg, 'msg', state.msg || '');
  setText(els.speedBtn, 'speed', `速度 x${state.speed}`);
  setText(els.pauseBtn, 'pause', state.phase === 'paused' ? '▶' : '⏸');

  const muted = typeof state.muted === 'boolean' ? state.muted : isMuted();
  setText(els.muteBtn, 'muted', muted ? '🔇' : '🔊');

  const startDisabled = state.phase !== 'build';
  if (cache.startDisabled !== startDisabled) {
    cache.startDisabled = startDisabled;
    els.startBtn.disabled = startDisabled;
  }

  // オートウェーブ: カウントダウンをボタンに表示
  const timer = state.autoWaveTimer ?? 0;
  const startLabel = timer > 0 && state.phase === 'build'
    ? `WAVE開始(${Math.ceil(timer / 1000)})`
    : 'WAVE開始';
  setText(els.startBtn, 'startLabel', startLabel);

  // AUTOボタンの状態表示
  const autoOn = state.autoWave !== false;
  const autoLabel = autoOn ? 'AUTO:ON' : 'AUTO:OFF';
  setText(els.autoBtn, 'autoLabel', autoLabel);
  if (cache.autoOn !== autoOn) {
    cache.autoOn = autoOn;
    els.autoBtn.style.borderColor = autoOn ? 'rgba(77, 255, 166, 0.55)' : '';
    els.autoBtn.style.color = autoOn ? '#8cffc1' : '';
  }

  const pauseDisabled = state.phase !== 'build' && state.phase !== 'wave' && state.phase !== 'paused';
  if (cache.pauseDisabled !== pauseDisabled) {
    cache.pauseDisabled = pauseDisabled;
    els.pauseBtn.disabled = pauseDisabled;
  }

  const interactive = boardInteractive(state);
  for (const [type, entry] of Object.entries(els.shopButtons)) {
    const active = state.placingType === type;
    const cost = towerCost(state, type);
    const locked = !isTowerUnlocked(state.meta, type);
    const disabled = locked || !interactive || state.gold < cost;
    const costText = locked ? '🔒' : `${fmt(cost)}G`;
    const masteryText = masteryLabel(state, type);
    const lockText = locked ? `St.${towerUnlockStage(type)}で解放` : '';
    const key = `${active ? 1 : 0}:${disabled ? 1 : 0}:${costText}:${masteryText}:${locked ? 1 : 0}`;
    if (cache.shop[type] !== key) {
      cache.shop[type] = key;
      entry.btn.classList.toggle('active', active);
      entry.btn.classList.toggle('disabled', disabled);
      entry.btn.classList.toggle('locked', locked);
      entry.btn.disabled = false; // ロック時もクリックで条件メッセージを出したいのでdisabledにしない
      entry.btn.style.opacity = locked ? '0.45' : '';
      entry.price.textContent = costText;
      if (entry.lockChip) entry.lockChip.textContent = lockText;
      entry.mastery.textContent = masteryText;
    }
  }

  updateWavePreview(state);

  const best = state.meta?.best ?? { wave: 0, score: 0 };
  setText(
    els.titleBest,
    'titleBest',
    `ハイスコア: WAVE ${fmt(best.wave ?? 0)} / SCORE ${fmt(best.score ?? 0)}`,
  );
  // 非ゲーム画面(タイトル/ステージ選択/クリア/オーバー)はUIパネル全体を隠す
  const inGame = state.phase === 'build' || state.phase === 'wave' || state.phase === 'paused';
  setVisible(els.uiRoot, 'uiVisible', inGame, 'flex');
  document.body.classList.toggle('menu-phase', !inGame);

  setVisible(els.titleOverlay, 'titleVisible', state.phase === 'title', 'flex');
  setVisible(els.gameOverOverlay, 'gameOverVisible', state.phase === 'over', 'flex');
  setVisible(els.stageSelectOverlay, 'stageSelectVisible', state.phase === 'stageselect', 'flex');
  setVisible(els.stageWinOverlay, 'stageWinVisible', state.phase === 'stagewin', 'flex');
  if (state.phase === 'stageselect') updateStageSelect(state);
  if (state.phase === 'stagewin') updateStageWin(state);

  if (state.phase !== 'title') fallbackMetaShopOpen = false;
  const metaOpen = isMetaShopOpen(state);
  setVisible(els.metaShopOverlay, 'metaShopVisible', metaOpen, 'flex');
  if (metaOpen) updateMetaShop(state);

  const growthOpen = state.growthOpen === true;
  setVisible(els.growthOverlay, 'growthVisible', growthOpen, 'flex');
  if (growthOpen) updateGrowth(state);

  const selected = state.selected;
  const visible = !!selected;
  if (cache.selVisible !== visible) {
    cache.selVisible = visible;
    els.selPanel.style.display = visible ? '' : 'none';
  }
  if (!selected) return;

  const def = TOWER_TYPES[selected.type];
  const stats = statsFor(state, selected.type, selected.level);
  const cost = upgradeCost(selected);
  const info = [
    `${def ? def.name : selected.type} レベル${selected.level}`,
    `攻撃力: ${fmt(stats.damage)}`,
    `射程: ${fmt(stats.range)}`,
    `攻撃速度: ${fmt(stats.rate)}/秒`,
    `強化コスト: ${cost > 0 ? `${fmt(cost)}G` : 'MAX'}`,
  ].join('\n');
  setText(els.selInfo, 'selInfo', info);
}

function polygon(ctx, x, y, radius, sides) {
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / sides;
    const px = x + Math.cos(a) * radius;
    const py = y + Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function starPath(ctx, x, y, size) {
  const inner = size * 0.45;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? size : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawShape(ctx, kind, x, y, size, color) {
  ctx.save();
  ctx.fillStyle = color || '#ffffff';

  // supportは塗りつぶし図形ではなく、円環+中央十字を線で構成する
  if (kind === 'support') {
    ctx.strokeStyle = color || '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, size * 0.22);
    ctx.beginPath();
    ctx.arc(x, y, size * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.6, size * 0.16);
    ctx.beginPath();
    ctx.moveTo(x - size * 0.42, y);
    ctx.lineTo(x + size * 0.42, y);
    ctx.moveTo(x, y - size * 0.42);
    ctx.lineTo(x, y + size * 0.42);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  if (kind === 'triangle') {
    polygon(ctx, x, y, size, 3);
  } else if (kind === 'square' || kind === 'boss') {
    ctx.rect(x - size, y - size, size * 2, size * 2);
  } else if (kind === 'diamond') {
    polygon(ctx, x, y, size, 4);
  } else if (kind === 'pentagon') {
    polygon(ctx, x, y, size, 5);
  } else if (kind === 'hexagon') {
    polygon(ctx, x, y, size, 6);
  } else if (kind === 'star') {
    starPath(ctx, x, y, size);
  } else if (kind === 'machinegun') {
    // 横向きバレル: 太い機関部 + 右へ突き出る小さい銃口
    ctx.rect(x - size * 0.95, y - size * 0.42, size * 1.42, size * 0.84);
    ctx.rect(x + size * 0.34, y - size * 0.23, size * 0.78, size * 0.46);
  } else {
    ctx.arc(x, y, size, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();
}

function drawBackground(ctx) {
  for (let ty = 0; ty < ROWS; ty++) {
    for (let tx = 0; tx < COLS; tx++) {
      ctx.fillStyle = (tx + ty) % 2 === 0 ? '#12162b' : '#151a33';
      ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
    }
  }
  // ビネット: 周辺を落として中央に視線を集める
  const w = COLS * TILE;
  const h = ROWS * TILE;
  const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.34, w / 2, h / 2, h * 0.95);
  g.addColorStop(0, 'rgba(4, 6, 14, 0)');
  g.addColorStop(1, 'rgba(4, 6, 14, 0.55)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function drawPath(ctx, path, timeMs = 0) {
  const points = path && path.points ? path.points : [];
  if (!points.length) return;

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  };

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 外縁の発光
  ctx.strokeStyle = 'rgba(90, 120, 255, 0.16)';
  ctx.lineWidth = TILE * 0.86;
  trace();
  ctx.stroke();

  // 本体
  ctx.strokeStyle = '#232a4d';
  ctx.lineWidth = TILE * 0.7;
  trace();
  ctx.stroke();

  // 内側のハイライト
  ctx.strokeStyle = 'rgba(140, 170, 255, 0.10)';
  ctx.lineWidth = TILE * 0.4;
  trace();
  ctx.stroke();

  // 進行方向に流れる破線(敵の進路が直感的に読める)
  ctx.strokeStyle = 'rgba(160, 200, 255, 0.35)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 22]);
  ctx.lineDashOffset = -((timeMs / 1000) * 40) % 32;
  trace();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const goal = points[points.length - 1];
  ctx.save();
  ctx.strokeStyle = '#ffd166';
  ctx.fillStyle = '#ffd166';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(goal.x, goal.y + 14);
  ctx.lineTo(goal.x, goal.y - 16);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(goal.x, goal.y - 16);
  ctx.lineTo(goal.x + 15, goal.y - 10);
  ctx.lineTo(goal.x, goal.y - 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRangeCircle(ctx, x, y, range, color) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, range, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.1;
  ctx.fill();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawSupportAuras(state, ctx) {
  for (const tower of state.towers ?? []) {
    if (!tower || tower.type !== 'support') continue;
    const stats = statsFor(state, tower.type, tower.level || 1);
    let range = Number.isFinite(tower.auraRange) ? tower.auraRange : (stats.range ?? 0);

    // mlv10の sp_wide は towers.js 側で aura 半径 x1.3 として扱われるため、表示も同じ実効半径に合わせる。
    if (!Number.isFinite(tower.auraRange) && typeof state.skillLookup === 'function') {
      try {
        const skills = state.skillLookup(tower.type);
        const hasWide = skills && typeof skills.has === 'function'
          ? skills.has('sp_wide')
          : Array.isArray(skills) && skills.includes('sp_wide');
        if (hasWide) range *= 1.3;
      } catch {
        // skillLookup未整備でもaura表示自体は止めない
      }
    }

    range = Math.max(0, range);
    if (range <= 0) continue;

    ctx.save();
    ctx.beginPath();
    ctx.arc(tower.x, tower.y, range, 0, Math.PI * 2);
    ctx.fillStyle = '#e8f4ff';
    ctx.globalAlpha = 0.06;
    ctx.fill();
    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = '#e8f4ff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
}

function drawTowers(state, ctx) {
  const t = state.timeMs ?? 0;
  for (const tower of state.towers) {
    const def = TOWER_TYPES[tower.type];
    const level = Math.max(1, tower.level || 1);
    const color = def ? def.color : '#ffffff';

    // Lv3+ オーラ: 時間で脈動する
    if (level >= 3) {
      ctx.save();
      ctx.globalAlpha = 0.1 + level * 0.02 + Math.sin(t / 280 + tower.x) * 0.05;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tower.x, tower.y, 22 + Math.sin(t / 280 + tower.y) * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 発光レイヤー(2重描きで光を強める)
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 9 + level * 3;
    drawShape(ctx, tower.type, tower.x, tower.y, 16, color);
    drawShape(ctx, tower.type, tower.x, tower.y, 16, color);
    ctx.restore();

    // くっきり本体
    drawShape(ctx, tower.type, tower.x, tower.y, 16, color);

    // 中央に向かう奥行き(内側を少し暗く)
    ctx.save();
    ctx.globalAlpha = 0.3;
    drawShape(ctx, tower.type, tower.x, tower.y + 1.5, 10, '#060912');
    ctx.restore();

    // 白いコア
    ctx.save();
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 6;
    drawShape(ctx, 'circle', tower.x, tower.y, 3, '#ffffff');
    ctx.restore();

    const pipW = 5;
    const gap = 2;
    const total = level * pipW + (level - 1) * gap;
    for (let i = 0; i < level; i++) {
      const px = tower.x - total / 2 + pipW / 2 + i * (pipW + gap);
      drawShape(ctx, 'square', px, tower.y + 20, pipW / 2, '#ffd166');
    }
  }
}

function drawEnemies(state, ctx) {
  for (const enemy of state.enemies) {
    if (enemy.alive === false) continue;
    const def = ENEMY_TYPES[enemy.type] || { color: '#ffffff', size: 12 };
    const size = enemy.size ?? def.size;
    const color = enemy.color ?? def.color;
    const slowed = enemy.slowUntil && (state.timeMs ?? 0) < enemy.slowUntil;

    ctx.save();
    ctx.shadowColor = slowed ? 'rgba(141, 216, 255, 0.95)' : color;
    ctx.shadowBlur = slowed ? 16 : 9;
    drawShape(ctx, enemy.type, enemy.x, enemy.y, size, color);
    ctx.restore();

    // 内側の暗部で立体感
    ctx.save();
    ctx.globalAlpha = 0.28;
    drawShape(ctx, enemy.type, enemy.x, enemy.y + 1, size * 0.55, '#060912');
    ctx.restore();

    const ratio = clamp(enemy.hp / enemy.maxHp, 0, 1);
    const bx = enemy.x - 12;
    const by = enemy.y - size - 10;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(bx, by, 24, 4);
    ctx.fillStyle = `hsl(${120 * ratio}, 80%, 55%)`;
    ctx.fillRect(bx, by, 24 * ratio, 4);
  }
}

function drawProjectiles(state, ctx) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of state.projectiles) {
    const color = p.color || (TOWER_TYPES[p.kind] && TOWER_TYPES[p.kind].color) || '#ffffff';
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    drawShape(ctx, p.kind, p.x, p.y, p.size || 4, color);
    drawShape(ctx, p.kind, p.x, p.y, p.size || 4, color);
    ctx.restore();
    // 白熱したコア
    drawShape(ctx, 'circle', p.x, p.y, (p.size || 4) * 0.45, '#ffffff');
  }
  ctx.restore();
}

function particleAlpha(p) {
  if (typeof p.maxLife === 'number' && p.maxLife > 0) return clamp(p.life / p.maxLife, 0, 1);
  if (!particleMaxLife.has(p) && p.life <= 1) return clamp(p.life, 0, 1);
  let max = particleMaxLife.get(p) || 0;
  if (p.life > max) {
    max = p.life;
    particleMaxLife.set(p, max);
  }
  return max > 0 ? clamp(p.life / max, 0, 1) : 0;
}

function drawParticles(state, ctx) {
  for (const p of state.particles) {
    ctx.save();
    ctx.globalAlpha = particleAlpha(p);
    drawShape(ctx, 'circle', p.x, p.y, p.size || 3, p.color || '#ffffff');
    ctx.restore();
  }
}

function drawBolts(state, ctx) {
  const bolts = state.bolts ?? [];
  if (!bolts.length) return;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const b of bolts) {
    if (!b) continue;
    const maxLife = typeof b.maxLife === 'number' && b.maxLife > 0 ? b.maxLife : 1;
    const alpha = clamp((typeof b.life === 'number' ? b.life : 0) / maxLife, 0, 1);
    if (alpha <= 0) continue;

    const x1 = b.x1 || 0;
    const y1 = b.y1 || 0;
    const x2 = b.x2 || 0;
    const y2 = b.y2 || 0;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);

    ctx.globalAlpha = alpha;
    ctx.strokeStyle = b.color || '#ffffff';
    ctx.lineWidth = b.width || 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (len > 1) {
      const nx = -dy / len;
      const ny = dx / len;
      const segs = len > 60 ? 4 : 3;
      const amp = clamp(len * 0.12, 3, 14);
      const jitter = Array.isArray(b.jitter) ? b.jitter : [];
      for (let i = 1; i < segs; i++) {
        const t = i / segs;
        const j = typeof jitter[i - 1] === 'number' ? jitter[i - 1] : 0.5;
        const off = (j * 2 - 1) * amp;
        ctx.lineTo(x1 + dx * t + nx * off, y1 + dy * t + ny * off);
      }
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFloatTexts(state, ctx) {
  const texts = state.floatTexts ?? [];
  if (!texts.length) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const text of texts) {
    if (!text) continue;
    const maxLife = typeof text.maxLife === 'number' && text.maxLife > 0 ? text.maxLife : 1;
    const alpha = clamp((typeof text.life === 'number' ? text.life : 0) / maxLife, 0, 1);
    if (alpha <= 0) continue;
    const crit = text.crit === true;
    const size = crit ? Math.max(16, text.size ?? 12) : (text.size ?? 12);
    const value = String(text.text ?? '');

    ctx.globalAlpha = alpha;
    ctx.font = `bold ${size}px sans-serif`;
    ctx.lineWidth = Math.max(2, size / 5);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
    const fillColor = crit ? '#ffd75e' : (text.color || '#ffffff');
    drawTextRot(ctx, (tx, ty) => {
      ctx.strokeText(value, tx, ty);
      ctx.fillStyle = fillColor;
      ctx.fillText(value, tx, ty);
    }, text.x, text.y);
  }
  ctx.restore();
}

function placingInfo(state) {
  if (!state.placingType || !hover.inside || !uiActions) return null;
  const type = state.placingType;
  const x = hover.tx * TILE + TILE / 2;
  const y = hover.ty * TILE + TILE / 2;
  const startLevel = typeof state.startLevelFor === 'function'
    ? state.startLevelFor(type)
    : state.meta ? towerStartLevel(state.meta, type) : 1;
  return {
    type,
    tx: hover.tx,
    ty: hover.ty,
    x,
    y,
    ok: hasAction('canPlace') ? !!callAction('canPlace', hover.tx, hover.ty) : false,
    range: statsFor(state, type, startLevel).range,
  };
}

function drawGhost(ctx, info) {
  const def = TOWER_TYPES[info.type];
  ctx.save();
  ctx.globalAlpha = 0.45;
  drawShape(ctx, info.type, info.x, info.y, 16, def ? def.color : '#ffffff');
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = info.ok ? '#52e07a' : '#ff5d5d';
  ctx.lineWidth = 2;
  ctx.strokeRect(info.tx * TILE + 1, info.ty * TILE + 1, TILE - 2, TILE - 2);
  ctx.restore();
}

function drawMergeFrames(state, ctx) {
  if (!state.mergeSource) return;
  ctx.save();
  ctx.strokeStyle = '#52e07a';
  ctx.lineWidth = 2;
  for (const tower of state.towers) {
    if (canMerge(state.mergeSource, tower)) {
      ctx.strokeRect(tower.tx * TILE + 3, tower.ty * TILE + 3, TILE - 6, TILE - 6);
    }
  }
  ctx.restore();
}

function drawBossHpBar(state, ctx) {
  const boss = (state.enemies ?? []).find((enemy) => enemy.type === 'boss' && enemy.alive !== false);
  if (!boss) return;

  const ratio = clamp((boss.hp ?? 0) / (boss.maxHp || 1), 0, 1);

  ctx.save();
  if (rotBoard()) {
    // 回転表示では板面左端の縦バーが見た目上「画面上端の横バー」になる
    // (板面 +y 方向が視覚の -x。板面下端側から埋めると視覚では左から埋まる)
    const bw = 18, bx = 8, by = 20, bh = HEIGHT - 40;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#ff3131';
    ctx.fillRect(bx + 2, by + bh - 2 - (bh - 4) * ratio, bw - 4, (bh - 4) * ratio);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = '#ffffff';
    drawTextRot(ctx, (tx, ty) => {
      ctx.fillText(`BOSS ${Math.max(0, Math.ceil(boss.hp ?? 0))} / ${Math.ceil(boss.maxHp ?? 0)}`, tx, ty);
    }, bx + bw / 2, by + bh / 2);
    ctx.restore();
    return;
  }

  const width = WIDTH * 0.8;
  const height = 18;
  const x = (WIDTH - width) / 2;
  const y = 10;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = '#ff3131';
  ctx.fillRect(x + 2, y + 2, (width - 4) * ratio, height - 4);
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillStyle = '#ffffff';
  drawTextRot(ctx, (tx, ty) => {
    ctx.fillText(`BOSS ${Math.max(0, Math.ceil(boss.hp ?? 0))} / ${Math.ceil(boss.maxHp ?? 0)}`, tx, ty);
  }, WIDTH / 2, y + height / 2 + 0.5);
  ctx.restore();
}

function drawWaveBanner(state, ctx) {
  const banner = state.waveBanner ?? 0;
  if (banner <= 0) return;

  const alpha = clamp(banner / 800, 0, 1);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 64px sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.68)';
  drawTextRot(ctx, (tx, ty) => {
    ctx.strokeText(`WAVE ${fmt(state.wave)}`, tx, ty);
    ctx.fillStyle = '#e8ecff';
    ctx.shadowColor = 'rgba(77, 216, 255, 0.85)';
    ctx.shadowBlur = 22;
    ctx.fillText(`WAVE ${fmt(state.wave)}`, tx, ty);
  }, WIDTH / 2, HEIGHT / 2 - 8);
  ctx.restore();
}

function drawPaused(ctx) {
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px sans-serif';
  ctx.fillStyle = 'rgba(232, 236, 255, 0.9)';
  drawTextRot(ctx, (tx, ty) => ctx.fillText('PAUSED', tx, ty), WIDTH / 2, HEIGHT / 2);
  ctx.font = 'bold 15px sans-serif';
  ctx.fillStyle = 'rgba(196, 205, 234, 0.82)';
  // 回転時は盤面+yが視覚の左になるので、下にずらすには板面+xにずらす
  const subX = rotBoard() ? WIDTH / 2 + 48 : WIDTH / 2;
  const subY = rotBoard() ? HEIGHT / 2 : HEIGHT / 2 + 48;
  drawTextRot(ctx, (tx, ty) => ctx.fillText('P / ⏸ で再開', tx, ty), subX, subY);
  ctx.restore();
}

function runDp(state) {
  if (typeof state.dpEarned === 'number') return state.dpEarned;
  if (typeof state.runDp === 'number') return state.runDp;
  if (typeof state.dpThisRun === 'number') return state.dpThisRun;
  return 0;
}

function drawGameOver(state, ctx) {
  const totalKills = (state.towers ?? []).reduce((sum, tower) => sum + (tower.kills ?? 0), 0);
  const dp = runDp(state);

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#e8ecff';
  ctx.font = '900 52px sans-serif';
  drawTextRot(ctx, (tx, ty) => ctx.fillText('GAME OVER', tx, ty), WIDTH / 2, 92);

  if (state.newBest) {
    ctx.font = 'bold 19px sans-serif';
    ctx.fillStyle = '#ffd166';
    drawTextRot(ctx, (tx, ty) => ctx.fillText('到達waveベスト更新!', tx, ty), WIDTH / 2, 132);
  }

  ctx.font = 'bold 23px sans-serif';
  ctx.fillStyle = '#e8ecff';
  drawTextRot(ctx, (tx, ty) => ctx.fillText(`SCORE: ${fmt(state.score)}`, tx, ty), WIDTH / 2, 174);
  drawTextRot(ctx, (tx, ty) => ctx.fillText(`WAVE: ${fmt(state.wave)}`, tx, ty), WIDTH / 2, 208);

  ctx.font = 'bold 17px sans-serif';
  ctx.fillStyle = '#c4cdea';
  drawTextRot(ctx, (tx, ty) => ctx.fillText(`総キル数: ${fmt(totalKills)}　／　今回獲得DP: ${fmt(dp)}`, tx, ty), WIDTH / 2, 246);
  ctx.restore();
}

export function render(state, ctx, path) {
  updateDom(state);

  const canvasWidth = ctx.canvas?.width || WIDTH;
  const canvasHeight = ctx.canvas?.height || HEIGHT;

  ctx.save();
  const shakeMag = state.shakeMag ?? 0;
  if (shakeMag > 0) {
    ctx.translate(
      (Math.random() * 2 - 1) * shakeMag,
      (Math.random() * 2 - 1) * shakeMag,
    );
  }
  const clearMargin = Math.ceil(shakeMag) + 1;
  ctx.clearRect(-clearMargin, -clearMargin, canvasWidth + clearMargin * 2, canvasHeight + clearMargin * 2);

  drawBackground(ctx);
  drawPath(ctx, path, state.timeMs ?? 0);

  const placing = placingInfo(state);
  if (state.selected) {
    const stats = statsFor(state, state.selected.type, state.selected.level);
    const def = TOWER_TYPES[state.selected.type];
    drawRangeCircle(ctx, state.selected.x, state.selected.y, stats.range, def ? def.color : '#ffffff');
  }
  if (placing) {
    const def = TOWER_TYPES[placing.type];
    drawRangeCircle(ctx, placing.x, placing.y, placing.range, def ? def.color : '#ffffff');
  }

  drawSupportAuras(state, ctx);
  drawTowers(state, ctx);
  drawEnemies(state, ctx);
  drawProjectiles(state, ctx);
  drawParticles(state, ctx);
  drawBolts(state, ctx);
  drawMergeFrames(state, ctx);
  if (placing) drawGhost(ctx, placing);
  drawFloatTexts(state, ctx);
  drawBossHpBar(state, ctx);
  drawWaveBanner(state, ctx);

  if (state.phase === 'paused') drawPaused(ctx);
  if (state.phase === 'over') drawGameOver(state, ctx);

  ctx.restore();
}
