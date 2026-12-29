// Runs the string model on the audio thread.
import { StringSet, type StringEvent } from './strings';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

registerProcessor(
  'guitar-strings',
  class extends AudioWorkletProcessor {
    private set = new StringSet(sampleRate);
    constructor() {
      super();
      this.port.onmessage = (e: MessageEvent<StringEvent[] | 'flush'>) => (e.data === 'flush' ? this.set.flush() : this.set.push(e.data));
    }
    process(_: Float32Array[][], outputs: Float32Array[][]) {
      this.set.render(outputs[0][0], currentTime);
      return true;
    }
  },
);
