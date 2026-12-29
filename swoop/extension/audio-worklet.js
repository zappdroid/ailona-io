// Turns the microphone into 16 kHz, 16-bit mono PCM chunks (~100 ms each) for Gemini Live.
class SwoopMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.buf = new Int16Array(1600);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // simple decimation with averaging over each output step
    while (this.pos < ch.length) {
      const i0 = Math.floor(this.pos), i1 = Math.min(ch.length, Math.floor(this.pos + this.ratio));
      let s = 0, c = 0;
      for (let i = i0; i < Math.max(i1, i0 + 1); i++) { s += ch[i]; c++; }
      const v = Math.max(-1, Math.min(1, s / c));
      this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.buf.length) {
        let peak = 0;
        for (let k = 0; k < this.n; k += 8) peak = Math.max(peak, Math.abs(this.buf[k]));
        this.port.postMessage({ pcm: this.buf.buffer, level: peak / 32768 }, [this.buf.buffer]);
        this.buf = new Int16Array(1600);
        this.n = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor('swoop-mic', SwoopMic);
