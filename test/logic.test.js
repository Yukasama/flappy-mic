import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrigger, levelOf, hitsPillar } from '../src/logic.js';

test('trigger: one jump per sound, silence re-arms it', () => {
  const t = createTrigger();
  assert.equal(t(80, 50), true);   // sound starts
  assert.equal(t(90, 50), false); // same sound continues
  assert.equal(t(30, 50), false); // silence re-arms, but does not jump
  assert.equal(t(80, 50), true);  // next sound starts immediately
  assert.equal(t(90, 50), false); // held sound never re-fires
  assert.equal(t(10, 50), false); // silence re-arms
  assert.equal(t(60, 50), true);  // next sound
});

test('level: silence 0, full scale 100', () => {
  assert.equal(levelOf(new Float32Array(512)), 0);
  assert.equal(levelOf(new Float32Array(512).fill(1)), 100);
  assert.ok(Math.abs(levelOf(new Float32Array(512).fill(0.0316)) - 50) < 1); // ~-30 dB
});

test('pillar collision', () => {
  assert.equal(hitsPillar(100, 300, 15, 90, 70, 300, 170), false); // centred in gap
  assert.equal(hitsPillar(100, 220, 15, 90, 70, 300, 170), true);  // clips top pillar
  assert.equal(hitsPillar(100, 380, 15, 90, 70, 300, 170), true);  // clips bottom pillar
  assert.equal(hitsPillar(60, 100, 15, 90, 70, 300, 170), false);  // before the pillar
  assert.equal(hitsPillar(80, 100, 15, 90, 70, 300, 170), true);   // touching its edge
});
