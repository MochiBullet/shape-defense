// meta.js — マスタリー・メタショップ・永続化の純ロジック(DOM操作なし)
// DESIGN.md v5/v6 製品化仕様のモジュール契約に準拠

import { SKILLS, TOWER_UNLOCK, FEATURE_UNLOCK, TOWER_TYPES } from './config.js';

const STORAGE_KEY = 'shape-defense-meta-v1';
const GP_STATS = ['dmg', 'range', 'speed'];

export const PERKS = {
  gold:       { name: '初期ゴールド', desc: '+25/rank', baseCost: 400, maxRank: 8 },
  lives:      { name: '初期ライフ', desc: '+3/rank', baseCost: 350, maxRank: 8 },
  discount:   { name: 'コスト割引', desc: '-4%/rank', baseCost: 500, maxRank: 8 },
  xp:         { name: 'XPボーナス', desc: '+10%/rank', baseCost: 700, maxRank: 8 },
  income:     { name: 'キル報酬', desc: '+10%/rank', baseCost: 600, maxRank: 5 },
  crit:       { name: '全体クリティカル率', desc: '+2%/rank', baseCost: 800, maxRank: 5 },
  slowfoe:    { name: '敵の速度低下', desc: '-3%/rank', baseCost: 900, maxRank: 5 },
  startlevel: { name: '配置レベル', desc: '+1/rank(上限Lv4)', baseCost: 5000, maxRank: 2 },
};

// node 等 localStorage が無い環境向けのメモリ内フォールバック
const memoryStore = {};

function storage() {
  return typeof localStorage === 'undefined' ? null : localStorage;
}

function defaultMeta() {
  return {
    mastery: {},
    dp: 0,
    perks: {},
    best: { wave: 0, score: 0 },
    muted: false,
    stages: { cleared: 0, best: {} },
    gp: { alloc: {} },
    totalKills: 0,
    endlessBest: { wave: 0, score: 0 },
  };
}

export function loadMeta() {
  const store = storage();
  let raw = null;
  try {
    raw = store ? store.getItem(STORAGE_KEY) : (memoryStore[STORAGE_KEY] ?? null);
  } catch (e) {
    raw = null;
  }
  if (!raw) return defaultMeta();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return defaultMeta(); // 壊れたJSONでも落ちない
  }
  if (!parsed || typeof parsed !== 'object') return defaultMeta();
  // デフォルトにマージして欠損フィールドを補完
  const meta = defaultMeta();
  if (parsed.mastery && typeof parsed.mastery === 'object') meta.mastery = parsed.mastery;
  if (typeof parsed.dp === 'number' && Number.isFinite(parsed.dp)) meta.dp = parsed.dp;
  if (parsed.perks && typeof parsed.perks === 'object') meta.perks = parsed.perks;
  if (parsed.best && typeof parsed.best === 'object') {
    meta.best = {
      wave: typeof parsed.best.wave === 'number' ? parsed.best.wave : 0,
      score: typeof parsed.best.score === 'number' ? parsed.best.score : 0,
    };
  }
  if (typeof parsed.muted === 'boolean') meta.muted = parsed.muted;
  if (parsed.stages && typeof parsed.stages === 'object') {
    if (typeof parsed.stages.cleared === 'number' && Number.isFinite(parsed.stages.cleared)) {
      meta.stages.cleared = parsed.stages.cleared;
    }
    if (parsed.stages.best && typeof parsed.stages.best === 'object') {
      meta.stages.best = parsed.stages.best;
    }
  }
  if (parsed.gp && typeof parsed.gp === 'object') {
    if (parsed.gp.alloc && typeof parsed.gp.alloc === 'object') {
      meta.gp.alloc = parsed.gp.alloc;
    }
  }
  if (typeof parsed.totalKills === 'number' && Number.isFinite(parsed.totalKills)) {
    meta.totalKills = parsed.totalKills;
  }
    meta.endlessBest ??= { wave: 0, score: 0 };
  if (typeof meta.endlessBest.wave !== 'number') meta.endlessBest = { wave: 0, score: 0 };
  return meta;
}

export function saveMeta(meta) {
  const json = JSON.stringify(meta);
  const store = storage();
  try {
    if (store) store.setItem(STORAGE_KEY, json);
    else memoryStore[STORAGE_KEY] = json;
  } catch (e) {
    // 容量超過等でも落とさずメモリには残す
    memoryStore[STORAGE_KEY] = json;
  }
}

export function masteryLevel(xp) {
  return Math.floor(Math.sqrt((xp ?? 0) / 25));
}

export function towerStartLevel(meta, type) {
  const xp = meta.mastery?.[type] ?? 0;
  const perkBonus = meta.perks?.startlevel ?? 0;
  return Math.min(4, 1 + Math.floor(masteryLevel(xp) / 3) + perkBonus);
}

export function xpMultiplier(meta) {
  return 1 + 0.1 * (meta.perks?.xp ?? 0);
}

export function perkCost(key, rank) {
  return PERKS[key].baseCost * (rank + 1);
}

export function buyPerk(meta, key) {
  const perk = PERKS[key];
  if (!perk) return false;
  meta.perks ??= {};
  const rank = meta.perks[key] ?? 0;
  if (rank >= perk.maxRank) return false;
  const cost = perkCost(key, rank);
  if ((meta.dp ?? 0) < cost) return false;
  meta.dp -= cost;
  meta.perks[key] = rank + 1;
  saveMeta(meta);
  return true;
}

export function applyPerksToStart(meta) {
  const perks = meta.perks ?? {};
  return {
    goldBonus: 25 * (perks.gold ?? 0),
    livesBonus: 3 * (perks.lives ?? 0),
    discountRate: 0.04 * (perks.discount ?? 0),
    incomeMult: 1 + 0.1 * (perks.income ?? 0),
    critBonus: 0.02 * (perks.crit ?? 0),
    enemySpeedMult: Math.max(0.5, 1 - 0.03 * (perks.slowfoe ?? 0)),
  };
}

export function recordKillXp(meta, type) {
  meta.mastery ??= {};
  meta.mastery[type] = (meta.mastery[type] ?? 0) + Math.round(2 * xpMultiplier(meta));
  saveMeta(meta);
}

export function recordDeployXp(meta, types) {
  meta.mastery ??= {};
  const gain = Math.round(5 * xpMultiplier(meta));
  for (const type of new Set(types)) {
    meta.mastery[type] = (meta.mastery[type] ?? 0) + gain;
  }
  saveMeta(meta);
}

export function recordMergeXp(meta, type) {
  meta.mastery ??= {};
  meta.mastery[type] = (meta.mastery[type] ?? 0) + Math.round(3 * xpMultiplier(meta));
  saveMeta(meta);
}


// ヒット由来のXP: 1ヒット=1XP。saveMetaを呼ばない(高頻度なのでmainが定期的にflushする)
export const XP_PER_HIT = 1;
export const XP_ASSIST_RATIO = 0.5;

export function recordHitXp(meta, type, count = 1) {
  meta.mastery ??= {};
  meta.mastery[type] = (meta.mastery[type] ?? 0) + XP_PER_HIT * count * xpMultiplier(meta);
}

// アシストXP: 射程内で敵が倒れた時の半分XP。これもsaveしない
export function recordAssistXp(meta, type) {
  meta.mastery ??= {};
  meta.mastery[type] = (meta.mastery[type] ?? 0) + XP_PER_HIT * XP_ASSIST_RATIO * xpMultiplier(meta);
}

export function addDp(meta, amount) {
  meta.dp = (meta.dp ?? 0) + amount;
  saveMeta(meta);
}

export function updateBest(meta, wave, score) {
  meta.best ??= { wave: 0, score: 0 };
  let updated = false;
  if (score > (meta.best.score ?? 0)) {
    meta.best = { wave, score };
    updated = true;
  }
  saveMeta(meta);
  return updated;
}

// --- v6: 総キル数・GP割振・熟練ボーナス・スキル解放・ステージ進行 ---

function finiteOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function allocValue(meta, type, stat) {
  return finiteOrZero(meta?.gp?.alloc?.[type]?.[stat]);
}

function ensureAlloc(meta) {
  meta.gp ??= {};
  if (!meta.gp.alloc || typeof meta.gp.alloc !== 'object') meta.gp.alloc = {};
  return meta.gp.alloc;
}

export function totalKillsInc(meta, n) {
  meta.totalKills = finiteOrZero(meta?.totalKills) + finiteOrZero(n);
  saveMeta(meta);
}

export function gpEarned(meta) {
  return Math.floor(finiteOrZero(meta?.totalKills) / 10);
}

export function gpSpent(meta) {
  const alloc = meta?.gp?.alloc;
  if (!alloc || typeof alloc !== 'object') return 0;
  let total = 0;
  for (const typeAlloc of Object.values(alloc)) {
    if (!typeAlloc || typeof typeAlloc !== 'object') continue;
    for (const stat of GP_STATS) total += finiteOrZero(typeAlloc[stat]);
  }
  return total;
}

export function gpAvailable(meta) {
  return gpEarned(meta) - gpSpent(meta);
}

export function allocPoint(meta, type, stat, delta) {
  if (!meta || typeof meta !== 'object') return false;
  if (!GP_STATS.includes(stat)) return false;
  if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) return false;
  delta = Math.trunc(delta);

  const current = allocValue(meta, type, stat);
  let applied;
  if (delta > 0) {
    // 所持GPが足りない場合は入るだけ入れる(クランプ)
    applied = Math.min(delta, gpAvailable(meta));
    if (applied <= 0) return false;
  } else {
    // 引く場合も現在値までしか引けない
    applied = -Math.min(-delta, current);
    if (applied >= 0) return false;
  }

  const alloc = ensureAlloc(meta);
  if (!alloc[type] || typeof alloc[type] !== 'object') alloc[type] = {};
  alloc[type][stat] = current + applied;
  saveMeta(meta);
  return true;
}

// タワー種ごとの割振リセット: 全ステータスを0に戻す(GPは自動で返還される)
export function resetAlloc(meta, type) {
  if (!meta || typeof meta !== 'object') return false;
  const current = meta?.gp?.alloc?.[type];
  if (!current || typeof current !== 'object') return false;
  const total = finiteOrZero(current.dmg) + finiteOrZero(current.range) + finiteOrZero(current.speed);
  if (total <= 0) return false;
  const alloc = ensureAlloc(meta);
  alloc[type] = { dmg: 0, range: 0, speed: 0 };
  saveMeta(meta);
  return true;
}

export function statBonuses(meta, type) {
  const mlv = masteryLevel(meta?.mastery?.[type] ?? 0);
  const dmgAlloc = allocValue(meta, type, 'dmg');
  const rangeAlloc = allocValue(meta, type, 'range');
  const speedAlloc = allocValue(meta, type, 'speed');

  // 小数誤差を避けるため、1/1000精度の整数で合計してから倍率化する。
  // 熟練: dmg +3%/Lv, range +1.5%/Lv, speed +2%/Lv。割振: 1ptごとに +2%。
  return {
    dmgMult: 1 + (30 * mlv + 20 * dmgAlloc) / 1000,
    rangeMult: 1 + (15 * mlv + 20 * rangeAlloc) / 1000,
    speedMult: 1 + (20 * mlv + 20 * speedAlloc) / 1000,
  };
}

export function skillUnlocks(meta, type) {
  const mlv = masteryLevel(meta?.mastery?.[type] ?? 0);
  const skills = SKILLS[type];
  if (!Array.isArray(skills)) return [];
  return skills
    .filter((skill) => typeof skill?.mlv === 'number' && mlv >= skill.mlv)
    .map((skill) => skill.id);
}

export function recordStageClear(meta, n, wave, score) {
  if (!meta || typeof meta !== 'object') return;
  if (!meta.stages || typeof meta.stages !== 'object') meta.stages = { cleared: 0, best: {} };
  if (typeof meta.stages.cleared !== 'number' || !Number.isFinite(meta.stages.cleared)) {
    meta.stages.cleared = 0;
  }
  if (!meta.stages.best || typeof meta.stages.best !== 'object') meta.stages.best = {};

  meta.stages.cleared = Math.max(meta.stages.cleared, n);
  const key = String(n);
  const previous = meta.stages.best[key];
  const previousScore = previous && typeof previous === 'object'
    ? finiteOrZero(previous.score)
    : -Infinity;
  if (score > previousScore) meta.stages.best[key] = { wave, score };
  saveMeta(meta);
}

export function isStageUnlocked(meta, n) {
  return n <= finiteOrZero(meta?.stages?.cleared) + 1;
}

// エンドレスモードのベスト記録。wave優先、同waveならscore比較。更新でtrue
export function recordEndlessBest(meta, wave, score) {
  meta.endlessBest ??= { wave: 0, score: 0 };
  const cur = meta.endlessBest;
  const better = wave > cur.wave || (wave === cur.wave && score > cur.score);
  if (better) {
    meta.endlessBest = { wave, score };
    saveMeta(meta);
  }
  return better;
}

// --- アンロック進行 ---
export function stagesClearedCount(meta) {
  const n = meta?.stages?.cleared;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

export function isTowerUnlocked(meta, type) {
  const need = TOWER_UNLOCK[type] ?? 0;
  return stagesClearedCount(meta) >= need;
}

export function isFeatureUnlocked(meta, feature) {
  const need = FEATURE_UNLOCK[feature] ?? 0;
  return stagesClearedCount(meta) >= need;
}

export function towerUnlockStage(type) {
  return TOWER_UNLOCK[type] ?? 0;
}

export function featureUnlockStage(feature) {
  return FEATURE_UNLOCK[feature] ?? 0;
}

// 「ちょうどcleared到達で解放されたもの」の一覧(stagewin通知用)
export function unlocksExactlyAt(cleared) {
  const out = [];
  for (const [type, need] of Object.entries(TOWER_UNLOCK)) {
    if (need === cleared && need > 0) {
      out.push({ kind: 'tower', key: type, label: `新タワー解放: ${TOWER_TYPES[type]?.name ?? type}` });
    }
  }
  const FEATURE_NAMES = { growth: '育成画面', metashop: 'メタショップ', endless: 'エンドレスモード' };
  for (const [feature, need] of Object.entries(FEATURE_UNLOCK)) {
    if (need === cleared) {
      out.push({ kind: 'feature', key: feature, label: `${FEATURE_NAMES[feature] ?? feature}が解放された!` });
    }
  }
  return out;
}

// 次に解放されるもの(タイトル等での予告用)
export function nextUnlocks(meta) {
  const cleared = stagesClearedCount(meta);
  const upcoming = [];
  for (const [type, need] of Object.entries(TOWER_UNLOCK)) {
    if (need > cleared) upcoming.push({ kind: 'tower', key: type, need, label: `${TOWER_TYPES[type]?.name ?? type}` });
  }
  const FEATURE_NAMES = { growth: '育成画面', metashop: 'メタショップ', endless: 'エンドレスモード' };
  for (const [feature, need] of Object.entries(FEATURE_UNLOCK)) {
    if (need > cleared) upcoming.push({ kind: 'feature', key: feature, need, label: FEATURE_NAMES[feature] ?? feature });
  }
  upcoming.sort((a, b) => a.need - b.need);
  return upcoming;
}
