// One continuous skinned hand, driven by the anatomical rig (rig.ts).
//
// The skin is built procedurally in a "bind pose": palm frame at the origin (a = +x across the knuckles,
// f = +y towards the fingers, n = +z the side the fingers curl to), every finger straight along +y from its knuckle.
// Each finger is a lofted tube with a real radius profile (knuckle bulges, slimmer shafts, a fleshy pad and a
// rounded tip, slightly flattened on the nail side). Vertices near a joint are shared between the two bones, so the
// skin bends smoothly instead of showing separate capsules. The top of the palm is shared with the nearest finger's
// first bone, which gives the webbing between fingers. Bone lengths and radii are exactly the rig's, so a fingertip
// lands where the rig says it does.
import * as THREE from 'three';
import { FINGERS, THUMB, type FingerPose, type PalmFrame } from './rig';

export const PALM_BONE = 0;
export const fingerBone = (f: number, j: number) => 1 + (f - 1) * 3 + j; // f 1..4, j 0..2
export const thumbBone = (j: number) => 13 + j;
const FOREARM_BONE = 16;
const NUM_BONES = 17;

// Where the thumb's first bone starts in the palm frame (matches rig.ts stepRig's cmc).
const THUMB_CMC = new THREE.Vector3(-3.3, -5.4, 1.1);

const WRIST_Y = -10.6;

const RING = 40; // vertices around a cross-section

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Piecewise-smooth interpolation through (s, value) control points. */
function profile(points: [number, number][], s: number) {
  if (s <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [s1, v1] = points[i];
    if (s <= s1) {
      const [s0, v0] = points[i - 1];
      const t = (s - s0) / (s1 - s0);
      return v0 + (v1 - v0) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    }
  }
  return points[points.length - 1][1];
}

interface Builder {
  pos: number[];
  skinIndex: number[];
  skinWeight: number[];
  tip: number[]; // finger number + how close to the fingertip (0..1), 0 elsewhere
  index: number[];
}

/** Superellipse cross-section point: c = cos, s = sin of the angle; slightly squarer than a circle. */
function se(c: number, s: number, p = 2.5) {
  return [Math.sign(c) * Math.abs(c) ** (2 / p), Math.sign(s) * Math.abs(s) ** (2 / p)];
}

function pushWeights(b: Builder, w: [number, number][]) {
  w.sort((x, y) => y[1] - x[1]);
  const top = w.slice(0, 4);
  while (top.length < 4) top.push([0, 0]);
  const sum = top.reduce((a, [, x]) => a + x, 0) || 1;
  for (const [i, x] of top) {
    b.skinIndex.push(i);
    b.skinWeight.push(x / sum);
  }
}

/** Loft rings along +y. `ring(i)` returns the ring's vertices and weights; consecutive rings are stitched. */
function loft(b: Builder, rings: { p: THREE.Vector3; w: [number, number][] }[][], capStart: boolean, capEnd: boolean, tipOf: (ring: number) => number = () => 0) {
  const base = b.pos.length / 3;
  for (const [i, r] of rings.entries())
    for (const v of r) {
      b.tip.push(tipOf(i));
      b.pos.push(v.p.x, v.p.y, v.p.z);
      pushWeights(b, v.w);
    }
  const n = rings[0].length;
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < n; k++) {
      const a = base + i * n + k;
      const c = base + i * n + ((k + 1) % n);
      const d = a + n;
      const e = c + n;
      b.index.push(a, d, c, c, d, e);
    }
  const cap = (ri: number, flip: boolean) => {
    const r = rings[ri];
    const centre = r.reduce((acc, v) => acc.add(v.p), new THREE.Vector3()).divideScalar(n);
    const ci = b.pos.length / 3;
    b.tip.push(tipOf(ri));
    b.pos.push(centre.x, centre.y, centre.z);
    pushWeights(b, r[0].w.map(([i, x]) => [i, x]));
    for (let k = 0; k < n; k++) {
      const a = base + ri * n + k;
      const c = base + ri * n + ((k + 1) % n);
      if (flip) b.index.push(ci, a, c);
      else b.index.push(ci, c, a);
    }
  };
  if (capStart) cap(0, false);
  if (capEnd) cap(rings.length - 1, true);
}

function buildFinger(b: Builder, f: number) {
  const spec = FINGERS[f];
  const [L1, L2, L3] = spec.L;
  const [R0, R1, R2] = spec.R;
  const K = new THREE.Vector3(...spec.off);
  const j1 = L1;
  const j2 = L1 + L2;
  const end = L1 + L2 + L3;
  const tipR = R2 * 0.95;
  const rad: [number, number][] = [
    [-1.6, R0 * 0.95],
    [-0.3, R0 * 1.06],
    [0.15, R0 * 1.04],
    [L1 * 0.5, R0 * 0.82],
    [j1, R1 * 1.03],
    [j1 + L2 * 0.5, R1 * 0.83],
    [j2, R2 * 0.99],
    [j2 + L3 * 0.35, R2 * 0.95],
    [j2 + L3 * 0.7, R2 * 0.99],
    [end, tipR],
  ];
  const rings: { p: THREE.Vector3; w: [number, number][] }[][] = [];
  const samples: number[] = [];
  for (let s = -1.6; s < end; s += s > j2 ? 0.06 : 0.1) samples.push(s);
  // Rounded tip: rings converge on a hemisphere past the pad centre.
  for (let k = 0; k <= 8; k++) samples.push(end + tipR * Math.sin((k / 8) * (Math.PI / 2)) * 0.999);
  for (const s of samples) {
    let r = profile(rad, Math.min(s, end));
    let tipK = 0;
    if (s > end) {
      tipK = (s - end) / tipR;
      r = tipR * Math.sqrt(Math.max(0.0004, 1 - tipK * tipK));
    }
    // Bone weights: palm → proximal around the knuckle, then each joint shared over about a radius.
    const wPalm = 1 - smooth(-0.9, 0.5, s);
    const w1 = smooth(j1 - R1 * 0.55, j1 + R1 * 0.55, s);
    const w2 = smooth(j2 - R2 * 0.5, j2 + R2 * 0.5, s);
    const weights: [number, number][] = [
      [PALM_BONE, wPalm],
      [fingerBone(f, 0), (1 - wPalm) * (1 - w1)],
      [fingerBone(f, 1), (1 - wPalm) * w1 * (1 - w2)],
      [fingerBone(f, 2), (1 - wPalm) * w1 * w2],
    ];
    // Distal part: fleshy pad on the palm side (+z), flatter nail side.
    const distalK = smooth(j2, j2 + L3 * 0.5, s);
    const ring: { p: THREE.Vector3; w: [number, number][] }[] = [];
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2;
      const [cx, cz] = se(Math.cos(a), Math.sin(a));
      // Knuckles are ~1.8 cm apart: neighbours touch, never merge. The fingertip narrows towards its end.
      const wide = 0.96 - 0.03 * distalK - 0.1 * smooth(j2 + L3 * 0.5, end + tipR * 0.6, s);
      const depth = cz > 0 ? 0.96 + 0.1 * distalK : 0.94 - 0.14 * distalK;
      // The back of the finger: a nail set into the tip, and the folds of skin over the two joints.
      let relief = 0;
      if (cz < 0) {
        const nail = ((s - (end - 0.32)) / 0.62) ** 4 + (cx / 0.74) ** 4;
        relief = 0.045 * (1 - smooth(0.82, 1, nail)) - 0.05 * Math.exp(-(((nail - 1.12) / 0.16) ** 2));
        const fold = (at: number, size: number) => size * Math.cos((s - at) * 15) * Math.exp(-(((s - at) / 0.42) ** 2)) * smooth(0.95, 0.5, Math.abs(cx));
        relief -= fold(j1, 0.03) + fold(j2, 0.018);
      }
      ring.push({
        p: new THREE.Vector3(K.x + cx * r * wide, K.y + s, K.z + cz * r * depth - relief - (tipK > 0 ? 0 : 0.04 * distalK * r)),
        w: weights,
      });
    }
    rings.push(ring);
  }
  loft(b, rings, true, true, (i) => f + 0.999 * smooth(end - 1.5, end - 0.1, samples[i]));
}

function buildThumb(b: Builder) {
  const [L1, L2, L3] = THUMB.L;
  const [R0, R1, R2] = THUMB.R;
  const end = L1 + L2 + L3;
  const tipR = R2 * 0.95;
  const rad: [number, number][] = [
    [-0.6, R0 * 1.25],
    [L1 * 0.35, R0 * 1.3], // thenar mass around the first bone
    [L1, R1 * 1.08],
    [L1 + L2 * 0.5, R1 * 0.86],
    [L1 + L2, R2 * 1.02],
    [L1 + L2 + L3 * 0.5, R2 * 1.02],
    [end, tipR],
  ];
  const samples: number[] = [];
  for (let s = -0.6; s < end; s += 0.16) samples.push(s);
  for (let k = 0; k <= 8; k++) samples.push(end + tipR * Math.sin((k / 8) * (Math.PI / 2)) * 0.999);
  const rings = samples.map((s) => {
    let r = profile(rad, Math.min(s, end));
    if (s > end) {
      const t = (s - end) / tipR;
      r = tipR * Math.sqrt(Math.max(0.0004, 1 - t * t));
    }
    const w1 = smooth(L1 - R1 * 0.6, L1 + R1 * 0.6, s);
    const w2 = smooth(L1 + L2 - R2 * 0.5, L1 + L2 + R2 * 0.5, s);
    const weights: [number, number][] = [
      [thumbBone(0), 1 - w1],
      [thumbBone(1), w1 * (1 - w2)],
      [thumbBone(2), w1 * w2],
    ];
    const ring: { p: THREE.Vector3; w: [number, number][] }[] = [];
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2;
      const [cx, cz] = se(Math.cos(a), Math.sin(a), 2.2);
      ring.push({ p: new THREE.Vector3(THUMB_CMC.x + cx * r * 1.05, THUMB_CMC.y + s, THUMB_CMC.z + cz * r * 0.95), w: weights });
    }
    return ring;
  });
  loft(b, rings, true, true);
}

function buildPalm(b: Builder) {
  // Knuckle positions along x, for sharing the top of the palm with each finger (webbing).
  const kx = [1, 2, 3, 4].map((f) => FINGERS[f].off[0]);
  const rings: { p: THREE.Vector3; w: [number, number][] }[][] = [];
  for (let y = -30; y <= 0.45; y += y < -13 ? 0.8 : 0.3) {
    // Width across the knuckles narrows towards the wrist; thickest through the heel of the hand.
    const halfW = profile([[-30, 4.1], [-20, 3.5], [-14, 2.7], [-11.5, 2.55], [-9.5, 2.8], [-6, 3.7], [-2, 3.7], [0, 3.2], [0.45, 2.7]], y);
    const halfD = profile([[-30, 3.6], [-20, 2.8], [-14, 1.95], [-11.5, 1.75], [-8.8, 1.7], [-6.5, 1.55], [-3, 1.25], [-0.6, 0.95], [0.45, 0.7]], y);
    const cz = profile([[-10.4, -0.1], [-6, -0.25], [0, -0.15], [0.45, -0.05]], y);
    const cx = profile([[-10.4, 0.3], [-6, 0.1], [0, -0.05]], y);
    // The pinky side of the knuckle line sits lower: let the top edge follow it.
    const ring: { p: THREE.Vector3; w: [number, number][] }[] = [];
    for (let k = 0; k < RING * 2; k++) {
      const a = (k / (RING * 2)) * Math.PI * 2;
      const [ex, ez] = se(Math.cos(a), Math.sin(a), 3.2);
      const x = cx + ex * halfW;
      const yy = y + (y > -1.5 ? Math.min(0, -0.32 * Math.max(0, x - 0.8)) * smooth(-1.5, 0.45, y) : 0);
      const z = cz + ez * halfD * (ez > 0 ? 1.05 : 0.95);
      // Webbing: the top of the palm moves with the nearest fingers' first bones.
      const share = smooth(-2.2, 0.45, y) * 0.3;
      const arm = 1 - smooth(-12.8, -9, y);
      const weights: [number, number][] = [[PALM_BONE, (1 - share) * (1 - arm)], [FOREARM_BONE, arm]];
      if (share > 0) {
        const g = kx.map((k2) => Math.exp(-(((x - k2) / 0.95) ** 2)));
        const sum = g.reduce((s, v) => s + v, 0) || 1;
        g.forEach((v, i) => weights.push([fingerBone(i + 1, 0), (share * v) / sum]));
      }
      ring.push({ p: new THREE.Vector3(x, yy, z), w: weights });
    }
    rings.push(ring);
  }
  loft(b, rings, true, true);
}

/** Bind positions of every bone, in the bind (palm-frame) space. */
function bindPositions(): THREE.Vector3[] {
  const out: THREE.Vector3[] = [new THREE.Vector3()];
  for (let f = 1; f <= 4; f++) {
    const K = new THREE.Vector3(...FINGERS[f].off);
    const [L1, L2] = FINGERS[f].L;
    out.push(K.clone(), K.clone().add(new THREE.Vector3(0, L1, 0)), K.clone().add(new THREE.Vector3(0, L1 + L2, 0)));
  }
  const thumb = [THUMB_CMC.clone(), THUMB_CMC.clone().add(new THREE.Vector3(0, THUMB.L[0], 0)), THUMB_CMC.clone().add(new THREE.Vector3(0, THUMB.L[0] + THUMB.L[1], 0))];
  out.push(...thumb, new THREE.Vector3(0, WRIST_Y, 0));
  return out;
}

export function createHandMesh(material: THREE.Material) {
  const b: Builder = { pos: [], skinIndex: [], skinWeight: [], tip: [], index: [] };
  buildPalm(b);
  for (let f = 1; f <= 4; f++) buildFinger(b, f);
  buildThumb(b);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(b.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(b.skinWeight, 4));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(b.tip, 1));
  geo.setIndex(b.index);
  geo.computeVertexNormals();

  const bones: THREE.Bone[] = [];
  const bind = bindPositions();
  for (let i = 0; i < NUM_BONES; i++) {
    const bone = new THREE.Bone();
    bone.position.copy(bind[i]);
    bone.updateMatrixWorld(true);
    bones.push(bone);
  }
  const skeleton = new THREE.Skeleton(bones);
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.bind(skeleton, new THREE.Matrix4());
  return { mesh, bones };
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();

function setBone(bone: THREE.Bone, at: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3) {
  bone.position.copy(at);
  bone.quaternion.setFromRotationMatrix(_m.makeBasis(x, y, z));
}

/** Pose the skeleton from the rig. */
export function poseHand(
  bones: THREE.Bone[],
  fr: PalmFrame,
  fingers: FingerPose[],
  thumb: { cmc: THREE.Vector3; mcp: THREE.Vector3; ip: THREE.Vector3; tip: THREE.Vector3 },
) {
  setBone(bones[PALM_BONE], fr.c, fr.a, fr.f, fr.n);
  // The forearm leaves the wrist bent towards the player, so it comes in from the bottom of the picture.
  _w.copy(fr.c).addScaledVector(fr.f, WRIST_Y);
  _y.copy(fr.f).multiplyScalar(15).addScaledVector(fr.n, 3).add(_z.set(-3, 1, -11)).normalize();
  _z.copy(fr.n).addScaledVector(_y, -fr.n.dot(_y)).normalize();
  _x.crossVectors(_y, _z);
  setBone(bones[FOREARM_BONE], _w, _x, _y, _z);
  for (let f = 1; f <= 4; f++) {
    const fp = fingers[f];
    if (!fp) continue;
    // Flexion axis of this finger: perpendicular to its plane (u = straight, n = curl direction).
    const axis = _x.crossVectors(fp.u, fp.n).normalize();
    const joints = [fp.K, fp.P, fp.D, fp.T];
    for (let j = 0; j < 3; j++) {
      _y.subVectors(joints[j + 1], joints[j]).normalize();
      _z.crossVectors(axis, _y).normalize();
      setBone(bones[fingerBone(f, j)], joints[j], axis, _y, _z);
    }
  }
  const tj = [thumb.cmc, thumb.mcp, thumb.ip, thumb.tip];
  for (let j = 0; j < 3; j++) {
    _y.subVectors(tj[j + 1], tj[j]).normalize();
    _x.crossVectors(_y, fr.n);
    if (_x.lengthSq() < 1e-4) _x.copy(fr.a);
    _x.normalize();
    _z.crossVectors(_x, _y).normalize();
    setBone(bones[thumbBone(j)], tj[j], _x, _y, _z);
  }
}
