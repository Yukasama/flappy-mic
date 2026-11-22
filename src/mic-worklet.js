import { createLevelSampler } from './logic.js';

class MicLevelProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sample = createLevelSampler((level) => this.port.postMessage(level), sampleRate);
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples) this.sample(samples);
    // Leave the output silent: connecting to the destination keeps processing
    // active without playing the microphone through the speakers.
    return true;
  }
}

registerProcessor('mic-level', MicLevelProcessor);
