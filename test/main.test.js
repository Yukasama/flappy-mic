import { test } from 'node:test';
import assert from 'node:assert/strict';

// Run the real game module with controlled audio delivery and render timing.
async function game(t, { worklet = true, threshold = 50 } = {}) {
  let now = 0, nextFrame, birdY, node, amplitude = 0, flaps = 0;
  const handlers = {}, intervals = [], elements = new Map();
  const storage = new Map([['settings', JSON.stringify({ threshold, volume: 100 })]]);
  const noop = () => {};
  const context = Object.fromEntries([
    'save', 'restore', 'setTransform', 'fillRect', 'rotate', 'drawImage', 'strokeText', 'fillText',
  ].map((name) => [name, noop]));
  context.translate = (_x, y) => { birdY = y; };
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, style: {}, classList: { toggle: noop },
      getContext: () => context, addEventListener: noop,
    });
    return elements.get(id);
  }
  const parameter = { setValueAtTime: noop, exponentialRampToValueAtTime: noop };
  const source = { connect: noop, disconnect: noop };
  const globals = {
    window: { innerWidth: 960, innerHeight: 720, devicePixelRatio: 1 },
    document: { getElementById: element },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    performance: { now: () => now },
    navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
    Image: class {},
    AudioContext: class {
      currentTime = 0;
      destination = {};
      audioWorklet = worklet ? { addModule: async () => {} } : undefined;
      resume = async () => {};
      createMediaStreamSource = () => source;
      createAnalyser = () => ({ getFloatTimeDomainData: (samples) => samples.fill(amplitude) });
      createGain = () => ({ gain: parameter, connect: noop });
      createOscillator() {
        let frequency;
        return {
          frequency: { ...parameter, setValueAtTime: (value) => { frequency = value; } },
          connect: (target) => target,
          start: () => { if (frequency === 260) flaps++; }, stop: noop,
        };
      }
    },
    AudioWorkletNode: class {
      port = {};
      connect = noop;
      disconnect = noop;
      constructor() { node = this; }
    },
    addEventListener: (name, handler) => { handlers[name] = handler; },
    requestAnimationFrame: (callback) => { nextFrame = callback; },
    setInterval: (callback, delay) => { intervals.push({ callback, delay }); },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const url = new URL('../src/main.js', import.meta.url);
  url.searchParams.set('test', t.name);
  await import(url.href);
  const key = (code) => handlers.keydown({ code, preventDefault: noop });
  key('Space'); // startRound: wait for the microphone before the first jump
  await new Promise(setImmediate);
  return {
    key, storage, intervals, elements,
    get node() { return node; },
    get flaps() { return flaps; },
    get y() { return birdY; },
    send: (level) => node.port.onmessage({ data: level }),
    poll(value) {
      amplitude = value;
      intervals[0].callback();
    },
    frame() {
      now += 1000 / 60;
      nextFrame(now);
      return birdY;
    },
  };
}

function fallToLastSafeFrame(app) {
  for (let i = 0; i < 120; i++) {
    app.frame();
    if (app.y > 380) break;
  }
  assert.ok(app.y > 380 && app.y < 388, `expected bird just above ground, got ${app.y}`);
  assert.equal(app.storage.has('lastScore'), false);
}

test('voice can jump between renders and rescue the last frame before ground impact', async (t) => {
  const app = await game(t);
  app.send(60);
  assert.equal(app.flaps, 1); // input takes effect before any render
  app.send(60);
  assert.equal(app.flaps, 1); // held voice does not repeat
  fallToLastSafeFrame(app);
  const fallingY = app.y;
  app.send(0);
  app.send(60); // both the pause and next sound arrive between two frames
  assert.equal(app.flaps, 2);
  assert.ok(app.frame() < fallingY);
  assert.equal(app.storage.has('lastScore'), false);

  app.key('Escape');
  app.send(0);
  app.send(60);
  assert.equal(app.flaps, 2); // paused audio cannot move the bird
  app.key('Escape');
  for (let i = 0; i < 120 && !app.storage.has('lastScore'); i++) app.frame();
  assert.equal(app.storage.has('lastScore'), true);
  app.send(0);
  app.send(60);
  assert.equal(app.flaps, 2); // game-over audio cannot revive the bird
});

test('webviews without worklets poll fresh audio between renders', async (t) => {
  const app = await game(t, { worklet: false });
  assert.equal(app.node, undefined);
  assert.equal(app.intervals.length, 1);
  assert.equal(app.intervals[0].delay, 4);
  assert.equal(app.elements.get('micError').hidden, true);
  app.poll(0.05);
  assert.equal(app.flaps, 1);
  fallToLastSafeFrame(app);
  const fallingY = app.y;
  app.poll(0);
  app.poll(0.05);
  assert.equal(app.flaps, 2);
  assert.ok(app.frame() < fallingY);
  assert.equal(app.storage.has('lastScore'), false);
});

test('a failed audio processor switches to polling without a second microphone request', async (t) => {
  const app = await game(t);
  app.node.onprocessorerror();
  assert.equal(app.node.port.onmessage, null);
  assert.equal(app.node.onprocessorerror, null);
  assert.equal(app.intervals.length, 1);
  app.poll(0.05);
  assert.equal(app.flaps, 1);
});

test('microphone messages leave the existing automatic flight mode in control', async (t) => {
  const app = await game(t, { threshold: 7 });
  app.send(60);
  assert.equal(app.flaps, 0);
  app.frame();
  assert.equal(app.flaps, 1);
  app.send(0);
  app.send(60);
  assert.equal(app.flaps, 1);
});
