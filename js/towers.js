import { TILE, COLS, ROWS, CONFIG, TOWER_TYPES, BEHAVIOR, SUPPORT_BUFF, CRIT_MULT } from './config.js';
import { recordHitXp, recordAssistXp } from './meta.js';

const EMPTY_PATH_TILES = new Set();
const EMPTY_SKILLS = new Set();
const projectileOwners = new WeakMap();

function multOr1(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

function lookupSkills(state, type) {
  if (!state || typeof state.skillLookup !== 'function') return EMPTY_SKILLS;
  let result;
  try {
    result = state.skillLookup(type);
  } catch (e) {
    return EMPTY_SKILLS;
  }
  if (!result) return EMPTY_SKILLS;
  if (result instanceof Set) return result;
  if (Array.isArray(result)) return new Set(result);
  if (typeof result[Symbol.iterator] === 'function') {
    try {
      return new Set(result);
    } catch (e) {
      return EMPTY_SKILLS;
    }
  }
  return EMPTY_SKILLS;
}

function bonusesFor(state, type) {
  if (!state || typeof state.bonusesFor !== 'function') return undefined;
  try {
    return state.bonusesFor(type);
  } catch (e) {
    return undefined;
  }
}

export function canPlace(state, tx, ty, pathTiles) {
  if (!(tx >= 0 && tx < COLS && ty >= 0 && ty < ROWS)) return false;
  const key = `${tx},${ty}`;
  return !pathTiles.has(key) && !state.occupied.has(key);
}

export function placeTower(state, type, tx, ty) {
  const base = TOWER_TYPES[type];
  if (!base) return false;

  const cost = Math.max(1, Math.floor(base.cost * (1 - (state.discountRate ?? 0))));
  const pathTiles = state.pathTiles ?? EMPTY_PATH_TILES;
  if (!canPlace(state, tx, ty, pathTiles) || state.gold < cost) return false;

  const tower = {
    id: state.nextTowerId(),
    type,
    level: state.startLevelFor ? state.startLevelFor(type) : 1,
    tx,
    ty,
    x: tx * TILE + TILE / 2,
    y: ty * TILE + TILE / 2,
    cooldown: 0,
    kills: 0,
    invested: cost,
    critChance: 0,
    buffSpeedMult: 1,
    buffRangeMult: 1,
    buffCritBonus: 0,
    buffGoldBonus: 0,
  };
  if (type === 'machinegun') {
    tower.heat = 0;
    tower.lastAttackAt = null;
  }

  state.gold -= cost;
  state.towers.push(tower);
  state.occupied.add(`${tx},${ty}`);
  return true;
}

export function upgradeCost(tower) {
  if (tower.level >= CONFIG.maxLevel) return 0;
  return Math.floor(TOWER_TYPES[tower.type].cost * tower.level);
}

export function upgradeTower(state, tower) {
  const cost = upgradeCost(tower);
  if (cost <= 0 || state.gold < cost) return false;

  tower.level += 1;
  tower.invested += cost;
  state.gold -= cost;
  return true;
}

export function canMerge(a, b) {
  return Boolean(
    a && b &&
    a !== b &&
    a.type === b.type &&
    a.level === b.level &&
    a.level < CONFIG.maxLevel
  );
}

export function mergeTowers(state, a, b) {
  if (!canMerge(a, b)) return false;

  a.level += 1;
  a.invested += b.invested;

  const index = state.towers.indexOf(b);
  if (index !== -1) state.towers.splice(index, 1);
  state.occupied.delete(`${b.tx},${b.ty}`);
  return true;
}

export function sellTower(state, tower) {
  state.gold += Math.floor(tower.invested * CONFIG.sellRefund);

  const index = state.towers.indexOf(tower);
  if (index !== -1) state.towers.splice(index, 1);
  state.occupied.delete(`${tower.tx},${tower.ty}`);
}

// towerStats(type, level, bonuses?) — bonuses は main.js 側の育成補正 {dmgMult, rangeMult, speedMult}
export function towerStats(type, level, bonuses) {
  const base = TOWER_TYPES[type];
  const dmgMult = multOr1(bonuses?.dmgMult);
  const rangeMult = multOr1(bonuses?.rangeMult);
  const speedMult = multOr1(bonuses?.speedMult);
  return {
    damage: base.damage * CONFIG.damageGrowth ** (level - 1) * dmgMult,
    range: (base.range + CONFIG.rangeGrowth * (level - 1)) * rangeMult,
    rate: base.rate * CONFIG.rateGrowth ** (level - 1) * speedMult,
    splash: base.splash > 0 ? base.splash + BEHAVIOR.splashPerLevel * (level - 1) : 0,
    slowMs: base.slowMs,
  };
}

// behaviors(type, level) — タワー種×レベルの能力パラメータ(v2の正。値はconfig.jsのBEHAVIOR/TOWER_TYPES由来)
export function behaviors(type, level) {
  const result = {
    shots: 1,
    pierce: 0,
    chains: 0,
    chainFalloff: BEHAVIOR.chainFalloff,
    slowPower: BEHAVIOR.squareSlowPower,
    slowSplash: 0,
    burnDps: 0,
    burnMs: 0,
  };

  if (type === 'circle') {
    result.shots = level >= CONFIG.maxLevel
      ? BEHAVIOR.circleShotsL5
      : level >= 3 ? BEHAVIOR.circleShotsL3 : 1;
  } else if (type === 'star') {
    result.shots = Math.min(level, CONFIG.maxLevel);
  }

  if (type === 'pentagon') {
    result.pierce = level >= CONFIG.maxLevel
      ? BEHAVIOR.pierceL5
      : level >= 3 ? BEHAVIOR.pierceL3 : 0;
  }

  if (type === 'hexagon') {
    result.chains = 1 + level;
    result.chainFalloff = level >= 3 ? BEHAVIOR.chainFalloffL3 : BEHAVIOR.chainFalloff;
  }

  if (type === 'square') {
    result.slowPower = level >= 3 ? BEHAVIOR.squareSlowPowerL3 : BEHAVIOR.squareSlowPower;
    result.slowSplash = level >= CONFIG.maxLevel ? BEHAVIOR.squareSplashL5 : 0;
  }

  if (type === 'triangle' && level >= CONFIG.maxLevel) {
    result.burnDps = BEHAVIOR.burnDpsL5;
    result.burnMs = BEHAVIOR.burnMsL5;
  }

  return result;
}

// スキル補正を behaviors/towerStats に畳み込む。behaviors 本体は v2 契約なので無スキル値を返し続ける。
function combatProfile(state, tower) {
  const skills = lookupSkills(state, tower.type);
  const stats = towerStats(tower.type, tower.level, bonusesFor(state, tower.type));
  const beh = behaviors(tower.type, tower.level);
  beh.projSpeedMult = 1;
  beh.pierceFalloff = 0.7;
  beh.fullSplash = false;
  beh.freezeOnHit = false;
  beh.brittle = false;
  beh.shockwave = false;
  beh.bounce = false;
  beh.stun = false;
  beh.focus = false;
  beh.homing = false;

  if (tower.type === 'circle') {
    if (skills.has('c_extra')) beh.shots += 1;
  }

  if (tower.type === 'triangle') {
    if (skills.has('t_splash')) stats.splash += 15;
    if (skills.has('t_burn') && beh.burnDps <= 0) {
      beh.burnDps = BEHAVIOR.burnDpsL5;
      beh.burnMs = BEHAVIOR.burnMsL5;
    }
    beh.fullSplash = skills.has('t_fullsplash');
  }

  if (tower.type === 'square') {
    if (skills.has('sq_slow')) {
      // engine.js は slowFactor を速度倍率として掛けるので、「slow効果+10%」は速度倍率を0.1下げる。
      beh.slowPower = Math.max(0.02, beh.slowPower - 0.10);
    }
    if (skills.has('sq_area') && beh.slowSplash <= 0) {
      beh.slowSplash = BEHAVIOR.squareSplashL5;
    }
    beh.freezeOnHit = skills.has('sq_freeze');
    beh.brittle = skills.has('sq_brittle');
  }

  if (tower.type === 'pentagon') {
    if (skills.has('p_pierce')) {
      // behaviors では 0=単発、2=合計2体命中。+1貫通は合計命中数+1。
      beh.pierce = Math.max(1, beh.pierce) + 1;
    }
    if (skills.has('p_velocity')) {
      beh.projSpeedMult *= 1.5;
      stats.range *= 1.2;
    }
    if (skills.has('p_fullpen')) beh.pierceFalloff = 1.0;
    beh.shockwave = skills.has('p_shockwave');
  }

  if (tower.type === 'hexagon') {
    if (skills.has('h_chain')) beh.chains += 1;
    if (skills.has('h_nodecay')) beh.chainFalloff = 1.0;
    beh.bounce = skills.has('h_bounce');
    beh.stun = skills.has('h_stun');
  }

  if (tower.type === 'star') {
    if (skills.has('s_shot')) beh.shots += 1;
    if (skills.has('s_shot2')) beh.shots += 2;
    beh.focus = skills.has('s_focus');
    beh.homing = skills.has('s_homing');
  }

  if (tower.type === 'machinegun') {
    if (skills.has('m_pierce')) {
      beh.pierce = Math.max(1, beh.pierce) + 1; // 直撃 + 追加1体
    }
    if (skills.has('m_dual')) beh.shots = Math.max(beh.shots, 2);
  }

  return { stats, beh, skills };
}

function resetTowerBuffs(state) {
  for (const tower of state.towers) {
    tower.buffSpeedMult = 1;
    tower.buffRangeMult = 1;
    tower.buffCritBonus = 0;
    tower.buffGoldBonus = 0;
  }
}

// support aura。複数supportの攻速/射程効果は乗算せず加算する。
function applySupportBuffs(state) {
  for (const support of state.towers) {
    if (support.type !== 'support') continue;
    const skills = lookupSkills(state, support.type);
    const ownStats = towerStats(support.type, support.level, bonusesFor(state, support.type));
    const effectMult = skills.has('sp_power') ? 1.25 : 1;
    const radius = ownStats.range * (skills.has('sp_wide') ? 1.3 : 1);
    const radiusSq = radius * radius;
    const speedAdd = (SUPPORT_BUFF.speedBase + SUPPORT_BUFF.speedPerLevel * (support.level - 1)) * effectMult;
    const rangeAdd = (SUPPORT_BUFF.rangeBase + SUPPORT_BUFF.rangePerLevel * (support.level - 1)) * effectMult;

    for (const tower of state.towers) {
      const dx = tower.x - support.x;
      const dy = tower.y - support.y;
      if (dx * dx + dy * dy > radiusSq) continue;
      tower.buffSpeedMult += speedAdd;
      tower.buffRangeMult += rangeAdd;
      if (skills.has('sp_crit')) tower.buffCritBonus += 0.10;
      if (skills.has('sp_greed')) tower.buffGoldBonus += 1;
    }
  }
}

function skillCritChance(type, skills) {
  let chance = 0;
  if (type === 'circle' && skills.has('c_crit')) chance += 0.10;
  if (type === 'machinegun' && skills.has('m_crit')) chance += 0.15;
  return chance;
}

function critInfoFor(tower, skills) {
  const rawChance = (tower.critChance ?? 0) + skillCritChance(tower.type, skills) + (tower.buffCritBonus ?? 0);
  return {
    chance: Math.max(0, Math.min(1, rawChance)),
    mult: tower.type === 'circle' && skills.has('c_critdmg') ? 2.5 : CRIT_MULT,
  };
}

function addParticles(state, x, y, color, count, life, size) {
  for (let i = 0; i < count; i++) {
    state.particles.push({
      x,
      y,
      vx: (Math.random() * 2 - 1) * 60,
      vy: (Math.random() * 2 - 1) * 60,
      life,
      color,
      size,
    });
  }
}

function freezeEnemy(state, enemy, durationMs) {
  const timeMs = state.timeMs ?? 0;
  const frozenUntil = Math.max(enemy.frozenUntil ?? 0, timeMs + durationMs);
  enemy.frozenUntil = frozenUntil;
  // engine.js は slowFactor を速度倍率として使う。frozenUntil と同じ slowUntil + ほぼ0倍で実質停止させる。
  enemy.slowUntil = frozenUntil;
  enemy.slowFactor = 0.02;
}

function spillDamageOnKill(state, owner, sourceEnemy, amount) {
  const radius = 90;
  const radiusSq = radius * radius;
  const victims = [];
  for (const other of state.enemies) {
    if (other === sourceEnemy || !other.alive) continue;
    const dx = other.x - sourceEnemy.x;
    const dy = other.y - sourceEnemy.y;
    if (dx * dx + dy * dy <= radiusSq) victims.push(other);
  }
  for (const victim of victims) {
    applyDamage(state, victim, amount * 0.3, owner, { allowCrit: false });
  }
}

// applyDamage — 全ダメージ経路(projectile直撃/splash/chain/burn)の共用 kill 判定。
// options.allowCrit=true の直撃のみクリティカル判定を行う(splash/chain/burnには乗らない)。
function applyDamage(state, enemy, amount, owner, options = {}) {
  if (!enemy || !enemy.alive || amount <= 0) return;

  let finalAmount = amount;
  const ownerSkills = owner ? lookupSkills(state, owner.type) : EMPTY_SKILLS;
  const timeMs = state.timeMs ?? 0;

  // sq_brittle は「slow中の敵の被ダメ+20%」なので、damage source を問わず適用する。
  // 新規にslowを与える着弾自体には乗らず、既にslow中だった敵への後続ダメージから効く。
  if (timeMs < (enemy.slowUntil ?? 0)) {
    const squareSkills = owner?.type === 'square' ? ownerSkills : lookupSkills(state, 'square');
    if (squareSkills.has('sq_brittle')) finalAmount *= 1.2;
  }

  let crit = false;
  if (owner && options.allowCrit) {
    const chance = (options.critChance ?? critInfoFor(owner, ownerSkills).chance) + (state.perkCritBonus ?? 0);
    const mult = options.critMult ?? critInfoFor(owner, ownerSkills).mult;
    if (Math.random() < chance) {
      finalAmount *= mult;
      crit = true;
    }
  }

  enemy.hp -= finalAmount;
  const hit = { x: enemy.x, y: enemy.y - (enemy.size ?? 12) - 6, amount: Math.round(finalAmount) };
  if (crit) hit.crit = true;
  state.hitEvents?.push(hit);

  // 熟練XP: ヒット1回=1XP(戦闘中リアルタイム成長の素)
  if (owner && state.meta) recordHitXp(state.meta, owner.type);

  if (enemy.hp <= 0 && enemy.alive) {
    enemy.alive = false;
    state.gold += Math.round((enemy.reward + (owner?.buffGoldBonus ?? 0)) * (state.perkIncomeMult ?? 1));
    state.score += enemy.reward;
    if (owner) owner.kills += 1;
    const level = owner ? owner.level : 1;
    const color = owner
      ? ((TOWER_TYPES[owner.type] || {}).color || '#ffffff')
      : (enemy.color || '#ffffff');
    addParticles(state, enemy.x, enemy.y, color, 4 + 2 * level, 450, 3 + level * 0.3);

    if (owner && owner.type === 'circle' && ownerSkills.has('c_spill')) {
      spillDamageOnKill(state, owner, enemy, finalAmount);
    }

    // アシストXP: 射程内にいる全タワー種に半分XP(サポートもこれで育つ)
    if (state.meta) {
      for (const tower of state.towers) {
        const stats = towerStats(tower.type, tower.level, bonusesFor(state, tower.type));
        const effRange = stats.range * (tower.buffRangeMult ?? 1);
        const dist = Math.hypot(tower.x - enemy.x, tower.y - enemy.y);
        if (dist <= effRange) recordAssistXp(state.meta, tower.type);
      }
    }
  }
}

function jitter4() {
  return [
    Math.random() * 16 - 8,
    Math.random() * 16 - 8,
    Math.random() * 16 - 8,
    Math.random() * 16 - 8,
  ];
}

function nearestChainTarget(state, x, y, hitSet) {
  let next = null;
  let bestSq = BEHAVIOR.chainRange * BEHAVIOR.chainRange;
  for (const enemy of state.enemies) {
    if (!enemy.alive || hitSet.has(enemy)) continue;
    const dx = enemy.x - x;
    const dy = enemy.y - y;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestSq) {
      bestSq = distSq;
      next = enemy;
    }
  }
  return next;
}

// h_bounce: 前方連鎖の後、経路を逆順に戻る。総ヒット数は forward hits * 1.5(切捨)。
function bounceSequence(forward) {
  const desired = Math.floor(forward.length * 1.5);
  if (desired <= forward.length || forward.length < 2) return forward.slice(0, desired);

  const result = forward.slice();
  let reverse = true;
  while (result.length < desired) {
    // 端を二度続けて撃たないため、折返し時は内側のノードをなぞる。
    const interior = reverse ? forward.slice(0, -1).reverse() : forward.slice(1);
    if (interior.length === 0) break;
    for (const enemy of interior) {
      if (result.length >= desired) break;
      result.push(enemy);
    }
    reverse = !reverse;
  }
  return result;
}

// hexagon 即着チェイン雷。初期ヒットのみ直撃としてクリティカル判定、以降の連鎖は crit なし。
function hexagonStrike(state, tower, stats, beh, target, critInfo) {
  const color = TOWER_TYPES[tower.type].color;
  const width = BEHAVIOR.boltBaseWidth + tower.level * 0.5;
  const hitSet = new Set();
  const forward = [];
  let current = target;

  while (current && forward.length < beh.chains) {
    forward.push(current);
    hitSet.add(current);
    current = nearestChainTarget(state, current.x, current.y, hitSet);
  }

  const sequence = beh.bounce ? bounceSequence(forward) : forward;
  let damage = stats.damage;
  let fromX = tower.x;
  let fromY = tower.y;

  for (let i = 0; i < sequence.length; i++) {
    const enemy = sequence[i];
    if (!enemy || !enemy.alive) continue;

    state.bolts.push({
      x1: fromX,
      y1: fromY,
      x2: enemy.x,
      y2: enemy.y,
      life: 260,
      maxLife: 260,
      width,
      color,
      jitter: jitter4(),
    });

    applyDamage(state, enemy, damage, tower, {
      allowCrit: i === 0,
      critChance: critInfo.chance,
      critMult: critInfo.mult,
    });

    if (beh.stun && Math.random() < 0.15) {
      freezeEnemy(state, enemy, 1000);
    }

    damage *= beh.chainFalloff;
    fromX = enemy.x;
    fromY = enemy.y;
  }
}

function muzzleFlash(state, tower, color) {
  let count = 0;
  if (tower.type === 'hexagon') {
    count = tower.level >= 3 ? 2 + tower.level : 2;
  } else if (tower.level >= 3) {
    count = 2;
  }
  if (count > 0) addParticles(state, tower.x, tower.y, color, count, 180, 2.5);
}

function makeProjectile(state, tower, stats, beh, target, shotIndex, critInfo) {
  const base = TOWER_TYPES[tower.type];
  const projectile = {
    x: tower.x,
    y: tower.y,
    target,
    speed: base.projSpeed * (beh.projSpeedMult ?? 1),
    damage: stats.damage,
    splash: stats.splash,
    slowMs: stats.slowMs,
    kind: tower.type,
    color: base.color,
    size: 3 + tower.level * 0.5,
    level: tower.level,
    slowPower: beh.slowPower,
    slowSplash: beh.slowSplash,
    burnDps: beh.burnDps,
    burnMs: beh.burnMs,
    splashFactor: beh.fullSplash ? 1.0 : 0.7,
    freezeOnHit: beh.freezeOnHit,
    shockwave: beh.shockwave,
    critChance: critInfo.chance,
    critMult: critInfo.mult,
    aimOX: 0,
    aimOY: 0,
  };

  // circle 多連射: 2発目以降は狙点を ±6px ばらつかせる(従来挙動)
  if (shotIndex > 0) {
    projectile.aimOX = (Math.random() * 2 - 1) * 6;
    projectile.aimOY = (Math.random() * 2 - 1) * 6;
  }

  const needLinear = tower.type === 'pentagon' || (tower.type === 'machinegun' && beh.pierce > 0);
  if (needLinear) {
    // 貫通弾は発射時方向に直進する。pierce は合計命中数(最低1)。
    const dx = target.x - tower.x;
    const dy = target.y - tower.y;
    const distance = Math.hypot(dx, dy);
    projectile.linear = true;
    projectile.dirX = distance > 0 ? dx / distance : 1;
    projectile.dirY = distance > 0 ? dy / distance : 0;
    projectile.ox = tower.x;
    projectile.oy = tower.y;
    projectile.maxDist = stats.range + (tower.type === 'machinegun' ? 60 : 40);
    projectile.pierce = Math.max(1, beh.pierce);
    projectile.pierceFalloff = beh.pierceFalloff ?? 0.7;
    projectile.hitSet = new Set();
  } else if (tower.type === 'star' && beh.homing) {
    // s_homing: 完全追尾ではなく、限られた角速度で目標へ徐々に修正する直進弾。
    const dx = target.x - tower.x;
    const dy = target.y - tower.y;
    const distance = Math.hypot(dx, dy);
    projectile.guided = true;
    projectile.dirX = distance > 0 ? dx / distance : 1;
    projectile.dirY = distance > 0 ? dy / distance : 0;
    projectile.ox = tower.x;
    projectile.oy = tower.y;
    projectile.maxDist = stats.range + 90;
    projectile.turnRate = 3.5; // rad/s
  }

  projectileOwners.set(projectile, tower);
  return projectile;
}

// projectile 着弾時の共通処理(直撃+slow+splash+burn+爆発particles)
function projectileImpact(state, projectile, enemy) {
  const owner = projectileOwners.get(projectile) || null;
  const timeMs = state.timeMs ?? 0;
  const damaged = [enemy];

  // 直撃のみクリティカル。splash/shockwave/burnでは crit させない。
  applyDamage(state, enemy, projectile.damage, owner, {
    allowCrit: true,
    critChance: projectile.critChance,
    critMult: projectile.critMult,
  });

  if (projectile.slowMs > 0) {
    enemy.slowUntil = Math.max(enemy.slowUntil ?? 0, timeMs + projectile.slowMs);
    enemy.slowFactor = projectile.slowPower;
  }

  // square Lv5/sq_area: slowSplash 範囲の敵にも slow 付与(ダメージなし)
  if (projectile.slowSplash > 0) {
    const slowSq = projectile.slowSplash * projectile.slowSplash;
    for (const other of state.enemies) {
      if (other === enemy || !other.alive) continue;
      const dx = other.x - projectile.x;
      const dy = other.y - projectile.y;
      if (dx * dx + dy * dy <= slowSq) {
        other.slowUntil = Math.max(other.slowUntil ?? 0, timeMs + projectile.slowMs);
        other.slowFactor = projectile.slowPower;
      }
    }
  }

  // sq_freeze は direct hit だけ 1% で凍結。slow付与の後に上書きして速度倍率0.02を保つ。
  if (projectile.freezeOnHit && Math.random() < 0.01) {
    freezeEnemy(state, enemy, 1000);
  }

  // splash ダメージ(通常70%、t_fullsplashで100%)
  if (projectile.splash > 0) {
    const splashSq = projectile.splash * projectile.splash;
    for (const other of state.enemies) {
      if (other === enemy || !other.alive) continue;
      const dx = other.x - projectile.x;
      const dy = other.y - projectile.y;
      if (dx * dx + dy * dy <= splashSq) {
        applyDamage(state, other, projectile.damage * (projectile.splashFactor ?? 0.7), owner, { allowCrit: false });
        damaged.push(other);
      }
    }
  }

  // p_shockwave(軽量実装): 貫通命中ごとに命中点周囲40pxへ25%ダメージ。
  if (projectile.shockwave) {
    const radius = 40;
    const radiusSq = radius * radius;
    for (const other of state.enemies) {
      if (other === enemy || !other.alive) continue;
      const dx = other.x - enemy.x;
      const dy = other.y - enemy.y;
      if (dx * dx + dy * dy <= radiusSq) {
        applyDamage(state, other, projectile.damage * 0.25, owner, { allowCrit: false });
      }
    }
  }

  // triangle burn: 直撃+splash被害者へ付与(t_burnで低レベルでも有効化)
  if (projectile.burnDps > 0) {
    for (const victim of damaged) {
      victim.burnUntil = timeMs + projectile.burnMs;
      victim.burnDps = projectile.burnDps;
      if (owner) victim.burnOwner = owner;
    }
  }

  // 爆発 particles(triangle Lv3+ で増量)
  const count = projectile.kind === 'triangle' && projectile.level >= 3
    ? 6 + projectile.level
    : 3;
  addParticles(state, projectile.x, projectile.y, projectile.color, count, 300, 3);
}

function distPointToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq === 0 ? 0 : ((px - ax) * abx + (py - ay) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return Math.hypot(px - cx, py - cy);
}

function removeProjectile(state, index) {
  const projectile = state.projectiles[index];
  projectileOwners.delete(projectile);
  state.projectiles.splice(index, 1);
}

function angleDelta(from, to) {
  let delta = to - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

function updateLinearProjectile(state, projectile, dtMs) {
  const prevX = projectile.x;
  const prevY = projectile.y;
  const step = projectile.speed * dtMs / 1000;
  projectile.x += projectile.dirX * step;
  projectile.y += projectile.dirY * step;

  const hits = [];
  for (const enemy of state.enemies) {
    if (!enemy.alive || projectile.hitSet.has(enemy)) continue;
    if (distPointToSegment(enemy.x, enemy.y, prevX, prevY, projectile.x, projectile.y) <= 10) {
      hits.push(enemy);
    }
  }
  // 進行方向に近い順に処理
  hits.sort((a, b) => Math.hypot(a.x - prevX, a.y - prevY) - Math.hypot(b.x - prevX, b.y - prevY));

  for (const enemy of hits) {
    if (projectile.pierce <= 0) break;
    if (!enemy.alive) continue; // 同一フレーム内のshockwave等で既に倒れている敵は貫通数を消費しない
    projectileImpact(state, projectile, enemy);
    projectile.hitSet.add(enemy);
    projectile.pierce -= 1;
    if (projectile.kind === 'pentagon') {
      projectile.damage *= projectile.pierceFalloff ?? 0.7;
    }
  }

  const outOfRange = Math.hypot(projectile.x - projectile.ox, projectile.y - projectile.oy) > projectile.maxDist;
  return projectile.pierce <= 0 || outOfRange;
}

function updateGuidedProjectile(state, projectile, dtMs) {
  const target = projectile.target;
  if (target && target.alive) {
    const desired = Math.atan2(target.y - projectile.y, target.x - projectile.x);
    const current = Math.atan2(projectile.dirY, projectile.dirX);
    const maxTurn = (projectile.turnRate ?? 3.5) * dtMs / 1000;
    const delta = angleDelta(current, desired);
    const turn = Math.max(-maxTurn, Math.min(maxTurn, delta));
    const next = current + turn;
    projectile.dirX = Math.cos(next);
    projectile.dirY = Math.sin(next);
  }

  const step = projectile.speed * dtMs / 1000;
  projectile.x += projectile.dirX * step;
  projectile.y += projectile.dirY * step;

  if (target && target.alive && Math.hypot(target.x - projectile.x, target.y - projectile.y) <= 10) {
    projectileImpact(state, projectile, target);
    return true;
  }

  return Math.hypot(projectile.x - projectile.ox, projectile.y - projectile.oy) > projectile.maxDist;
}

export function updateTowers(state, dtMs) {
  if (!state.bolts) state.bolts = [];
  const timeMs = state.timeMs ?? 0;

  // support aura は毎フレーム最初にリセットしてから再計算する(重複時は加算)。
  resetTowerBuffs(state);
  applySupportBuffs(state);

  // --- 照準・発射 ---
  for (const tower of state.towers) {
    tower.cooldown -= dtMs;

    if (tower.type === 'machinegun' && tower.lastAttackAt !== null && tower.lastAttackAt !== undefined) {
      if (timeMs - tower.lastAttackAt > 3000) tower.heat = 0;
    }

    const base = TOWER_TYPES[tower.type];
    const { stats, beh, skills } = combatProfile(state, tower);

    // support: 直接攻撃の代わりにパルス — 1.5秒ごとに範囲内の敵へ微弱ダメージ+0.1秒フリーズ
    if (tower.type === 'support') {
      if (tower.cooldown <= 0) {
        const bonuses = bonusesFor(state, tower.type);
        const dmgMult = bonuses?.dmgMult ?? 1;
        const speedMult = bonuses?.speedMult ?? 1;
        const pulseRange = stats.range * (tower.buffRangeMult ?? 1) * (skills.has('sp_wide') ? 1.3 : 1);
        const rSq = pulseRange * pulseRange;
        let hitAny = false;
        for (const enemy of state.enemies) {
          if (!enemy.alive) continue;
          const dx = enemy.x - tower.x;
          const dy = enemy.y - tower.y;
          if (dx * dx + dy * dy > rSq) continue;
          const frozenUntil = timeMs + 100;
          enemy.frozenUntil = Math.max(enemy.frozenUntil ?? 0, frozenUntil);
          enemy.slowUntil = Math.max(enemy.slowUntil ?? 0, frozenUntil);
          enemy.slowFactor = Math.min(enemy.slowFactor ?? 1, 0.02);
          applyDamage(state, enemy, (3 + tower.level * 2) * dmgMult, tower);
          hitAny = true;
        }
        if (hitAny) {
          addParticles(state, tower.x, tower.y, '#e8f4ff', 8, 300, 2.5);
          tower.cooldown = 1500 / speedMult;
        } else {
          tower.cooldown = 120; // 敵がいない時は軽く待機
        }
      }
      continue;
    }
    if (stats.rate <= 0) continue;

    // support buff は発射時の range/rate に乗る(damage自体はバフしない)。
    stats.range *= tower.buffRangeMult ?? 1;
    stats.rate *= tower.buffSpeedMult ?? 1;
    const rangeSq = stats.range * stats.range;

    const inRange = [];
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.x - tower.x;
      const dy = enemy.y - tower.y;
      if (dx * dx + dy * dy > rangeSq) continue;
      inRange.push(enemy);
    }
    // 照準: 最も進んだ敵優先(従来通り)
    inRange.sort((a, b) => b.dist - a.dist);

    if (tower.cooldown > 0 || inRange.length === 0) continue;

    const critInfo = critInfoFor(tower, skills);
    let shotsFired = 0;

    if (base.projSpeed === 0) {
      // hexagon: projectile を使わない即着チェイン雷
      hexagonStrike(state, tower, stats, beh, inRange[0], critInfo);
      shotsFired = 1;
    } else {
      const shots = beh.shots;
      for (let i = 0; i < shots; i++) {
        let target = inRange[0];
        if (tower.type === 'star' && !beh.focus) {
          target = inRange[i % inRange.length];
        } else if (tower.type === 'machinegun' && skills.has('m_dual')) {
          target = inRange[i % inRange.length];
        }
        state.projectiles.push(makeProjectile(state, tower, stats, beh, target, i, critInfo));
      }
      shotsFired = shots;
    }

    muzzleFlash(state, tower, base.color);

    let heatMult = 1;
    if (tower.type === 'machinegun') {
      tower.heat = (tower.heat ?? 0) + shotsFired;
      tower.lastAttackAt = timeMs;
      // m_heat は 25発以上の連射中、攻速+50%(上限あり)とする。
      if (skills.has('m_heat') && tower.heat >= 25) heatMult = 1.5;
    }
    tower.cooldown = 1000 / (stats.rate * heatMult);
  }

  // --- projectile 移動・着弾 ---
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const projectile = state.projectiles[i];

    if (projectile.linear) {
      if (updateLinearProjectile(state, projectile, dtMs)) removeProjectile(state, i);
      continue;
    }

    if (projectile.guided) {
      if (updateGuidedProjectile(state, projectile, dtMs)) removeProjectile(state, i);
      continue;
    }

    // ホーミング projectile(circle/triangle/square/star/machinegun通常弾)
    const target = projectile.target;
    if (!target || !target.alive) {
      removeProjectile(state, i);
      continue;
    }

    const aimX = target.x + projectile.aimOX;
    const aimY = target.y + projectile.aimOY;
    const dx = aimX - projectile.x;
    const dy = aimY - projectile.y;
    const distance = Math.hypot(dx, dy);
    if (distance > 0) {
      const step = projectile.speed * dtMs / 1000;
      projectile.x += dx / distance * step;
      projectile.y += dy / distance * step;
    }

    if (Math.hypot(target.x - projectile.x, target.y - projectile.y) > 10) continue;

    projectileImpact(state, projectile, target);
    removeProjectile(state, i);
  }

  // --- burn 処理(延焼dot。critは乗らない) ---
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    if (enemy.burnUntil && timeMs < enemy.burnUntil && enemy.burnDps) {
      applyDamage(state, enemy, enemy.burnDps * dtMs / 1000, enemy.burnOwner ?? null, { allowCrit: false });
    }
  }

  // --- bolt 寿命管理 ---
  for (let i = state.bolts.length - 1; i >= 0; i--) {
    const bolt = state.bolts[i];
    bolt.life -= dtMs;
    if (bolt.life <= 0) state.bolts.splice(i, 1);
  }

  // --- particle 寿命管理(従来通り) ---
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const particle = state.particles[i];
    particle.life -= dtMs;
    particle.x += particle.vx * dtMs / 1000;
    particle.y += particle.vy * dtMs / 1000;
    if (particle.life <= 0) state.particles.splice(i, 1);
  }
}
