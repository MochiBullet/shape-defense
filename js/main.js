// main.js — エントリーポイント。状態生成・メタ進行・ステージ制・演出の統合(v6)
import { CONFIG, WAYPOINTS, TILE, COLS, ROWS } from './config.js';
import { createPath, startWave, updateEngine, waveComposition } from './engine.js';
import { placeTower, upgradeTower, mergeTowers, sellTower, canPlace, updateTowers } from './towers.js';
import { initUI, render } from './ui.js';
import {
  loadMeta, saveMeta, recordKillXp, recordDeployXp, recordMergeXp, addDp,
  updateBest, buyPerk, applyPerksToStart, towerStartLevel,
  totalKillsInc, gpEarned, gpAvailable, allocPoint as metaAllocPoint, resetAlloc, unlocksExactlyAt,
  statBonuses, skillUnlocks, recordStageClear, isStageUnlocked, recordEndlessBest,
} from './meta.js';
import { initAudio, sfx, setMuted, isMuted } from './audio.js';
import { updateFx, shake, burst } from './fx.js';
import { getStage, stageCount } from './stages.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const meta = loadMeta();
setMuted(!!meta.muted);

// ---- 現在のステージとパス ----
let currentStage = null; // getStage(n) の結果 or null(フリー/旧互換)
let path = createPath(WAYPOINTS);
let pathTiles = computePathTiles(WAYPOINTS);

function computePathTiles(waypoints) {
  const tiles = new Set();
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [ax, ay] = waypoints[i];
    const [bx, by] = waypoints[i + 1];
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    let x = ax, y = ay;
    tiles.add(`${x},${y}`);
    while (x !== bx || y !== by) {
      x += dx; y += dy;
      tiles.add(`${x},${y}`);
    }
  }
  return tiles;
}

function loadStageMap(n) {
  if (n === 0) {
    // エンドレスモード: クラシックマップ、wave無制限
    currentStage = { n: 0, name: 'エンドレス', archetype: 'endless', waypoints: WAYPOINTS, waveCount: Infinity, hpMult: 1, rewardMult: 1 };
  } else {
    currentStage = n != null ? getStage(n) : null;
  }
  const wps = currentStage ? currentStage.waypoints : WAYPOINTS;
  path = createPath(wps);
  pathTiles = computePathTiles(wps);
}

function makeRunState() {
  const perks = applyPerksToStart(meta);
  return {
    gold: CONFIG.startGold + perks.goldBonus,
    lives: CONFIG.startLives + perks.livesBonus,
    wave: 0,
    score: 0,
    enemies: [],
    towers: [],
    projectiles: [],
    particles: [],
    bolts: [],
    floatTexts: [],
    hitEvents: [],
    shakeMag: 0,
    waveBanner: 0,
    placingType: null,
    selected: null,
    mergeSource: null,
    phase: 'title',
    resumePhase: 'build',
    speed: 1,
    occupied: new Set(),
    spawnQueue: [],
    spawnTimer: 0,
    timeMs: 0,
    msg: '',
    meta,
    muted: isMuted(),
    newBest: false,
    discountRate: perks.discountRate,
    perkIncomeMult: perks.incomeMult,
    perkCritBonus: perks.critBonus,
    perkEnemySpeedMult: perks.enemySpeedMult,
    waveComp: null,
    dpEarned: 0,
    leakedThisFrame: 0,
    stage: null,
    stageCleared: false,
    stageList: null,
    gpInfo: null,
    growthOpen: false,
    metaShopOpen: false,
    autoWave: meta.autoWave !== false,
    autoWaveTimer: 0,
    goldBonusDp: 0,
    unlockedNow: [],
  };
}

const state = makeRunState();

// ---- コールバック接着(towers.jsが参照) ----
state.pathTiles = pathTiles;
state.startLevelFor = (type) => towerStartLevel(meta, type);
state.bonusesFor = (type) => statBonuses(meta, type);
state.skillLookup = (type) => skillUnlocks(meta, type);

let nextTowerId = 1;
state.nextTowerId = () => nextTowerId++;

// ---- ランのリセット ----
function resetRun(toPhase, stageN) {
  const keepMeta = state.meta;
  const fresh = makeRunState();
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, fresh);
  state.meta = keepMeta;
  state.pathTiles = pathTiles;
  state.startLevelFor = (type) => towerStartLevel(keepMeta, type);
  state.bonusesFor = (type) => statBonuses(keepMeta, type);
  state.skillLookup = (type) => skillUnlocks(keepMeta, type);
  state.nextTowerId = () => nextTowerId++;
  state.muted = isMuted();
  state.phase = toPhase;
  if (stageN != null) {
    state.stage = currentStage;
  }
  killsSeen.clear();
  trackedBosses.clear();
  mergeWatch = null;
}

// ---- ステージリスト / GP情報の提供 ----
function refreshStageList() {
  const total = stageCount();
  const list = [];
  for (let n = 1; n <= total; n++) {
    list.push({
      n,
      unlocked: isStageUnlocked(meta, n),
      cleared: n <= (meta.stages?.cleared ?? 0),
      bestScore: meta.stages?.best?.[n]?.score ?? 0,
    });
  }
  state.stageList = list;
}

function refreshGpInfo() {
  state.gpInfo = { available: gpAvailable(meta), earned: gpEarned(meta) };
}

// ---- メタ計測: キル差分検出 ----
const killsSeen = new Map();
function trackKills() {
  for (const tower of state.towers) {
    const seen = killsSeen.get(tower.id) ?? 0;
    if (tower.kills > seen) {
      const delta = tower.kills - seen;
      for (let i = 0; i < delta; i++) {
        recordKillXp(state.meta, tower.type);
      }
      totalKillsInc(state.meta, delta);
      sfx('kill');
      killsSeen.set(tower.id, tower.kills);
    }
  }
}

// ---- wave関連 ----
function refreshWaveComp() {
  const comp = waveComposition(state.wave + 1);
  const counts = {};
  for (const { type } of comp) counts[type] = (counts[type] ?? 0) + 1;
  state.waveComp = Object.entries(counts).map(([type, count]) => ({ type, count }));
}

let waveStartScore = 0;
function onWaveEnd() {
  const types = [...new Set(state.towers.map((t) => t.type))];
  if (types.length > 0) recordDeployXp(state.meta, types);
  const gained = state.score - waveStartScore;
  if (gained > 0) {
    addDp(state.meta, gained);
    state.dpEarned += gained;
  }
  sfx('winwave');
  refreshWaveComp();
  // オートウェーブ: 2.5秒後に次wave自動開始(ステージ終了間際はwaveCount上限で自然停止)
  if (state.autoWave && state.phase === 'build') {
    state.autoWaveTimer = 2500;
  }
}

// ---- ステージ遷移 ----
function enterStage(n) {
  loadStageMap(n);
  resetRun('build', n);
  refreshWaveComp();
}

// ---- actions ----
const actions = {
  startWave() {
    if (state.phase !== 'build') return;
    state.autoWaveTimer = 0;
    state.wave += 1;
    waveStartScore = state.score;
    state.waveBanner = 1200;
    startWave(state, path);
    sfx('wavestart');
  },
  toggleAutoWave() {
    state.autoWave = !state.autoWave;
    if (!state.autoWave) state.autoWaveTimer = 0;
    state.meta.autoWave = state.autoWave;
    saveMeta(state.meta);
    sfx('click');
  },
  toggleSpeed() {
    state.speed = state.speed === 1 ? 2 : 1;
    sfx('click');
  },
  upgrade() {
    if (state.selected && upgradeTower(state, state.selected)) {
      sfx('upgrade');
    } else {
      sfx('error');
    }
  },
  merge() {
    if (state.selected) {
      state.mergeSource = state.selected;
      state.selected = null;
      sfx('click');
    }
  },
  sell() {
    if (!state.selected) return;
    sellTower(state, state.selected);
    state.selected = null;
    sfx('click');
  },
  placeTower(type, tx, ty) {
    const ok = placeTower(state, type, tx, ty);
    if (ok) sfx('place');
    return ok;
  },
  canPlace(tx, ty) {
    return canPlace(state, tx, ty, pathTiles);
  },
  startGame() {
    // タイトル → ステージ選択
    initAudio();
    if (state.phase === 'title') {
      refreshStageList();
      state.phase = 'stageselect';
      sfx('click');
    }
  },
  selectStage(n) {
    if (n !== 0 && !isStageUnlocked(meta, n)) {
      sfx('error');
      return;
    }
    enterStage(n);
    sfx('click');
  },
  nextStage() {
    const n = currentStage ? currentStage.n + 1 : 1;
    if (n <= stageCount()) {
      enterStage(n);
    } else {
      actions.backToStages();
    }
    sfx('click');
  },
  backToStages() {
    refreshStageList();
    state.phase = 'stageselect';
    sfx('click');
  },
  restart() {
    resetRun('title');
    loadStageMap(null);
    state.pathTiles = pathTiles;
    sfx('click');
  },
  togglePause() {
    if (state.phase === 'paused') {
      state.phase = state.resumePhase;
    } else if (state.phase === 'wave' || state.phase === 'build') {
      state.resumePhase = state.phase;
      state.phase = 'paused';
    }
    sfx('click');
  },
  openMetaShop() {
    state.metaShopOpen = true;
    sfx('click');
  },
  closeMetaShop() {
    state.metaShopOpen = false;
    sfx('click');
  },
  buyPerk(key) {
    if (buyPerk(state.meta, key)) {
      sfx('upgrade');
    } else {
      sfx('error');
    }
  },
  openGrowth() {
    refreshGpInfo();
    state.growthOpen = true;
    sfx('click');
  },
  closeGrowth() {
    state.growthOpen = false;
    sfx('click');
  },
  resetAllocType(type) {
    if (resetAlloc(state.meta, type)) {
      refreshGpInfo();
      sfx('click');
    }
  },
  allocPoint(type, stat, delta) {
    if (metaAllocPoint(state.meta, type, stat, delta)) {
      refreshGpInfo();
      sfx('click');
    } else {
      sfx('error');
    }
  },
  toggleMute() {
    const next = !isMuted();
    setMuted(next);
    state.muted = next;
    state.meta.muted = next;
    saveMeta(state.meta);
    if (!next) sfx('click');
  },
};

// merge 成功のXP検出
let mergeWatch = null;
function trackMerge() {
  if (state.mergeSource) {
    mergeWatch = { type: state.mergeSource.type, level: state.mergeSource.level };
  } else if (mergeWatch) {
    recordMergeXp(state.meta, mergeWatch.type);
    sfx('merge');
    mergeWatch = null;
  }
}

initUI(state, canvas, actions);
window.addEventListener('pagehide', () => saveMeta(meta));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveMeta(meta);
});
document.addEventListener('click', () => initAudio(), { once: true });

// ---- ボス演出の追跡 ----
const trackedBosses = new Set();
function trackBosses() {
  for (const enemy of state.enemies) {
    if (enemy.type === 'boss' && enemy.alive && !trackedBosses.has(enemy)) {
      trackedBosses.add(enemy);
      sfx('boss');
    }
  }
  for (const boss of trackedBosses) {
    if (!boss.alive) {
      trackedBosses.delete(boss);
      if (boss.dist < path.length) {
        burst(state, boss.x, boss.y, boss.color ?? '#ff3131', 24);
        shake(state, 12);
      }
    }
  }
}

// ---- メインループ ----
let last = performance.now();
let lastMetaFlush = performance.now();
let acc = 0;
const STEP = 1000 / 60;
let wasPhase = state.phase;

function tick() {
  const now = performance.now();
  acc += now - last;
  last = now;
  // バックグラウンドキャッチアップ: タブが隠れている間も実時間ぶん進める。
  // 隠れタブのタイマーは最低1分に1回は起きるので、60秒キャップで実時間に追いつく。
  if (acc > 60000) acc = 60000;
  while (acc >= STEP) {
    const active = state.phase === 'build' || state.phase === 'wave';
    if (active) {
      const dt = STEP * state.speed;
      updateEngine(state, path, dt);
      updateTowers(state, dt);
    }
    updateFx(state, active ? STEP * state.speed : 0);

    if (state.leakedThisFrame > 0) {
      shake(state, 8);
      sfx('leak');
      state.leakedThisFrame = 0;
    }

    // wave終了検出(stagewin への遷移時はスキップ)
    if (wasPhase === 'wave' && state.phase === 'build') {
      onWaveEnd();
    }

    // オートウェーブのカウントダウン
    if (state.autoWaveTimer > 0 && state.phase === 'build') {
      state.autoWaveTimer -= STEP * state.speed;
      if (state.autoWaveTimer <= 0) {
        state.autoWaveTimer = 0;
        actions.startWave();
      }
    }

    // ステージクリア検出
    if (state.phase === 'stagewin' && wasPhase !== 'stagewin') {
      if (currentStage) {
        const clearedBefore = state.meta.stages?.cleared ?? 0;
        recordStageClear(state.meta, currentStage.n, state.wave, state.score);
        updateBest(state.meta, state.wave, state.score);
        const clearedAfter = state.meta.stages?.cleared ?? 0;
        // 新記録で解放数が増えた時だけ通知(cleared到達で解放される要素の一覧)
        state.unlockedNow = clearedAfter > clearedBefore ? unlocksExactlyAt(clearedAfter) : [];
      }
      // 残金ボーナス: 使わなかったゴールドをDPに変換(1G=1DP)
      if (state.gold > 0) {
        addDp(state.meta, state.gold);
        state.goldBonusDp = state.gold;
        state.dpEarned += state.gold;
      }
      sfx('winwave');
    }

    // game over検出
    if (state.lives <= 0 && state.phase !== 'over' && (state.phase === 'wave' || state.phase === 'build')) {
      state.phase = 'over';
      if (currentStage?.n === 0) {
        state.newBest = recordEndlessBest(state.meta, state.wave, state.score);
      } else {
        state.newBest = updateBest(state.meta, state.wave, state.score);
      }
      // 残金ボーナスはゲームオーバー時も適用
      if (state.gold > 0) {
        addDp(state.meta, state.gold);
        state.goldBonusDp = state.gold;
        state.dpEarned += state.gold;
      }
      sfx('gameover');
    }

    if (active) {
      trackKills();
      trackMerge();
      trackBosses();
    }

    // メタの定期flush(ヒットXPは高頻度なのでバッチで保存)
    if (performance.now() - lastMetaFlush > 5000) {
      saveMeta(state.meta);
      lastMetaFlush = performance.now();
    }

    wasPhase = state.phase;
    acc -= STEP;
  }
  // タブが隠れている間は描画しない(CPU節約)
  if (!document.hidden) {
    render(state, ctx, path);
  }
}

function frame() {
  tick();
  requestAnimationFrame(frame);
}

refreshWaveComp();
requestAnimationFrame(frame);
// バックグラウンド駆動: タブが隠れてrAFが止まってもintervalでtickが回り続ける。
// 可視時はrAFが時間を消費済みなので、こちらは実質空振り(二重進行しない)。
setInterval(tick, 250);

// 検証用デバッグ参照(製品挙動には影響なし)
export { state };
export function getCurrentPath() { return path; }
