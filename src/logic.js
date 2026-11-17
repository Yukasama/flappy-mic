// Pure game/mic logic, kept separate so test/logic.test.js can run it in Node.

// Fires once per sound: needs the level to drop back below the threshold before it can fire again,
// and never faster than cooldownMs (a noisy blow wobbles around the threshold).
export function createTrigger() {
  let armed = true;
  let last = -Infinity;
  return (level, threshold, cooldownMs, now) => {
    if (level < threshold) armed = true;
    if (!armed || level < threshold || now - last < cooldownMs) return false;
    armed = false;
    last = now;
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
