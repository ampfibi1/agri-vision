class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.buffer = [];
    this.chunkSamples = 2048; // ~128ms at 16kHz
    this.readPos = 0; // where the next sample falls inside the coming block
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];
    const ratio = sampleRate / this.targetRate;

    // Carry the fractional position across blocks: restarting at 0 every 128
    // samples would add extra samples and make the voice slightly slow.
    let pos = this.readPos;
    for (; pos < channel.length; pos += ratio) {
      this.buffer.push(channel[Math.floor(pos)]);
    }
    this.readPos = pos - channel.length;

    while (this.buffer.length >= this.chunkSamples) {
      const slice = this.buffer.splice(0, this.chunkSamples);
      const pcm16 = new Int16Array(slice.length);
      let sumSq = 0;

      for (let i = 0; i < slice.length; i++) {
        const clamped = Math.max(-1, Math.min(1, slice[i]));
        sumSq += clamped * clamped;
        pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      }

      const rms = Math.sqrt(sumSq / slice.length);
      this.port.postMessage({ pcmBuffer: pcm16.buffer, rms }, [pcm16.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
