import { createTrigger, levelOf, hitsPillar } from './logic.js';

// Keep the playfield at the classic Flappy Bird resolution. The canvas is
// scaled by CSS, while the source sprites stay crisp and pixel-perfect.
const W = 288, H = 512, GROUND = 400, BX = 68, R = 12;
const GRAVITY = 1500, FLAP = 390, MAX_FALL = 650;
const SPEED = 120, PW = 52, GAP = 112, SPACING = 174;
const CHEAT_TARGET_OFFSET = 10;
const START_BUTTON = { y: 274, w: 116, h: 70 };
const RESTART_DELAY = 1000;

const $ = (id) => document.getElementById(id);
const cv = $('game'), g = cv.getContext('2d');
const storedSettings = JSON.parse(localStorage.getItem('settings') || '{}');
const settings = {
  threshold: storedSettings.threshold ?? 35,
  volume: storedSettings.volume ?? 100,
};
const saveSettings = () => localStorage.setItem('settings', JSON.stringify(settings));
localStorage.removeItem('rounds');

let state = 'idle'; // idle | ready | play | over
let paused = false, score = 0, restartAt = 0;
let cheatMode = settings.threshold === 7;
let lastScore = Number(localStorage.getItem('lastScore') || 0);
let highScore = Number(localStorage.getItem('highScore') ?? lastScore);
let y = H / 2 - 20, vy = 0, pillars = [], groundX = 0;
let trigger = createTrigger();

const view = { width: 0, height: 0, scale: 1, worldWidth: W, offsetX: 0, offsetY: 0, dpr: 1 };

function resizeCanvas() {
  view.width = window.innerWidth;
  view.height = window.innerHeight;
  view.dpr = Math.min(2, window.devicePixelRatio || 1);
  // Fill the whole window vertically and extend the playfield horizontally.
  // This keeps the pixel art crisp without leaving plain side bars on wide windows.
  view.scale = view.height / H;
  view.worldWidth = Math.max(W, view.width / view.scale);
  view.offsetX = 0;
  view.offsetY = 0;
  cv.width = Math.max(1, Math.round(view.width * view.dpr));
  cv.height = Math.max(1, Math.round(view.height * view.dpr));
}

function screenWidth() { return view.worldWidth; }
function startButton() { return { ...START_BUTTON, x: (screenWidth() - START_BUTTON.w) / 2 }; }

const atlas = new Image();
atlas.src = new URL('./assets/flappy-atlas.png', import.meta.url).href;
const titleImage = new Image();
titleImage.src = new URL('./assets/flappymic-title.png', import.meta.url).href;

const sprites = {
  background: [0, 0, 288, 512],
  land: [584, 0, 336, 112],
  pipeDown: [112, 646, 52, 320],
  pipeUp: [168, 646, 52, 320],
  bird0: [0, 969, 48, 48],
  bird1: [56, 969, 48, 48],
  bird2: [112, 969, 48, 48],
  play: [702, 234, 116, 70],
  ready: [584, 116, 196, 62],
  gameOver: [784, 116, 204, 54],
};

// ---------- Audio: sound effects + mic ----------
const ac = new AudioContext({ latencyHint: 'interactive' });
let micNode, micStarting, inputLevel = 0;

function tone(f1, f2, dur, type = 'square', vol = 0.12, delay = 0) {
  const masterVolume = settings.volume / 100;
  if (masterVolume <= 0) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), a = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f1, t);
  o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  a.gain.setValueAtTime(vol * masterVolume, t);
  a.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(a).connect(ac.destination);
  o.start(t);
  o.stop(t + dur);
}
const sfx = {
  flap: () => tone(260, 620, 0.08, 'triangle', 0.25),
  point: () => { tone(988, 988, 0.07); tone(1319, 1319, 0.14, 'square', 0.12, 0.07); },
  hit: () => { tone(200, 40, 0.3, 'sawtooth', 0.25); tone(700, 120, 0.6, 'sine', 0.15, 0.25); },
};

function startMic() {
  // noiseSuppression would filter out blowing, autoGainControl would shift the level under the threshold slider
  micStarting ??= Promise.resolve()
    .then(() => navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 1 },
      latency: { ideal: 0.01 },
    } }))
    .then(async (stream) => {
      const source = ac.createMediaStreamSource(stream);
      try {
        await ac.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url).href);
        micNode = new AudioWorkletNode(ac, 'mic-level', {
          channelCount: 1,
          channelCountMode: 'explicit',
          outputChannelCount: [1],
        });
        micNode.port.onmessage = (e) => onMicLevel(e.data);
        micNode.onprocessorerror = () => {
          micNode.port.onmessage = null;
          micNode.onprocessorerror = null;
          source.disconnect();
          micNode.disconnect();
          pollMic(source);
        };
        source.connect(micNode);
        micNode.connect(ac.destination);
      } catch {
        // Older webviews may not support worklets or loading their modules.
        source.disconnect();
        micNode?.disconnect();
        pollMic(source);
      }
      $('micError').hidden = true;
    })
    .catch((e) => {
      micStarting = null; // retry on next "Neues Spiel"
      $('micError').textContent = `Mikrofon nicht verfügbar: ${e.message}`;
      $('micError').hidden = false;
    });
}
function pollMic(source) {
  const analyser = ac.createAnalyser();
  analyser.fftSize = 512;
  const samples = new Float32Array(analyser.fftSize);
  source.connect(analyser);
  setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    onMicLevel(levelOf(samples));
  }, 4);
}

function onMicLevel(level) {
  inputLevel = level;
  // Evaluate every audio window, including the quiet ones between two renders.
  // jump() handles pause, game-over and cheat mode before changing the bird.
  if (trigger(level, settings.threshold)) jump();
}

// ---------- Game ----------
function startRound() {
  ac.resume();
  startMic();
  y = H / 2 - 20;
  vy = 0;
  pillars = [];
  score = 0;
  restartAt = 0;
  paused = false;
  trigger = createTrigger();
  state = 'ready';
  updatePausePanel();
}

function jump(fromInput = true) {
  if (paused) return;
  if (fromInput && cheatMode) return;
  if (state === 'ready') state = 'play';
  if (state !== 'play') return;
  vy = -FLAP;
  sfx.flap();
}

function togglePause() {
  if (state !== 'idle' && state !== 'play' && state !== 'ready' && state !== 'over') return;
  paused = !paused;
  if (!paused) ac.resume();
  updatePausePanel();
}

function die() {
  sfx.hit();
  lastScore = score;
  localStorage.setItem('lastScore', String(lastScore));
  highScore = Math.max(highScore, score);
  localStorage.setItem('highScore', String(highScore));
  state = 'over';
  paused = false;
  restartAt = performance.now() + RESTART_DELAY;
  updatePausePanel();
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function maybeCheatJump() {
  // Use the same jump impulse as a real input. Only flap while descending and
  // once the bird is below the centre of the next gap, so each jump is timed
  // by the actual physics instead of moving the bird directly.
  const next = pillars.find((p) => p.x + PW >= BX - (R - 2));
  if (next && vy > 0 && y > next.gapY + CHEAT_TARGET_OFFSET) jump(false);
}

function update(dt) {
  if (paused) return;
  if (state === 'over') {
    if (performance.now() >= restartAt) {
      startRound();
      return;
    }
    // Let the bird drop while the game-over screen counts down.
    vy = Math.min(vy + GRAVITY * dt, MAX_FALL);
    y = Math.min(y + vy * dt, GROUND - R);
    return;
  }
  if (state !== 'ready' && state !== 'play') return;
  groundX = (groundX + SPEED * dt) % sprites.land[2];
  if (state === 'ready') { y = H / 2 - 20 + Math.sin(performance.now() / 250) * 6; return; }

  vy = Math.min(vy + GRAVITY * dt, MAX_FALL);
  y += vy * dt;
  if (y < R) { y = R; vy = 0; }

  const lo = 60 + GAP / 2, hi = GROUND - 60 - GAP / 2;
  if (!pillars.length) {
    pillars.push({ x: BX + 220, gapY: H / 2, scored: false });
  }
  while (pillars[pillars.length - 1].x < screenWidth()) {
    const last = pillars[pillars.length - 1];
    pillars.push({
      x: last.x + SPACING,
      gapY: clamp(last.gapY + (Math.random() * 2 - 1) * 170, lo, hi),
      scored: false,
    });
  }
  for (const p of pillars) {
    p.x -= SPEED * dt;
    if (!p.scored && p.x + PW < BX) { p.scored = true; score++; sfx.point(); }
    if (hitsPillar(BX, y, R - 2, p.x, PW, p.gapY, GAP)) return die();
  }
  pillars = pillars.filter((p) => p.x > -PW);
  if (y + R >= GROUND) { y = GROUND - R; die(); }
}

// ---------- Drawing ----------
function sprite(name, dx, dy, dw = sprites[name][2], dh = sprites[name][3]) {
  if (!atlas.complete || !atlas.naturalWidth) return;
  const [sx, sy, sw, sh] = sprites[name];
  g.drawImage(atlas, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawTitle() {
  if (!titleImage.complete || !titleImage.naturalWidth) return;
  const width = Math.min(220, screenWidth() - 32);
  const height = width * titleImage.naturalHeight / titleImage.naturalWidth;
  g.drawImage(titleImage, (screenWidth() - width) / 2, 70, width, height);
}

function text(s, x, ty, size) {
  g.font = `900 ${size}px monospace`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = Math.max(2, size / 6);
  g.strokeStyle = '#543f31'; g.fillStyle = '#fff';
  g.strokeText(s, x, ty); g.fillText(s, x, ty);
}

function drawBird() {
  g.save();
  g.translate(BX, y);
  g.rotate(state === 'ready' ? 0 : clamp(vy / 520, -0.5, 1.35));
  const frame = Math.floor(performance.now() / 110) % 3;
  sprite(`bird${frame}`, -24, -24);
  g.restore();
}

function drawPipePair(p) {
  // The atlas contains the original 52px-wide pipes: pipeDown has its cap at
  // the lower end, pipeUp has its cap at the upper end.
  sprite('pipeDown', p.x, p.gapY - GAP / 2 - 320);
  sprite('pipeUp', p.x, p.gapY + GAP / 2);
}

function drawLand() {
  for (let x = -groundX; x < screenWidth(); x += sprites.land[2]) sprite('land', x, GROUND);
}

function drawScore() {
  const digits = String(score);
  const width = digits.length * 16;
  digits.split('').forEach((digit, i) => {
    const n = Number(digit);
    const [sx, sy, sw, sh] = [
      [272, 612, 16, 20], [272, 954, 16, 20], [272, 978, 16, 20],
      [260, 1002, 16, 20], [1000, 0, 16, 20], [1000, 24, 16, 20],
      [1008, 52, 16, 20], [1008, 84, 16, 20], [584, 484, 16, 20],
      [620, 412, 16, 20],
    ][n];
    if (atlas.complete && atlas.naturalWidth) {
      g.drawImage(atlas, sx, sy, sw, sh, screenWidth() / 2 - width / 2 + i * 16, 18, sw, sh);
    }
  });
}

function draw() {
  g.save();
  g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  g.fillStyle = '#70c7d1';
  g.fillRect(0, 0, view.width, view.height);
  g.setTransform(
    view.dpr * view.scale, 0, 0, view.dpr * view.scale,
    view.dpr * view.offsetX, view.dpr * view.offsetY,
  );
  g.imageSmoothingEnabled = false;
  for (let x = 0; x < screenWidth(); x += sprites.background[2]) sprite('background', x, 0);

  for (const p of pillars) drawPipePair(p);
  drawLand();

  if (state === 'idle') {
    const button = startButton();
    drawTitle();
    drawBird();
    sprite('play', button.x, button.y);
    text('START', screenWidth() / 2, 366, 11);
    g.restore();
    return;
  }

  drawBird();
  if (state === 'play' || state === 'over') drawScore();

  if (state === 'ready' && !paused) {
    sprite('ready', (screenWidth() - sprites.ready[2]) / 2, 76);
    text('WARTE AUF EIN LAUTES', screenWidth() / 2, 166, 9);
    text('GERÄUSCH', screenWidth() / 2, 184, 11);
    text(`Last Score: ${lastScore}`, screenWidth() / 2, 210, 10);
    text(`Highscore: ${highScore}`, screenWidth() / 2, 228, 10);
  }

  if (paused || state === 'over') {
    g.fillStyle = 'rgba(52, 65, 55, 0.28)';
    g.fillRect(0, 0, screenWidth(), H);
    if (paused) text('PAUSE', screenWidth() / 2, 244, 24);
    else {
      sprite('gameOver', (screenWidth() - sprites.gameOver[2]) / 2, 140);
      text(`${score} ${score === 1 ? 'PUNKT' : 'PUNKTE'}`, screenWidth() / 2, 220, 14);
    }
  }
  g.restore();
}

// ---------- UI ----------
function updatePausePanel() {
  $('pausePanel').hidden = !paused;
}

function syncSettingsUi() {
  $('threshold').value = settings.threshold;
  $('thresholdVal').textContent = settings.threshold;
  $('volume').value = settings.volume;
  $('volumeVal').textContent = settings.volume;
}

const threshold = $('threshold');
threshold.oninput = () => {
  settings.threshold = +threshold.value;
  cheatMode = settings.threshold === 7;
  $('thresholdVal').textContent = threshold.value;
  saveSettings();
};
const volume = $('volume');
volume.oninput = () => {
  settings.volume = +volume.value;
  $('volumeVal').textContent = volume.value;
  saveSettings();
};
$('resume').onclick = togglePause;
$('resetHighScore').onclick = () => {
  highScore = 0;
  localStorage.setItem('highScore', '0');
};

function worldPoint(e) {
  const rect = cv.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left - view.offsetX) / view.scale,
    y: (e.clientY - rect.top - view.offsetY) / view.scale,
  };
}

cv.addEventListener('pointerdown', (e) => {
  ac.resume();
  if (paused) return;
  const point = worldPoint(e);
  if (state === 'idle') {
    const button = startButton();
    if (point.x >= button.x && point.x <= button.x + button.w &&
        point.y >= button.y && point.y <= button.y + button.h) startRound();
    return;
  }
  if (state === 'ready' || state === 'play') jump();
});

addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'Digit7' || e.code === 'Numpad7') {
    e.preventDefault();
    if (!e.repeat) cheatMode = !cheatMode;
  } else if (e.code === 'Space') {
    e.preventDefault();
    if (state === 'idle') startRound();
    else jump();
  }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault(); });
addEventListener('resize', resizeCanvas);
addEventListener('pointerdown', () => ac.resume());

let prev = performance.now();
function frame(t) {
  const dt = Math.min((t - prev) / 1000, 1 / 30); // clamp so a stalled frame can't tunnel through pillars
  prev = t;
  if (!paused && cheatMode) {
    if (state === 'ready') jump(false);
    else if (state === 'play') maybeCheatJump();
  }
  $('level').style.width = inputLevel + '%';
  $('mark').style.left = settings.threshold + '%';
  $('meter').classList.toggle('hot', inputLevel >= settings.threshold);
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

resizeCanvas();
syncSettingsUi();
updatePausePanel();
requestAnimationFrame(frame);
