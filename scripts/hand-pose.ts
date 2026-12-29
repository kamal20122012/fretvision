// Print the rig pose at a beat: palm, knuckles, joints. Usage: tsx scripts/hand-pose.ts <demo> <beat>
import { DEMOS } from '../src/demos';
import { prepareSong } from '../src/engine/prepare';
import { computePose } from '../src/scene/pose';
import { newRig, stepRig } from '../src/scene/rig';
import { pressX } from '../src/engine/guitar';
const song = prepareSong(DEMOS[Number(process.argv[2])], 'x');
const target = Number(process.argv[3]);
const spb = 60 / song.tempo;
const rig = newRig();
const f3 = (v: { x: number; y: number; z: number }) => `(${v.x.toFixed(1)}, ${v.y.toFixed(1)}, ${v.z.toFixed(1)})`;
for (let t = Math.max(0, target * spb - 3); t <= target * spb; t += 1 / 60) {
  const pose = computePose(song, t / spb, spb, t);
  stepRig(rig, pose.fingers, (pressX(pose.handFret) + pressX(pose.handFret + 3)) / 2, 1 / 60, 0);
  if (t + 1 / 60 > target * spb) {
    const p = rig.palm;
    console.log('palm', p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1), 'roll', (p.roll * 57.3).toFixed(0));
    for (let f = 1; f <= 4; f++) {
      const fp = rig.fingers[f];
      console.log(f, pose.fingers[f].phase, 'K', f3(fp.K), 'P', f3(fp.P), 'D', f3(fp.D), 'T', f3(fp.T), fp.angles.map((a) => (a * 57.3).toFixed(0)).join('/'));
    }
  }
}
