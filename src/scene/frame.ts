// One shared, mutable per-frame snapshot (beat, pose, smoothed hand position) so every 3D component reads the
// same moment without React re-renders. Written by <FrameClock/>, read inside useFrame callbacks.
import { useFrame } from '@react-three/fiber';
import { transport } from '../audio/transport';
import { computePose, type Pose } from './pose';
import { pressX } from '../engine/guitar';

export const frame = {
  beat: 0,
  seconds: 0,
  secPerBeat: 0.5,
  pose: null as Pose | null,
  handX: pressX(5), // smoothed hand centre along the neck
  playing: false,
};

export function FrameClock() {
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05); // after a rest, carry on rather than jump
    const song = transport.song;
    frame.seconds = state.clock.elapsedTime;
    frame.playing = transport.state.playing;
    if (!song) {
      frame.pose = null;
      return;
    }
    frame.beat = transport.getVisualBeat();
    frame.secPerBeat = 1 / transport.bps;
    frame.pose = computePose(song, frame.beat, frame.secPerBeat, frame.seconds);
    const hf = frame.pose.handFret;
    const target = (pressX(hf) + pressX(hf + 3)) / 2;
    frame.handX += (target - frame.handX) * (1 - Math.exp(-dt * 6));
  }, -10);
  return null;
}
