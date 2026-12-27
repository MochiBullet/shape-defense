// audio.js — WebAudio 合成SE(依存ゼロ。node/非対応環境では無音no-op)

let audioContext = null;
let audioUnavailable = false;
let muted = false;

function getAudioContext() {
  if (audioContext) return audioContext;
  if (audioUnavailable) return null;

  try {
    const root = typeof globalThis === 'undefined' ? undefined : globalThis;
    const AudioContextCtor = root && (root.AudioContext || root.webkitAudioContext);
    if (!AudioContextCtor) {
      audioUnavailable = true;
      return null;
    }
    audioContext = new AudioContextCtor();
    return audioContext;
  } catch {
    audioUnavailable = true;
    audioContext = null;
    return null;
  }
}

function tryResume(ctx) {
  try {
    if (!ctx || typeof ctx.resume !== 'function') return;
    const result = ctx.resume();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // 無音で無視
  }
}

function safeDisconnect(node) {
  try {
    if (node && typeof node.disconnect === 'function') node.disconnect();
  } catch {
    // 無視
  }
}

function playTone(ctx, {
  type = 'sine',
  startFreq = 440,
  endFreq = startFreq,
  durationMs = 100,
  delayMs = 0,
  volume = 0.08,
}) {
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + delayMs / 1000;
    const end = start + durationMs / 1000;

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, startFreq), start);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), end);
    }

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
    osc.onended = () => {
      safeDisconnect(osc);
      safeDisconnect(gain);
    };
  } catch {
    // 無音で無視
  }
}

function playShoot(ctx) {
  playTone(ctx, {
    type: 'square',
    startFreq: 800 + Math.random() * 400,
    durationMs: 55,
    volume: 0.05,
  });
}

function playKill(ctx) {
  playTone(ctx, {
    type: 'triangle',
    startFreq: 600,
    endFreq: 200,
    durationMs: 100,
    volume: 0.08,
  });
}

function playLeak(ctx) {
  playTone(ctx, {
    type: 'sawtooth',
    startFreq: 150,
    durationMs: 250,
    volume: 0.1,
  });
}

function playWaveStart(ctx) {
  playTone(ctx, { type: 'sine', startFreq: 440, durationMs: 85, volume: 0.08 });
  playTone(ctx, { type: 'sine', startFreq: 660, durationMs: 90, delayMs: 95, volume: 0.08 });
}

function playBoss(ctx) {
  playTone(ctx, { type: 'sine', startFreq: 80, durationMs: 130, volume: 0.12 });
  playTone(ctx, { type: 'sine', startFreq: 80, durationMs: 130, delayMs: 150, volume: 0.12 });
}

function playGameOver(ctx) {
  playTone(ctx, { type: 'triangle', startFreq: 440, durationMs: 120, volume: 0.09 });
  playTone(ctx, { type: 'triangle', startFreq: 330, durationMs: 120, delayMs: 125, volume: 0.09 });
  playTone(ctx, { type: 'triangle', startFreq: 220, durationMs: 140, delayMs: 250, volume: 0.09 });
}

function playWinWave(ctx) {
  playTone(ctx, { type: 'sine', startFreq: 440, durationMs: 80, volume: 0.07 });
  playTone(ctx, { type: 'sine', startFreq: 554, durationMs: 80, delayMs: 85, volume: 0.07 });
  playTone(ctx, { type: 'sine', startFreq: 659, durationMs: 100, delayMs: 170, volume: 0.07 });
}

function playMerge(ctx) {
  playTone(ctx, {
    type: 'sine',
    startFreq: 1200,
    endFreq: 1800,
    durationMs: 100,
    volume: 0.07,
  });
}

function playUpgrade(ctx) {
  playTone(ctx, {
    type: 'sine',
    startFreq: 500,
    endFreq: 750,
    durationMs: 100,
    volume: 0.07,
  });
}

function playPlace(ctx) {
  playTone(ctx, {
    type: 'triangle',
    startFreq: 300,
    durationMs: 70,
    volume: 0.08,
  });
}

function playError(ctx) {
  playTone(ctx, {
    type: 'square',
    startFreq: 200,
    durationMs: 80,
    volume: 0.07,
  });
}

function playClick(ctx) {
  playTone(ctx, {
    type: 'square',
    startFreq: 1000,
    durationMs: 30,
    volume: 0.05,
  });
}

const SOUND_PLAYERS = {
  shoot: playShoot,
  kill: playKill,
  leak: playLeak,
  wavestart: playWaveStart,
  boss: playBoss,
  gameover: playGameOver,
  winwave: playWinWave,
  'win-wave': playWinWave,
  merge: playMerge,
  upgrade: playUpgrade,
  place: playPlace,
  error: playError,
  click: playClick,
};

export function initAudio() {
  try {
    const ctx = getAudioContext();
    tryResume(ctx);
    return ctx;
  } catch {
    return null;
  }
}

export function sfx(name) {
  if (muted) return;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    tryResume(ctx);
    const player = SOUND_PLAYERS[name];
    if (player) player(ctx);
  } catch {
    // 無音で無視
  }
}

export function setMuted(b) {
  muted = Boolean(b);
}

export function isMuted() {
  return muted;
}
