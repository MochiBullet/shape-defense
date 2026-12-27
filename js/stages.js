// stages.js — v6 ステージ手続き生成(DOM非依存・決定的)
import { COLS, ROWS } from './config.js';

const STAGE_COUNT = 100;
const MIN_TILES = 24;
// パスが盤面を埋め尽くしすぎないための内部上限(契約上の上限ではない)
const MAX_TILES = 110;
const SEARCH_BUDGET = 12000;
const MAX_SEED_RETRIES = 1024;

// n % 3 の値 → archetype(1=zigzag / 2=serpentine / 0=spinal)
const ARCHETYPE_BY_MOD = {
  0: 'spinal',
  1: 'zigzag',
  2: 'serpentine',
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tileKey(x, y) {
  return y * COLS + x;
}

function initialSeed(n) {
  // ステージごとに独立した固定シード。生成失敗時はここから +1 ずつ進める。
  return (0x000051AB + Math.imul(n, 0x9E3779B9)) >>> 0;
}

function chooseStartY(rand, archetype) {
  if (archetype === 'serpentine') {
    // 上か下の端寄りから始めて縦のうねりを作りやすくする
    return rand() < 0.5
      ? 1 + Math.floor(rand() * 3)
      : ROWS - 4 + Math.floor(rand() * 3);
  }
  if (archetype === 'spinal') {
    const center = (ROWS - 1) / 2;
    return Math.max(1, Math.min(ROWS - 2, Math.round(center + (rand() * 4 - 2))));
  }
  return 1 + Math.floor(rand() * (ROWS - 2));
}

function candidateWeight(nx, ny, dx, dy, archetype, pathLength, lastDx, lastDy) {
  let weight = 1;

  if (archetype === 'zigzag') {
    // 横移動(特に東進)を厚くし、右端寸前で折り返すジグザグを誘発
    if (dx === 1) weight *= 3.2;
    if (dx === -1) weight *= 1.2;
    if (dy !== 0) weight *= 1.35;
    if (lastDy !== 0 && dy !== 0) weight *= 1.25;
  } else if (archetype === 'serpentine') {
    // 西戻りを抑えて東へ進みつつ、縦移動を厚くする
    if (dx === 1) weight *= 2.4;
    if (dx === -1) weight *= 0.28;
    if (dy !== 0) weight *= 2.8;
  } else {
    // spinal: 中央帯を長く這うように中央付近のタイルを優遇
    const center = (ROWS - 1) / 2;
    const centerDist = Math.abs(ny - center);
    if (centerDist <= 1.5) weight *= 2.4;
    else if (centerDist <= 3) weight *= 1.2;
    else if (centerDist <= 4.5) weight *= 0.55;
    else weight *= 0.25;

    if (dx === 1) weight *= 2.4;
    if (dx === -1) weight *= 1.05;
    if (dy !== 0) weight *= 1.3;
  }

  // 最低長を満たす前に右端へ張り付くと失敗しやすいので少し抑える
  if (nx === COLS - 2 && pathLength < MIN_TILES - 4) weight *= 0.75;

  return weight;
}

function orderedCandidates(x, y, archetype, pathLength, lastDx, lastDy, rand) {
  const candidates = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
    // 入口端(x=0)へ途中で戻ると視認しにくいため、開始直後の縦移動以外では使わない
    if (nx === 0 && pathLength > 1) continue;

    candidates.push({
      x: nx,
      y: ny,
      weight: candidateWeight(nx, ny, dx, dy, archetype, pathLength, lastDx, lastDy),
    });
  }

  // 重み付きの無作為順序(復元抽出なし)。乱数生成器だけに依存し、決定的。
  const ordered = [];
  const remaining = candidates.slice();
  while (remaining.length > 0) {
    const total = remaining.reduce((sum, candidate) => sum + candidate.weight, 0);
    let roll = rand() * total;
    let index = remaining.length - 1;
    for (let i = 0; i < remaining.length; i++) {
      roll -= remaining[i].weight;
      if (roll < 0) {
        index = i;
        break;
      }
    }
    ordered.push(remaining.splice(index, 1)[0]);
  }
  return ordered;
}

function searchPath(seed, archetype) {
  const rand = mulberry32(seed);
  const startY = chooseStartY(rand, archetype);
  const path = [[0, startY]];
  const visited = new Set([tileKey(0, startY)]);
  const stack = [{ x: 0, y: startY, order: null, index: 0 }];
  let searchSteps = 0;

  while (stack.length > 0) {
    searchSteps += 1;
    if (searchSteps > SEARCH_BUDGET) return null;

    const frame = stack[stack.length - 1];
    if (!frame.order) {
      let lastDx = 0;
      let lastDy = 0;
      if (path.length >= 2) {
        const prev = path[path.length - 2];
        const curr = path[path.length - 1];
        lastDx = Math.sign(curr[0] - prev[0]);
        lastDy = Math.sign(curr[1] - prev[1]);
      }
      frame.order = orderedCandidates(frame.x, frame.y, archetype, path.length, lastDx, lastDy, rand);
    }

    let advanced = false;
    while (frame.index < frame.order.length) {
      const candidate = frame.order[frame.index];
      frame.index += 1;
      const key = tileKey(candidate.x, candidate.y);
      if (visited.has(key)) continue;

      if (candidate.x === COLS - 1) {
        // ゴール列には最低長を満たした時だけ入る(途中で右端へ触れない)
        if (path.length + 1 >= MIN_TILES) {
          path.push([candidate.x, candidate.y]);
          return path.map(([x, y]) => [x, y]);
        }
        continue;
      }

      if (path.length + 1 > MAX_TILES) continue;

      visited.add(key);
      path.push([candidate.x, candidate.y]);
      stack.push({ x: candidate.x, y: candidate.y, order: null, index: 0 });
      advanced = true;
      break;
    }

    if (!advanced) {
      // この分岐は行き止まり。現パスから外してバックトラックする。
      visited.delete(tileKey(frame.x, frame.y));
      path.pop();
      stack.pop();
    }
  }

  return null;
}

function isValidTiles(tiles) {
  if (!Array.isArray(tiles) || tiles.length < MIN_TILES) return false;
  if (tiles[0][0] !== 0 || tiles[tiles.length - 1][0] !== COLS - 1) return false;

  const seen = new Set();
  for (let i = 0; i < tiles.length; i++) {
    const [x, y] = tiles[i];
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return false;
    if (i > 0 && i < tiles.length - 1 && x === COLS - 1) return false;

    const key = tileKey(x, y);
    if (seen.has(key)) return false;
    seen.add(key);

    if (i > 0) {
      const [px, py] = tiles[i - 1];
      const manhattan = Math.abs(x - px) + Math.abs(y - py);
      if (manhattan !== 1) return false;
    }
  }
  return true;
}

function generateTiles(n, archetype) {
  let seed = initialSeed(n);
  for (let retry = 0; retry < MAX_SEED_RETRIES; retry++) {
    const tiles = searchPath(seed, archetype);
    if (isValidTiles(tiles)) return tiles;
    // 契約: 失敗時はシード+1でリトライ(決定的)
    seed = (seed + 1) >>> 0;
  }
  throw new Error(`stage ${n}: valid path was not generated after ${MAX_SEED_RETRIES} deterministic retries`);
}

export function getStage(n) {
  if (!Number.isInteger(n) || n < 1 || n > STAGE_COUNT) {
    throw new RangeError(`getStage expects an integer in range 1..${STAGE_COUNT}: ${n}`);
  }

  const archetype = ARCHETYPE_BY_MOD[n % 3];
  const waypoints = generateTiles(n, archetype);

  return {
    n,
    name: `Stage ${n}`,
    archetype,
    waypoints,
    waveCount: Math.min(20, 8 + Math.floor(n / 4)),
    hpMult: 1 + 0.12 * (n - 1),
    rewardMult: 1 + 0.05 * (n - 1),
  };
}

export function stageCount() {
  return STAGE_COUNT;
}
