import { test } from 'node:test';
import assert from 'node:assert/strict';

test('worklet processes audio continuously and keeps microphone output silent', async (t) => {
  let Processor;
  const levels = [];
  const globals = {
    AudioWorkletProcessor: class {
      port = { postMessage: (level) => levels.push(level) };
    },
    sampleRate: 48000,
    registerProcessor: (name, registered) => {
      assert.equal(name, 'mic-level');
      Processor = registered;
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  await import('../src/mic-worklet.js');
  const processor = new Processor();
  const output = [[new Float32Array(128)]];
  assert.equal(processor.process([[]], output), true); // no input yet
  assert.equal(levels.length, 0);
  for (let i = 0; i < 8; i++) {
    assert.equal(processor.process([[new Float32Array(128).fill(0.0316)]], output), true);
  }
  assert.ok(levels.length >= 3);
  assert.ok(levels.every((level) => Math.abs(level - 50) < 0.02));
  assert.ok(output[0][0].every((sample) => sample === 0));
});
