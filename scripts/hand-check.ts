// Headless hand check: plays every demo at 60fps through the choreography and rig, and reports
// fingertip accuracy, joint-limit use, neck collisions, speeds and solver time.
import * as THREE from 'three';
import { DEMOS } from '../src/demos';
import { prepareSong } from '../src/engine/prepare';
import { computePose } from '../src/scene/pose';
import { FINGERS, effectiveContact, newRig, stepRig } from '../src/scene/rig';
import { NECK_DEPTH, boardHalfWidth, pressX, stringY } from '../src/engine/guitar';

const D = 180 / Math.PI;
const bpmScale = Number(process.argv[2] ?? 1);
for (const raw of DEMOS) {
  const song = prepareSong(raw, 'x');
  const spb = 60 / (song.tempo * bpmScale);
  const end = song.events[song.events.length - 1].start + 4;
  const rig = newRig();
  const dt = 1 / 60;
  let frames = 0, ms = 0;
  let pressErr = 0, pressErrMax = 0, pressN = 0;
  let maxTipV = 0, maxPalmV = 0, maxTipAcc = 0;
  let limitHits = 0, neckHits = 0, offStringPress = 0;
  const worst: string[] = [];
  const prevT: THREE.Vector3[] = [], prevV: THREE.Vector3[] = [];
  let prevPalm: THREE.Vector3 | null = null;
  for (let t = 0; t * 1 / spb < end; t += dt) {
    const beat = t / spb;
    const pose = computePose(song, beat, spb, t);
    const t0 = performance.now();
    stepRig(rig, pose.fingers, (pressX(pose.handFret) + pressX(pose.handFret + 3)) / 2, dt, 0);
    ms += performance.now() - t0;
    frames++;
    for (let f = 1; f <= 4; f++) {
      const fp = rig.fingers[f];
      const st = pose.fingers[f];
      const r3 = FINGERS[f].R[2];
      const contactActual = fp.T.clone().addScaledVector(new THREE.Vector3(0, 1, 0), -r3 * 0.92);
      const want = effectiveContact(rig.frame, f, st);
      if (st.flat) want.z = contactActual.z = 0;
      const e = contactActual.distanceTo(want);
      if (st.pressing) {
        pressErr += e; pressN++;
        if (e > pressErrMax) pressErrMax = e;
        if (e > 0.3) { offStringPress++; if (worst.length < 6) worst.push(`b${beat.toFixed(2)} f${f} err ${e.toFixed(2)} fret ${st.placement?.fret} s${st.placement?.string}${st.flat ? ' barre' : ''} ang ${fp.angles.map((a) => (a * D).toFixed(0)).join('/')}`); }
      }
      const [ab, m, p, d] = fp.angles.map((a) => a * D);
      if (m < -21 || m > 93 || p < -1 || p > 113 || d < -9 || d > 87 || ab < FINGERS[f].abd[0] - 1 || ab > FINGERS[f].abd[1] + 1) { limitHits++; if (process.env.LIM && limitHits < 8) console.log('lim', beat.toFixed(2), f, st.phase, fp.angles.map((a) => (a * D).toFixed(0)).join('/')); }
      for (const q of [fp.P, fp.D]) {
        if (q.x > 0 && Math.abs(q.z) < boardHalfWidth(q.x) - 0.2 && q.y < stringY(q.x) - 0.1 && q.y > -NECK_DEPTH) neckHits++;
      }
      if (prevT[f]) {
        const vel = fp.T.clone().sub(prevT[f]).divideScalar(dt);
        maxTipV = Math.max(maxTipV, vel.length());
        if (prevV[f]) maxTipAcc = Math.max(maxTipAcc, vel.clone().sub(prevV[f]).length() / dt);
        prevV[f] = vel;
      }
      prevT[f] = fp.T.clone();
    }
    const pc = new THREE.Vector3(rig.palm.x, rig.palm.y, rig.palm.z);
    if (prevPalm) maxPalmV = Math.max(maxPalmV, pc.distanceTo(prevPalm) / dt);
    prevPalm = pc;
  }
  console.log(`\n${raw.title}  (${frames} frames, ${(ms / frames).toFixed(2)} ms/frame)`);
  console.log(`  press error mean ${(pressErr / Math.max(1, pressN)).toFixed(3)} cm, max ${pressErrMax.toFixed(2)} cm, frames >3mm: ${offStringPress}/${pressN}`);
  console.log(`  joint-limit frames ${limitHits}, joints inside neck ${neckHits}`);
  console.log(`  max tip speed ${maxTipV.toFixed(0)} cm/s, max tip accel ${(maxTipAcc / 100).toFixed(0)} m/s², max palm speed ${maxPalmV.toFixed(0)} cm/s`);
  worst.forEach((w) => console.log('   ', w));
}
