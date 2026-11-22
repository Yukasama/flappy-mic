import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrigger, levelOf, createLevelSampler, hitsPillar } from '../src/logic.js';

test('trigger: one jump per sound, silence re-arms it', () => {
  const t = createTrigger();
  assert.equal(t(80, 50), true);   // sound starts
  assert.equal(t(90, 50), false); // same sound continues
  assert.equal(t(30, 50), false); // silence re-arms, but does not jump
  assert.equal(t(80, 50), true);  // next sound starts immediately
  assert.equal(t(90, 50), false); // held sound never re-fires
  assert.equal(t(10, 50), false); // silence re-arms
  assert.equal(t(60, 50), true);  // next sound
  assert.equal(t(41, 50), false); // noise floor close to the mark still re-arms
  assert.equal(t(55, 50), true);
});

test('level: silence 0, full scale 100', () => {
  assert.equal(levelOf(new Float32Array(512)), 0);
  assert.equal(levelOf(new Float32Array(512).fill(1)), 100);
  assert.ok(Math.abs(levelOf(new Float32Array(512).fill(0.0316)) - 50) < 1); // ~-30 dB
  const clap = new Float32Array(2048);
  clap.fill(0.0316, 1000, 1200); // 4 ms burst in a 43 ms buffer
  assert.ok(levelOf(clap) > 43); // whole-buffer RMS would read ~33
});

test('streaming levels preserve short voice pauses that the old peak buffer hides', () => {
  const sampleRate = 48000;
  const voice = new Float32Array(sampleRate * 0.2);
  for (let i = 0; i < voice.length; i++) {
    const ms = i / sampleRate * 1000;
    if (ms < 80 || (ms >= 100 && ms < 180)) {
      voice[i] = 0.05 * Math.sin(2 * Math.PI * 120 * i / sampleRate);
    }
  }

  const trigger = createTrigger();
  const jumps = [];
  let processed = 0;
  const sample = createLevelSampler((level) => {
    if (trigger(level, 50)) jumps.push((processed + 128) / sampleRate * 1000);
  }, sampleRate);
  for (; processed < voice.length; processed += 128) {
    sample(voice.subarray(processed, processed + 128));
  }
  assert.equal(jumps.length, 2);
  assert.ok(jumps[0] < 13, `first input took ${jumps[0]} ms`);
  assert.ok(jumps[1] >= 100 && jumps[1] < 113, `second input took ${jumps[1] - 100} ms`);

  // Regression: at 30 fps the old 2048-sample peak never sees the 20 ms pause.
  const oldTrigger = createTrigger();
  let oldJumps = 0;
  for (let end = 1600; end <= voice.length; end += 1600) {
    const buffer = new Float32Array(2048);
    const recent = voice.subarray(Math.max(0, end - buffer.length), end);
    buffer.set(recent, buffer.length - recent.length);
    if (oldTrigger(levelOf(buffer), 50)) oldJumps++;
  }
  assert.equal(oldJumps, 1);
});

test('streaming levels keep calibration and handle varying audio blocks and sample rates', () => {
  const expected = levelOf(new Float32Array(512).fill(0.0316));
  for (const sampleRate of [16000, 44100, 48000, 96000]) {
    const levels = [];
    const sample = createLevelSampler((level) => levels.push(level), sampleRate);
    // Include blocks smaller and larger than the analysis window.
    for (const length of [73, 128, 1024, 17, 256, 2048]) {
      sample(new Float32Array(length).fill(0.0316));
    }
    assert.ok(levels.length > 0);
    assert.ok(levels.every((level) => Math.abs(level - expected) < 1e-8));
    sample(new Float32Array(sampleRate / 20));
    assert.equal(levels.at(-1), 0);
  }
});

test('streaming levels catch a short clap between renders without repeating held voice', () => {
  for (const sampleRate of [44100, 48000]) {
    const trigger = createTrigger();
    let jumps = 0;
    const sample = createLevelSampler((level) => {
      if (trigger(level, 50)) jumps++;
    }, sampleRate);
    sample(new Float32Array(sampleRate * 0.02));
    sample(new Float32Array(Math.round(sampleRate * 0.004)).fill(0.1));
    sample(new Float32Array(sampleRate * 0.02));
    assert.equal(jumps, 1);
    const voice = Float32Array.from({ length: sampleRate }, (_, i) =>
      0.05 * Math.sin(2 * Math.PI * 120 * i / sampleRate));
    sample(voice);
    assert.equal(jumps, 2); // one additional jump for a full second of held voice
  }
});

test('pillar collision', () => {
  assert.equal(hitsPillar(100, 300, 15, 90, 70, 300, 170), false); // centred in gap
  assert.equal(hitsPillar(100, 220, 15, 90, 70, 300, 170), true);  // clips top pillar
  assert.equal(hitsPillar(100, 380, 15, 90, 70, 300, 170), true);  // clips bottom pillar
  assert.equal(hitsPillar(60, 100, 15, 90, 70, 300, 170), false);  // before the pillar
  assert.equal(hitsPillar(80, 100, 15, 90, 70, 300, 170), true);   // touching its edge
});
