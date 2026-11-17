// Pure game/mic logic, kept separate so test/logic.test.js can run it in Node.

// Fires once per sound: the level needs to drop back below the threshold before
// the next sound can trigger another jump.
export function createTrigger() {
  let armed = true;
  return (level, threshold) => {
    // A little hysteresis prevents a noisy microphone from getting stuck
    // above the trigger value after a jump, without adding a time lockout.
    if (level < Math.max(1, threshold * 0.65)) armed = true;
    if (!armed || level < threshold) return false;
    armed = false;
    return true;
  };
}

// RMS of a sample buffer as 0..100 (-60 dBFS..0 dBFS).
export function levelOf(samples) {
  let sum = 0;
  for (const v of samples) sum += v * v;
  const db = 10 * Math.log10(sum / samples.length + 1e-10);
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

// Circle (bird) against a pillar pair at px..px+pw with a gap of `gap` centred on gapY.
export function hitsPillar(bx, by, r, px, pw, gapY, gap) {
  const cx = Math.max(px, Math.min(bx, px + pw));
  for (const [top, bottom] of [[-Infinity, gapY - gap / 2], [gapY + gap / 2, Infinity]]) {
    const cy = Math.max(top, Math.min(by, bottom));
    if ((bx - cx) ** 2 + (by - cy) ** 2 < r * r) return true;
  }
  return false;
}
