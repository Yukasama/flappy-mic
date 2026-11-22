// Pure game/mic logic, kept separate so test/logic.test.js can run it in Node.

// Fires once per sound: the level needs to drop back below the threshold before
// the next sound can trigger another jump.
export function createTrigger() {
  let armed = true;
  return (level, threshold) => {
    // Re-arm a fixed ~5 dB under the threshold. A percentage (was 65 %) demanded up to
    // 17 dB of silence, so a noise floor just under the mark blocked every further jump.
    if (level < Math.max(1, threshold - 8)) armed = true;
    if (!armed || level < threshold) return false;
    armed = false;
    return true;
  };
}

// RMS of the loudest 512-sample stretch (hop 256) in the buffer as 0..100 (-60 dBFS..0 dBFS).
// A short clap keeps its full level instead of being averaged away by the rest of the buffer.
// Expects at least 512 samples.
export function levelOf(samples) {
  let max = 0;
  for (let start = 0; start + 512 <= samples.length; start += 256) {
    let sum = 0;
    for (let i = start; i < start + 512; i++) sum += samples[i] * samples[i];
    max = Math.max(max, sum / 512);
  }
  return levelFromPower(max);
}

function levelFromPower(power) {
  const db = 10 * Math.log10(Math.max(0, power) + 1e-10);
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

// Read every sample in order, with a fresh 10 ms RMS window every 5 ms.
// Keeping only a recent window preserves the quiet gaps between voice inputs;
// a maximum over a longer buffer hides those gaps and leaves the trigger disarmed.
export function createLevelSampler(onLevel, sampleRate) {
  const windowSize = Math.round(sampleRate * 0.01);
  const hop = Math.round(sampleRate * 0.005);
  const powers = new Float64Array(windowSize);
  let position = 0, count = 0, sinceRead = 0, sum = 0;
  return (samples) => {
    for (const sample of samples) {
      sum -= powers[position];
      powers[position] = sample * sample;
      sum += powers[position];
      position = (position + 1) % windowSize;
      count = Math.min(count + 1, windowSize);
      if (++sinceRead >= hop) {
        sinceRead = 0;
        if (count === windowSize) onLevel(levelFromPower(sum / windowSize));
      }
    }
  };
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
