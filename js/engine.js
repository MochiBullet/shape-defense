import { TILE, CONFIG, ENEMY_TYPES } from './config.js';

export function createPath(waypoints) {
  const points = waypoints.map(([tx, ty]) => ({
    x: tx * TILE + TILE / 2,
    y: ty * TILE + TILE / 2,
  }));

  const segments = [];
  let length = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segments.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, start: length, len });
    length += len;
  }

  const first = points[0] ?? { x: 0, y: 0 };
  const last = points[points.length - 1] ?? first;

  return {
    points,
    length,
    posAt(dist) {
      if (dist <= 0) return { x: first.x, y: first.y };
      if (dist >= length) return { x: last.x, y: last.y };
      for (const seg of segments) {
        if (dist <= seg.start + seg.len) {
          const t = seg.len === 0 ? 0 : (dist - seg.start) / seg.len;
          return {
            x: seg.ax + (seg.bx - seg.ax) * t,
            y: seg.ay + (seg.by - seg.ay) * t,
          };
        }
      }
      return { x: last.x, y: last.y };
    },
  };
}

function pickWeighted(weights) {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = Math.random() * total;
  for (const [type, weight] of entries) {
    roll -= weight;
    if (roll < 0) return type;
  }
  return entries[entries.length - 1][0];
}

export function waveComposition(n) {
  const count = 5 + n * 2;
  const intervalMs = Math.max(400, 700 - (n - 1) * 15);
  const weights = { circle: 100 };

  if (n >= 2) {
    weights.circle -= 25;
    weights.triangle = 25;
  }
  if (n >= 3) {
    weights.circle -= 20;
    weights.square = 20;
  }
  if (n >= 4) {
    weights.circle -= 20;
    weights.diamond = 20;
  }
  if (n % 5 === 0 && weights.square) {
    weights.circle -= weights.square;
    weights.square *= 2;
  }

  const composition = [];
  for (let i = 0; i < count; i++) {
    composition.push({ type: pickWeighted(weights), delayMs: intervalMs });
  }
  if (n % 10 === 0) {
    composition.push({ type: 'boss', delayMs: 1500 });
  }
  return composition;
}

export function startWave(state, path) {
  // v6: ステージがある場合は waveCount を超えてスポーンさせない。
  // 通常モード(stageなし)では従来通り無制限。
  const waveLimit = state.stage?.waveCount ?? Infinity;
  if (state.wave > waveLimit) {
    state.spawnQueue = [];
    state.spawnTimer = 0;
    return;
  }

  let atMs = 0;
  state.spawnQueue = waveComposition(state.wave).map(({ type, delayMs }) => {
    atMs += delayMs;
    return { type, atMs };
  });
  state.phase = 'wave';
  state.spawnTimer = 0;
}

export function updateEngine(state, path, dtMs) {
  state.timeMs = (state.timeMs ?? 0) + dtMs;

  if (state.phase === 'wave') {
    state.spawnTimer += dtMs;
    while (state.spawnQueue.length > 0 && state.spawnQueue[0].atMs <= state.spawnTimer) {
      const { type } = state.spawnQueue.shift();
      const base = ENEMY_TYPES[type];
      let hp = base.hp * 30 * (1 + (state.wave - 1) * CONFIG.waveHpGrowth);
      // 指数スケーリング: waveExpStart以降、超過waveごとに乗算で強化される
      const overWave = state.wave - (CONFIG.waveExpStart ?? Infinity);
      if (overWave > 0) {
        hp *= Math.pow(CONFIG.waveExpGrowth ?? 1, overWave);
      }
      let reward = type === 'boss' ? base.reward + state.wave * 10 : base.reward;

      // v6: ステージ難易度/報酬倍率。stageなしの通常モードは従来値をそのまま使う。
      if (state.stage) {
        hp = Math.round(hp * (state.stage.hpMult ?? 1));
        reward = Math.round(reward * (state.stage.rewardMult ?? 1));
      }

      const pos = path.posAt(0);
      state.enemies.push({
        type,
        x: pos.x,
        y: pos.y,
        dist: 0,
        hp,
        maxHp: hp,
        speed: base.speed * (state.perkEnemySpeedMult ?? 1),
        slowUntil: 0,
        reward,
        leakDamage: base.leakDamage ?? 1,
        alive: true,
        size: base.size,
        color: base.color,
      });
    }
  }

  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const slow = state.timeMs < enemy.slowUntil;
    const effectiveSpeed = enemy.speed * (slow ? (enemy.slowFactor ?? 0.4) : 1);
    enemy.dist += effectiveSpeed * dtMs / 1000;
    const pos = path.posAt(enemy.dist);
    enemy.x = pos.x;
    enemy.y = pos.y;
    if (enemy.dist >= path.length) {
      enemy.alive = false;
      state.lives -= enemy.leakDamage ?? 1;
      state.leakedThisFrame = (state.leakedThisFrame ?? 0) + 1;
    }
  }

  state.enemies = state.enemies.filter((enemy) => enemy.alive);

  if (state.phase === 'wave' && state.spawnQueue.length === 0 && state.enemies.length === 0) {
    // クリアボーナス自体はステージ最終waveでも従来通り付与し、
    // 遷移先phaseだけを v6 の stagewin に分岐する。
    state.gold += 20 + state.wave * 4;
    if (state.stage && state.wave >= state.stage.waveCount) {
      state.phase = 'stagewin';
      state.stageCleared = true;
    } else {
      state.phase = 'build';
    }
    state.msg = 'wave clear bonus!';
  }
}
