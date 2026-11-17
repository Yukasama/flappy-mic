import { createTrigger, levelOf, hitsPillar } from './logic.js';

// Keep the playfield at the classic Flappy Bird resolution. The canvas is
// scaled by CSS, while the source sprites stay crisp and pixel-perfect.
const W = 288, H = 512, GROUND = 400, BX = 68, R = 12;
const GRAVITY = 1500, FLAP = 390, MAX_FALL = 650;
const SPEED = 120, PW = 52, GAP = 112, SPACING = 174;

const $ = (id) => document.getElementById(id);
const cv = $('game'), g = cv.getContext('2d');
cv.width = W * 2; cv.height = H * 2; // 2x for sharp text on HiDPI screens
g.scale(2, 2);

const settings = { threshold: 55, cooldown: 250, sound: true, ...JSON.parse(localStorage.getItem('settings') || '{}') };
const saveSettings = () => localStorage.setItem('settings', JSON.stringify(settings));
const rounds = JSON.parse(localStorage.getItem('rounds') || '[]');
const storeRounds = () => localStorage.setItem('rounds', JSON.stringify(rounds));
const best = () => Math.max(0, ...rounds.map((r) => r.score));

let state = 'idle'; // idle | ready | play | over
let paused = false, roundName = '', score = 0, record = false;
let y = H / 2 - 20, vy = 0, pillars = [], groundX = 0;

const atlas = new Image();
atlas.src = new URL('./assets/flappy-atlas.png', import.meta.url).href;

const sprites = {
  background: [0, 0, 288, 512],
  land: [584, 0, 336, 112],
  pipeDown: [112, 646, 52, 320],
  pipeUp: [168, 646, 52, 320],
  bird0: [0, 969, 48, 48],
  bird1: [56, 969, 48, 48],
  bird2: [112, 969, 48, 48],
  title: [702, 182, 178, 48],
  ready: [584, 116, 196, 62],
  gameOver: [784, 116, 204, 54],
};

// ---------- Audio: sound effects + mic ----------
const ac = new AudioContext();
let analyser, buf, micStarting, sfxUntil = 0;
const trigger = createTrigger();

function tone(f1, f2, dur, type = 'square', vol = 0.12, delay = 0) {
  if (!settings.sound) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), a = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f1, t);
  o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  a.gain.setValueAtTime(vol, t);
  a.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(a).connect(ac.destination);
  o.start(t);
  o.stop(t + dur);
  sfxUntil = Math.max(sfxUntil, t + dur + 0.1); // speakers → mic must not count as a jump
}
const sfx = {
  flap: () => tone(260, 620, 0.08, 'triangle', 0.25),
  point: () => { tone(988, 988, 0.07); tone(1319, 1319, 0.14, 'square', 0.12, 0.07); },
  hit: () => { tone(200, 40, 0.3, 'sawtooth', 0.25); tone(700, 120, 0.6, 'sine', 0.15, 0.25); },
};

function startMic() {
  // noiseSuppression would filter out blowing, autoGainControl would shift the level under the threshold slider
  micStarting ??= Promise.resolve()
    .then(() => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } }))
    .then((stream) => {
      analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      buf = new Float32Array(analyser.fftSize);
      ac.createMediaStreamSource(stream).connect(analyser);
      $('micError').hidden = true;
    })
    .catch((e) => {
      micStarting = null; // retry on next "Neues Spiel"
      $('micError').textContent = `Mikrofon nicht verfügbar: ${e.message}`;
      $('micError').hidden = false;
    });
}
function micLevel() {
  if (!analyser) return 0;
  analyser.getFloatTimeDomainData(buf);
  return levelOf(buf);
}

// ---------- Game ----------
function newGame() {
  endRound();
  ac.resume();
  startMic();
  roundName = $('roundName').value.trim() || `Runde ${rounds.length + 1}`;
  $('roundName').value = '';
  y = H / 2 - 20; vy = 0; pillars = []; score = 0; record = false;
  state = 'ready';
  updateUi();
}

function endRound() {
  if (state === 'play') {
    record = score > 0 && score > best();
    rounds.push({ name: roundName, score });
    storeRounds();
    renderRounds();
    state = 'over';
  } else if (state === 'ready') state = 'idle';
  paused = false;
  updateUi();
}

function jump() {
  if (paused) return;
  if (state === 'ready') state = 'play';
  if (state !== 'play') return;
  vy = -FLAP;
  sfx.flap();
}

function togglePause() {
  if (state !== 'play' && state !== 'ready') return;
  paused = !paused;
  updateUi();
}

function die() {
  sfx.hit();
  endRound();
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function update(dt) {
  if (paused) return;
  if (state === 'over') { // let the bird drop to the ground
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

  const last = pillars[pillars.length - 1];
  if (!last || last.x < W - SPACING) {
    const lo = 60 + GAP / 2, hi = GROUND - 60 - GAP / 2;
    const prev = last ? last.gapY : H / 2;
    pillars.push({ x: W, gapY: clamp(prev + (Math.random() * 2 - 1) * 170, lo, hi), scored: false });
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
  for (let x = -groundX; x < W; x += sprites.land[2]) sprite('land', x, GROUND);
  // The last tile can leave a gap while the image is still loading.
  if (groundX > W) sprite('land', W - groundX, GROUND);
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
      g.drawImage(atlas, sx, sy, sw, sh, W / 2 - width / 2 + i * 16, 18, sw, sh);
    }
  });
}

function draw() {
  g.save();
  g.imageSmoothingEnabled = false;
  sprite('background', 0, 0);

  for (const p of pillars) drawPipePair(p);
  drawLand();

  if (state === 'idle') {
    sprite('title', (W - sprites.title[2]) / 2, 82);
    drawBird();
    text('NEUES SPIEL', W / 2, 330, 15);
    text('oder Leertaste', W / 2, 358, 11);
    g.restore();
    return;
  }

  drawBird();
  drawScore();

  if (state === 'ready' && !paused) {
    sprite('ready', (W - sprites.ready[2]) / 2, 76);
    text('Mach ein Geräusch!', W / 2, 168, 11);
  }

  if (paused || state === 'over') {
    g.fillStyle = 'rgba(52, 65, 55, 0.28)';
    g.fillRect(0, 0, W, H);
    if (paused) text('PAUSE', W / 2, 244, 24);
    else {
      sprite('gameOver', (W - sprites.gameOver[2]) / 2, 140);
      text(`${score} ${score === 1 ? 'PUNKT' : 'PUNKTE'}`, W / 2, 220, 14);
      if (record) text('NEUER REKORD!', W / 2, 252, 11);
    }
  }
  g.restore();
}

// ---------- UI ----------
function updateUi() {
  const active = state === 'ready' || state === 'play';
  $('pause').disabled = $('end').disabled = !active;
  $('pause').textContent = paused ? 'Weiter' : 'Pause';
  $('roundName').placeholder = `Runde ${rounds.length + 1}`;
}

function renderRounds() {
  const top = best();
  $('rounds').replaceChildren(...rounds.map((r, i) => {
    const li = document.createElement('li');
    li.className = top > 0 && r.score === top ? 'best' : '';
    li.innerHTML = '<input type="text" maxlength="40" aria-label="Rundenname"><b></b><button aria-label="Runde löschen" title="Runde löschen">✕</button>';
    const [name, pts, del] = li.children;
    name.value = r.name;
    pts.textContent = r.score;
    name.onchange = () => { r.name = name.value.trim() || r.name; name.value = r.name; storeRounds(); };
    del.onclick = () => { rounds.splice(i, 1); storeRounds(); renderRounds(); updateUi(); };
    return li;
  }).reverse());
}

for (const [id, unit] of [['threshold', ''], ['cooldown', ' ms']]) {
  const el = $(id);
  el.value = settings[id];
  const show = () => { settings[id] = +el.value; $(id + 'Val').textContent = el.value + unit; saveSettings(); };
  el.oninput = show;
  show();
}
$('sound').checked = settings.sound;
$('sound').onchange = () => { settings.sound = $('sound').checked; saveSettings(); };
$('newGame').onclick = newGame;
$('pause').onclick = togglePause;
$('end').onclick = endRound;

const typing = (e) => e.target.matches('input[type=text]');
addEventListener('keydown', (e) => {
  if (typing(e)) { if (e.key === 'Enter' && e.target.id === 'roundName') newGame(); return; }
  if (e.code === 'Space') { e.preventDefault(); jump(); } // keyboard fallback, preventDefault stops focused buttons from firing
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
});
addEventListener('keyup', (e) => { if (e.code === 'Space' && !typing(e)) e.preventDefault(); });
addEventListener('pointerdown', () => ac.resume());

let prev = performance.now();
function frame(t) {
  const dt = Math.min((t - prev) / 1000, 1 / 30); // clamp so a stalled frame can't tunnel through pillars
  prev = t;
  const level = micLevel();
  if (ac.currentTime >= sfxUntil && trigger(level, settings.threshold, settings.cooldown, t)) jump();
  $('level').style.width = level + '%';
  $('mark').style.left = settings.threshold + '%';
  $('meter').classList.toggle('hot', level >= settings.threshold);
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

startMic();
renderRounds();
updateUi();
requestAnimationFrame(frame);
