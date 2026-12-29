// Anatomical fretting-hand rig.
//
// The palm is rigid: the four knuckles (MCP joints) are fixed in it, so nothing ever stretches. Its pose is
// position + roll about the neck axis. Each finger has fixed bone lengths and real joint ranges:
//   MCP  flexion −20°…92°, spread (abduction) per finger
//   PIP  flexion   0°…112°
//   DIP  flexion  −8°…86°, and follows the PIP (θDIP ≈ 0.72·θPIP) like a real finger
// A finger reaches its target by choosing a spread angle, then solving the flexion chain in its own plane
// for the most natural fingertip angle. The palm pose is searched each frame so that every finger that
// is pressing (or about to) can reach comfortably, without any bone passing through the neck.
import * as THREE from 'three';
import { NECK_DEPTH, boardHalfWidth, stringY } from '../engine/guitar';
import type { FingerState } from './choreo';

export interface FingerSpec {
  idx: number;
  L: [number, number, number];
  R: [number, number, number];
  off: [number, number, number]; // knuckle offset from the palm centre along (a, f, n)
  abd: [number, number]; // spread limits, degrees (− towards the nut, + towards the body)
}

const D = Math.PI / 180;

// Bone lengths: adult averages (knuckle to fingertip ≈ 9.5 / 10.3 / 9.8 / 8.0 cm).
export const FINGERS: FingerSpec[] = [
  { idx: 0, L: [0, 0, 0], R: [0, 0, 0], off: [0, 0, 0], abd: [0, 0] },
  { idx: 1, L: [4.35, 2.53, 1.93], R: [0.85, 0.77, 0.69], off: [-2.65, 0.2, 0.05], abd: [-34, 12] },
  { idx: 2, L: [5.0, 3.14, 2.15], R: [0.9, 0.81, 0.72], off: [-0.85, 0.42, 0], abd: [-16, 16] },
  { idx: 3, L: [4.73, 2.97, 2.09], R: [0.85, 0.77, 0.69], off: [0.9, 0.18, 0.0], abd: [-14, 22] },
  { idx: 4, L: [3.85, 2.25, 1.93], R: [0.76, 0.68, 0.61], off: [2.55, -0.5, 0.1], abd: [-10, 34] },
];

export const THUMB = { L: [4.3, 3.0, 2.45] as const, R: [1.2, 1.0, 0.88] as const };

const LIM = {
  mcp: [-20 * D, 92 * D],
  pip: [0, 112 * D],
  dip: [-8 * D, 86 * D],
};

export interface PalmPose {
  x: number;
  y: number;
  z: number;
  roll: number; // radians
  yaw?: number; // radians: turn of the knuckle line about the palm normal (wrist turn), 0 = parallel to the neck
}

export interface PalmFrame {
  c: THREE.Vector3; // knuckle-line centre
  a: THREE.Vector3; // across the knuckles (index → pinky), along the neck
  f: THREE.Vector3; // from wrist towards the knuckles
  n: THREE.Vector3; // palm normal: the side fingers curl towards
}

export function palmFrame(p: PalmPose, out?: PalmFrame): PalmFrame {
  const o = out ?? { c: new THREE.Vector3(), a: new THREE.Vector3(), f: new THREE.Vector3(), n: new THREE.Vector3() };
  o.c.set(p.x, p.y, p.z);
  o.a.set(1, 0, 0);
  o.f.set(0, Math.cos(p.roll), Math.sin(p.roll));
  o.n.set(0, -Math.sin(p.roll), Math.cos(p.roll));
  const yw = p.yaw ?? 0;
  if (yw) {
    const c = Math.cos(yw), s = Math.sin(yw);
    const ax = o.a.clone();
    o.a.multiplyScalar(c).addScaledVector(o.f, s);
    o.f.multiplyScalar(c).addScaledVector(ax, -s);
  }
  return o;
}

export function knuckle(fr: PalmFrame, spec: FingerSpec, out = new THREE.Vector3()) {
  return out
    .copy(fr.c)
    .addScaledVector(fr.a, spec.off[0])
    .addScaledVector(fr.f, spec.off[1])
    .addScaledVector(fr.n, spec.off[2]);
}

export interface FingerPose {
  K: THREE.Vector3;
  P: THREE.Vector3; // PIP
  D: THREE.Vector3; // DIP
  T: THREE.Vector3; // end of distal bone (pad centre)
  u: THREE.Vector3; // finger plane: straight-finger direction
  n: THREE.Vector3; // finger plane: flexion direction
  phi: number; // distal bone angle in the plane
  angles: [number, number, number, number]; // abduction, MCP, PIP, DIP (radians)
  cost: number;
  err: number; // distance from pad centre to its target (cm)
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

function limitCost(x: number, lo: number, hi: number) {
  const v = x < lo ? lo - x : x > hi ? x - hi : 0;
  return v * 6 + v * v * 40;
}

/** Penalty for a sphere of radius r at p sitting inside the neck/fretboard volume. */
function neckPenalty(p: THREE.Vector3, r: number) {
  const hw = boardHalfWidth(p.x);
  if (p.x < -1.5) return 0;
  const top = stringY(p.x) + 0.05;
  // Inside the neck's cross-section (expanded by the radius)?
  const dz = Math.abs(p.z) - (hw + r * 0.6);
  const dyTop = top + r - p.y; // > 0: below the string plane plus radius
  const dyBot = p.y - (-NECK_DEPTH - r * 0.6); // > 0: above the back of the neck
  if (dz < 0 && dyTop > 0 && dyBot > 0) return Math.min(-dz, dyTop, dyBot) * 9;
  return 0;
}

// Points on the inside (palm-side) surface of the palm, in the palm frame (a, f, n): the real volume of the hand
// that must stay clear of the neck (matches the skinned palm in handMesh.ts).
export const PALM_SURFACE: [number, number, number][] = [];
for (const a of [-3.1, -1.1, 1.0, 3.0]) for (const f of [-1.2, -3.2, -5.4, -7.4]) PALM_SURFACE.push([a, f, f > -2 ? 0.75 : f > -4 ? 1.05 : 1.3]);

/** How deep (cm, summed) the palm surface is inside the neck for this palm pose. */
export function palmInNeck(fr: PalmFrame) {
  let d = 0;
  for (const [a, f, n] of PALM_SURFACE) {
    _pp.copy(fr.c).addScaledVector(fr.a, a).addScaledVector(fr.f, f).addScaledVector(fr.n, n);
    d += neckPenalty(_pp, 0) / 9;
  }
  return d;
}
const _pp = new THREE.Vector3();

/** Closest distance between segments p0-p1 and q0-q1. */
export function segDist(p0: THREE.Vector3, p1: THREE.Vector3, q0: THREE.Vector3, q1: THREE.Vector3) {
  const d1 = _s1.subVectors(p1, p0);
  const d2 = _s2.subVectors(q1, q0);
  const r = _s3.subVectors(p0, q0);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s = 0, t = 0;
  const c = d1.dot(r), b = d1.dot(d2), den = a * e - b * b;
  s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  t = (b * s + f) / e;
  if (t < 0) (t = 0), (s = Math.min(1, Math.max(0, -c / a)));
  else if (t > 1) (t = 1), (s = Math.min(1, Math.max(0, (b - c) / a)));
  return _s4.copy(p0).addScaledVector(d1, s).sub(_s5.copy(q0).addScaledVector(d2, t)).length();
}
const _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _s4 = new THREE.Vector3(), _s5 = new THREE.Vector3();
// The skin is ~0.93× the bone radius across the finger (handMesh.ts), so two fingers touch at this distance.
const SKIN = 0.93;

/** How deep (cm) fingers f and g interpenetrate, over their middle and distal bones (0 = clear). */
export function fingerOverlap(a: FingerPose, fa: number, b: FingerPose, fb: number) {
  let worst = 0;
  const A = [a.P, a.D, a.T], B = [b.P, b.D, b.T];
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const rr = SKIN * (FINGERS[fa].R[i + 1] + FINGERS[fb].R[j + 1]);
      worst = Math.max(worst, rr - segDist(A[i], A[i + 1], B[j], B[j + 1]));
    }
  return worst;
}

export interface SolveOpts {
  flat: boolean;
  pressing: boolean;
  prevPhi?: number;
  fine: boolean;
  arch?: number; // > 0: prefer a higher arch (middle joints lifted), to clear a neighbouring finger
}

/**
 * Solve one finger for a fingertip pad contact point. Returns joint positions and a comfort cost.
 */
export function solveFinger(fr: PalmFrame, spec: FingerSpec, contact: THREE.Vector3, o: SolveOpts, out?: FingerPose): FingerPose {
  const [L1, L2, L3] = spec.L;
  const r3 = spec.R[2];
  const K = knuckle(fr, spec, out?.K ?? new THREE.Vector3());
  // Target for the end of the distal bone: the pad centre sits one radius above the contact.
  const Tj = _v.copy(contact).addScaledVector(UP, r3 * 0.92);
  if (o.flat) {
    // A barre finger lies straight across the strings with its tip just past the last barred string; the high
    // strings sit under the base of the finger, as in a real barre.
    Tj.z = Math.min(Tj.z + 1.1, boardHalfWidth(Tj.x) + 1.0);
  }
  const TjZ = Tj.z;
  const v = _w.subVectors(Tj, K);

  const va = v.dot(fr.a);
  const vf = v.dot(fr.f);
  const vn = v.dot(fr.n);
  const alphaRaw = Math.atan2(va, Math.max(vf, 0.6));
  const alpha = Math.max(spec.abd[0] * D, Math.min(spec.abd[1] * D, alphaRaw));
  const u = (out?.u ?? new THREE.Vector3()).copy(fr.f).multiplyScalar(Math.cos(alpha)).addScaledVector(fr.a, Math.sin(alpha));
  const nn = (out?.n ?? new THREE.Vector3()).copy(fr.n);
  const lateral = va * Math.cos(alpha) - vf * Math.sin(alpha); // out-of-plane miss
  const X = v.dot(u);
  const Y = vn;

  // Preferred distal direction: near-vertical pad press, or along the strings for a barre.
  const dp = o.flat ? new THREE.Vector3(0, -0.05, 1) : new THREE.Vector3(0, -1, 0.08);
  // A curling finger's distal angle runs from 0 (straight) past 180° (tip pointing back at the palm): keep it in
  // that range so it never wraps at ±180°, which would make a pose with the palm tilted back look impossible.
  let phiRaw = Math.atan2(dp.dot(nn), dp.dot(u));
  if (phiRaw < -Math.PI / 2) phiRaw += 2 * Math.PI;
  const phiPref = phiRaw - (o.flat ? 0 : SLANT[spec.idx] * TUNE.slant);

  let best = { cost: Infinity, phi: 0, t1: 0, t2: 0, t3: 0, dx: 0, dy: 0 };
  const evalPhi = (phi: number) => {
    let dx = X - L3 * Math.cos(phi);
    let dy = Y - L3 * Math.sin(phi);
    let d = Math.hypot(dx, dy);
    let cost = 0;
    const maxD = L1 + L2 - 1e-3;
    const minD = Math.abs(L1 - L2) + 0.05;
    if (d > maxD) {
      cost += (d - maxD) * 40;
      dx *= maxD / d;
      dy *= maxD / d;
      d = maxD;
    } else if (d < minD) {
      cost += (minD - d) * 40;
      dx *= minD / Math.max(d, 1e-4);
      dy *= minD / Math.max(d, 1e-4);
      d = minD;
    }
    const c2 = Math.max(-1, Math.min(1, (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2)));
    const t2 = Math.acos(c2);
    const t1 = Math.atan2(dy, dx) - Math.atan2(L2 * Math.sin(t2), L1 + L2 * Math.cos(t2));
    const t3 = phi - t1 - t2;
    cost += limitCost(t1, LIM.mcp[0], LIM.mcp[1]) + limitCost(t2, LIM.pip[0], LIM.pip[1]) + limitCost(t3, LIM.dip[0], LIM.dip[1]);
    if (o.flat) cost += 6 * (t2 * t2 + t3 * t3);
    else cost += TUNE.dipW * (t3 - DIP_RATIO[spec.idx] * (o.pressing ? TUNE.dipLoad : 1) * t2) ** 2;
    const dphi = phi - phiPref;
    cost += (o.flat ? 3 : o.pressing ? TUNE.phiW : 0.5) * dphi * dphi;
    cost += TUNE.mcpW * (t1 - TUNE.mcp) ** 2 + (t1 < 0 ? TUNE.mcpBackW * t1 * t1 : 0);
    if (o.prevPhi !== undefined) cost += 0.6 * (phi - o.prevPhi) ** 2;
    // Bones must stay out of the neck: sample along the finger.
    const P = new THREE.Vector3().copy(K).addScaledVector(u, L1 * Math.cos(t1)).addScaledVector(nn, L1 * Math.sin(t1));
    const Dp = new THREE.Vector3().copy(K).addScaledVector(u, dx).addScaledVector(nn, dy);
    const mid1 = new THREE.Vector3().lerpVectors(K, P, 0.5);
    const mid2 = new THREE.Vector3().lerpVectors(P, Dp, 0.5);
    cost += neckPenalty(mid1, spec.R[0]) + neckPenalty(P, spec.R[1]) + neckPenalty(mid2, spec.R[1]) + neckPenalty(Dp, r3);
    if (o.arch) cost -= o.arch * (Dp.y + 0.5 * P.y);
    if (cost < best.cost) best = { cost, phi, t1, t2, t3, dx, dy };
  };

  const center = o.prevPhi ?? phiPref;
  const span = o.fine ? 70 : 60;
  const step = o.fine ? 6 : 12;
  for (let deg = -span; deg <= span; deg += step) evalPhi(center + deg * D);
  if (o.prevPhi !== undefined) for (let deg = -60; deg <= 60; deg += 20) evalPhi(phiPref + deg * D);
  if (o.fine) {
    const b = best.phi;
    for (const deg of [-4, -2, -1, 1, 2, 4]) evalPhi(b + deg * D);
  }

  const { phi, t1, t2, t3, dx, dy } = best;
  const P = (out?.P ?? new THREE.Vector3()).copy(K).addScaledVector(u, L1 * Math.cos(t1)).addScaledVector(nn, L1 * Math.sin(t1));
  const Dp = (out?.D ?? new THREE.Vector3()).copy(K).addScaledVector(u, dx).addScaledVector(nn, dy);
  const T = (out?.T ?? new THREE.Vector3()).copy(Dp).addScaledVector(u, L3 * Math.cos(phi)).addScaledVector(nn, L3 * Math.sin(phi));
  const goal = _v.copy(contact).addScaledVector(UP, r3 * 0.92);
  goal.z = TjZ;
  const err = T.distanceTo(goal);
  const cost = best.cost + Math.abs(lateral) * 8 + Math.abs(alphaRaw - alpha) * 6 + (alpha * alpha) * 1.2;
  return { K, P, D: Dp, T, u, n: nn, phi, angles: [alpha, t1, t2, t3], cost, err };
}

const RELAX = { mcp: 34 * D, pip: 54 * D, dip: 38 * D, spread: [0, -7, -2, 3, 9].map((d) => d * D) };
// With nothing to fret (open strings, rests) the whole hand relaxes: a deeper, natural curl, resting off the strings.
const RELAX_FREE = { mcp: 52 * D, pip: 70 * D, dip: 40 * D };
let freeK = 0; // 0 = working hand … 1 = fully relaxed (smoothed over time, see stepRig)

/** Contact point of a finger in its relaxed curl (hovering over the strings in front of its knuckle). */
export function relaxedContact(fr: PalmFrame, f: number, out = new THREE.Vector3()) {
  const spec = FINGERS[f];
  const K = knuckle(fr, spec, out);
  const al = RELAX.spread[f];
  const u = _v.copy(fr.f).multiplyScalar(Math.cos(al)).addScaledVector(fr.a, Math.sin(al));
  const a1 = RELAX.mcp + (RELAX_FREE.mcp - RELAX.mcp) * freeK;
  const a2 = a1 + RELAX.pip + (RELAX_FREE.pip - RELAX.pip) * freeK;
  const a3 = a2 + RELAX.dip + (RELAX_FREE.dip - RELAX.dip) * freeK;
  const [L1, L2, L3] = spec.L;
  const X = L1 * Math.cos(a1) + L2 * Math.cos(a2) + L3 * Math.cos(a3);
  const Y = L1 * Math.sin(a1) + L2 * Math.sin(a2) + L3 * Math.sin(a3);
  K.addScaledVector(u, X).addScaledVector(fr.n, Y).addScaledVector(UP, -spec.R[2] * 0.92);
  // An idle fingertip hovers just above the strings in its own fret column, no further across the neck than the
  // fingers that are working (so it never sags past the edge of the board).
  const hw = boardHalfWidth(K.x);
  K.z = Math.max(-(hw - 0.3), Math.min(Math.min(hw - 0.4, hoverZMax + 0.4), K.z));
  const floor = stringY(K.x) + 1.25;
  const working = floor + Math.max(0, K.y - floor) * 0.4;
  // Resting: tips stay where the curl puts them, only kept clear of the strings when they are over the board.
  const lift = stringY(K.x) + 2.1;
  const resting = K.y < lift && K.z > -(hw + 0.2) ? lift : K.y;
  K.y = working + (resting - working) * freeK;
  return K;
}

let hoverZMax = Infinity;

/** The point finger f is actually reaching for, with any relaxed-curl blend applied. */
export function effectiveContact(fr: PalmFrame, f: number, s: FingerState, out = new THREE.Vector3()) {
  if (s.relax <= 0) return out.copy(s.contact);
  const r = relaxedContact(fr, f, new THREE.Vector3());
  return out.copy(s.contact).lerp(r, s.relax);
}

// ---------------------------------------------------------------------------------------------

export interface RigState {
  palm: PalmPose;
  vel: PalmPose;
  fingers: FingerPose[]; // [1..4]
  phis: number[];
  thumb: { cmc: THREE.Vector3; mcp: THREE.Vector3; ip: THREE.Vector3; tip: THREE.Vector3 };
  wrist: THREE.Vector3;
  frame: PalmFrame;
  initialised: boolean;
  hoverZ: number;
  free: number;
  archK: number[]; // per finger: extra arch currently used to clear a neighbour (decays when not needed)
}

export function newRig(x = 20): RigState {
  const palm = { x, y: -1.6, z: -4.2, roll: 22 * D, yaw: 0 };
  return {
    palm,
    vel: { x: 0, y: 0, z: 0, roll: 0, yaw: 0 },
    fingers: [],
    phis: [],
    thumb: { cmc: new THREE.Vector3(), mcp: new THREE.Vector3(), ip: new THREE.Vector3(), tip: new THREE.Vector3() },
    wrist: new THREE.Vector3(),
    frame: palmFrame(palm),
    initialised: false,
    hoverZ: 3,
    free: 0,
    archK: [0, 0, 0, 0, 0],
  };
}

function constrain(p: PalmPose): PalmPose {
  const hw = boardHalfWidth(p.x);
  return {
    x: p.x,
    y: Math.max(TUNE.yMin, Math.min(TUNE.yMax, p.y)),
    z: Math.min(-(hw + 0.7), Math.max(-(hw + 4.2), p.z)),
    roll: Math.max(TUNE.rollMin, Math.min(62 * D, p.roll)),
    yaw: Math.max(-25 * D, Math.min(25 * D, p.yaw ?? 0)),
  };
}

const PRIOR = { w: 1.0, y: -0.6, dz: 1.4 };
/** Pose-style knobs (overridable from the environment by the tuning scripts). */
// Defaults are fitted to measured fretting: DIP ≈ 0.55–0.77×PIP and straighter under load, index pressing on a slant,
// knuckles bent forward rather than back, palm upright under the neck (see README, "Hand realism").
export const TUNE = {
  mcp: 0.8, mcpW: 2, mcpBackW: 8,
  priorY: -1.6, priorDz: 2.0,
  roll: -0.3, rollW: 2, rollMin: -0.7,
  dipLoad: 0.55, dipW: 6, phiW: 0.8, slant: 1,
  yMin: -3.6, yMax: 0.6,
};
// DIP follows PIP by a per-finger ratio (Mentzel 2011, Kim 2006); a loaded fingertip straightens its DIP a little.
const DIP_RATIO = [0, 0.77, 0.72, 0.65, 0.57];
// How far the pressing fingertip leans away from vertical: the index presses on a slant, the pinky almost upright.
const SLANT = [0, 40, 25, 15, 5].map((d) => d * D);
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
if (env?.TUNE) Object.assign(TUNE, JSON.parse(env.TUNE));
const BARRE_PRIOR = { y: 0.7, dz: 1.0 };
const _fr = palmFrame({ x: 0, y: 0, z: 0, roll: 0 });
const _ec = new THREE.Vector3();

export function palmCost(p: PalmPose, fs: FingerState[], ref: PalmPose): number {
  const fr = palmFrame(p, _fr);
  let c = 0;
  const pressed: [number, FingerPose][] = [];
  for (let f = 1; f <= 4; f++) {
    const s = fs[f];
    const w = s ? s.weight * (1 - s.relax) : 0;
    if (!s || w <= 0.02) continue;
    const pressing = s.pressing || s.phase === 'land';
    const r = solveFinger(fr, FINGERS[f], effectiveContact(fr, f, s, _ec), { flat: s.flat, pressing, fine: false });
    c += w * (r.cost + r.err * 20);
    if (pressing && !s.flat) pressed.push([f, r]);
  }
  // Pressing fingers must not pass through each other: turn the hand until they clear.
  for (let i = 0; i < pressed.length; i++)
    for (let j = i + 1; j < pressed.length; j++) c += 18 * Math.max(0, fingerOverlap(pressed[i][1], pressed[i][0], pressed[j][1], pressed[j][0]) - 0.1);
  // A turned wrist is a little less comfortable than a straight one.
  c += 1.5 * (p.yaw ?? 0) ** 2;
  // Stay near the reference (smooth, no jumping between solutions) and keep the palm off the neck.
  c += 0.06 * ((p.y - ref.y) ** 2 + (p.z - ref.z) ** 2) + 0.8 * (p.roll - ref.roll) ** 2 + 0.8 * ((p.yaw ?? 0) - (ref.yaw ?? 0)) ** 2;
  // A real fretting hand keeps its knuckle line just below and outside the treble edge of the board.
  const hw = boardHalfWidth(p.x);
  // In a barre the hand rides higher so the index can lie flat across all the strings.
  const barre = fs.some((s, f) => f > 0 && s && s.flat && (s.pressing || s.phase === 'land' || s.phase === 'hover'));
  const py = barre ? BARRE_PRIOR.y : TUNE.priorY + 0.5 * freeK;
  const pdz = barre ? BARRE_PRIOR.dz : TUNE.priorDz + 0.5 * freeK;
  c += PRIOR.w * ((p.y - py) ** 2 + (p.z + hw + pdz) ** 2) + (barre ? 0 : TUNE.rollW * (p.roll - TUNE.roll) ** 2);
  // The palm's real volume must stay clear of the neck.
  c += palmInNeck(fr) * 40;
  return c;
}

/** Best palm pose for these finger targets, searched around `ref`. */
export function solvePalm(fs: FingerState[], ref: PalmPose, xHint: number): PalmPose {
  // Along the neck: the knuckles line up with where the fingers need to be (closed form).
  let sw = 0.35;
  let sx = 0.35 * xHint;
  for (let f = 1; f <= 4; f++) {
    const s = fs[f];
    if (!s) continue;
    const w = s.weight * (1 - s.relax);
    sw += w;
    sx += w * (s.contact.x - FINGERS[f].off[0]);
  }
  const x = sx / sw;

  const seeds: PalmPose[] = [
    { ...ref, x },
    { x, y: -1.6, z: -(boardHalfWidth(x) + 1.7), roll: 22 * D, yaw: 0 },
    { x, y: -0.6, z: -(boardHalfWidth(x) + 1.0), roll: 40 * D, yaw: 0 },
    { x, y: -2.6, z: -(boardHalfWidth(x) + 2.6), roll: 12 * D, yaw: 0 },
  ].map(constrain);
  let best = seeds[0];
  let bestC = palmCost(best, fs, ref);
  for (const s of seeds.slice(1)) {
    const c = palmCost(s, fs, ref);
    if (c < bestC - 0.5) (best = s), (bestC = c);
  }
  // Coordinate descent.
  for (const [dyz, dr] of [
    [0.6, 8 * D],
    [0.3, 4 * D],
    [0.12, 2 * D],
  ] as const) {
    let improved = true;
    for (let it = 0; it < 3 && improved; it++) {
      improved = false;
      for (const [k, d] of [
        ['y', dyz],
        ['z', dyz],
        ['roll', dr],
        ['yaw', dr],
      ] as const) {
        for (const sgn of [1, -1]) {
          const cand = constrain({ ...best, [k]: (best[k] ?? 0) + sgn * d });
          const c = palmCost(cand, fs, ref);
          if (c < bestC) (best = cand), (bestC = c), (improved = true);
        }
      }
    }
  }
  return best;
}

/** Critically damped spring towards a target, per palm parameter. */
function spring(cur: PalmPose, vel: PalmPose, target: PalmPose, dt: number, omega: number) {
  for (const k of ['x', 'y', 'z', 'roll', 'yaw'] as const) {
    const w = k === 'x' ? omega * 1.15 : omega;
    const x = (cur[k] ?? 0) - (target[k] ?? 0);
    const v = vel[k] ?? 0;
    const e = Math.exp(-w * dt);
    const nx = (x + (v + w * x) * dt) * e;
    const nv = (v - w * dt * (v + w * x)) * e;
    cur[k] = (target[k] ?? 0) + nx;
    vel[k] = nv;
  }
}

// ENSLAVE[follower][driver]: share of the driver's movement an idle finger follows (Häger-Ross & Schieber 2000:
// ~5–10% between neighbours, 20–30% when the ring finger drives the middle or the pinky).
const ENSLAVE = [
  [0, 0, 0, 0, 0],
  [0, 0, 0.07, 0.03, 0.02],
  [0, 0.07, 0, 0.2, 0.03],
  [0, 0.03, 0.08, 0, 0.1],
  [0, 0.02, 0.04, 0.27, 0],
];
const IDLE_H = 1.2; // cm: a working fingertip's usual hover height above the strings

/** Advance the rig one frame. */
export function stepRig(rig: RigState, fs: FingerState[], xHint: number, dt: number, bendThumb: number, teleport = false) {
  let hz = -Infinity;
  for (let f = 1; f <= 4; f++) if (fs[f] && fs[f].relax < 0.5 && fs[f].phase !== 'rest') hz = Math.max(hz, fs[f].contact.z);
  if (hz === -Infinity) hz = 3;
  rig.hoverZ = rig.initialised && !teleport ? rig.hoverZ + (hz - rig.hoverZ) * (1 - Math.exp(-Math.min(dt, 0.05) * 6)) : hz;
  hoverZMax = rig.hoverZ;
  const free = [1, 2, 3, 4].every((f) => !fs[f] || (fs[f].phase === 'rest' && fs[f].relax > 0.95)) ? 1 : 0;
  // Relax slowly, but come back to work quickly (a finger is on its way to a note).
  const rate = free ? 2.5 : 9;
  rig.free = rig.initialised && !teleport ? rig.free + (free - rig.free) * (1 - Math.exp(-Math.min(dt, 0.05) * rate)) : free;
  freeK = rig.free;
  const target = solvePalm(fs, rig.initialised ? rig.palm : { ...rig.palm, x: xHint }, xHint);
  if (!rig.initialised || teleport) {
    rig.palm = { ...target };
    rig.vel = { x: 0, y: 0, z: 0, roll: 0, yaw: 0 };
    rig.initialised = true;
  } else {
    spring(rig.palm, rig.vel, target, Math.min(dt, 0.05), 22);
  }
  let fr = palmFrame(rig.palm, rig.frame);
  // Fingers are not independent: an idle finger is dragged along by its working neighbours (shared tendons and
  // tissue). How far each neighbour's fingertip is above or below its own hover height, from the last frame:
  const drive = [0, 0, 0, 0, 0];
  if (rig.initialised && rig.fingers[1]) {
    for (let g = 1; g <= 4; g++) {
      const fp = rig.fingers[g];
      drive[g] = fs[g].phase === 'rest' ? 0 : fp.T.y - FINGERS[g].R[2] - stringY(fp.T.x) - IDLE_H;
    }
  }
  const targets: THREE.Vector3[] = [];
  for (let f = 1; f <= 4; f++) rig.archK[f] *= Math.exp(-Math.min(dt, 0.05) * 6);
  const opts = (f: number): SolveOpts => ({
    arch: fs[f].pressing || fs[f].phase === 'land' ? rig.archK[f] : 0,
    flat: fs[f].flat,
    pressing: fs[f].pressing || fs[f].phase === 'land',
    prevPhi: teleport ? undefined : rig.phis[f],
    fine: true,
  });
  const solveAll = () => {
    for (let f = 1; f <= 4; f++) {
      const s = fs[f];
      const c = (targets[f] = effectiveContact(fr, f, s, targets[f] ?? new THREE.Vector3()));
      if (s.phase === 'rest') {
        let dy = 0;
        for (let g = 1; g <= 4; g++) dy += ENSLAVE[f][g] * drive[g];
        c.y = Math.max(c.y + dy, stringY(c.x) + 0.45);
      }
      rig.fingers[f] = solveFinger(fr, FINGERS[f], c, opts(f), rig.fingers[f]);
    }
    resolveCollisions();
  };
  // Fingers have volume: a free finger (idle, lifting, travelling, hovering) that would pass through another is
  // moved aside along the knuckle line, towards its own side of the hand, and lifted a little; then re-solved.
  // A finger that is pressing or landing keeps its target.
  const isFree = (f: number) => !(fs[f].pressing || fs[f].phase === 'land');
  const resolveCollisions = () => {
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let f = 1; f <= 3; f++)
        for (let g = f + 1; g <= 4; g++) {
          const ov = fingerOverlap(rig.fingers[f], f, rig.fingers[g], g);
          if (ov < 0.05) continue;
          let m = 0;
          if (isFree(f) && isFree(g)) m = fs[f].phase === 'rest' || fs[g].phase !== 'rest' ? f : g;
          else if (isFree(f)) m = f;
          else if (isFree(g)) m = g;
          if (!m) {
            // Both pressing: the finger reaching the string further across arches higher over the other.
            const hi = targets[f].z > targets[g].z ? f : g;
            const arch = Math.min(3, ((rig.archK[hi] ?? 0) + ov) * 1.5);
            rig.archK[hi] = arch;
            rig.fingers[hi] = solveFinger(fr, FINGERS[hi], targets[hi], { ...opts(hi), arch }, rig.fingers[hi]);
            moved = true;
            continue;
          }
          const dir = m === f ? -1 : 1; // lower finger goes towards the index side, higher towards the pinky side
          targets[m].addScaledVector(fr.a, dir * (ov + 0.12)).addScaledVector(UP, 0.45 * ov);
          rig.fingers[m] = solveFinger(fr, FINGERS[m], targets[m], opts(m), rig.fingers[m]);
          moved = true;
        }
      if (!moved) break;
    }
  };
  solveAll();
  // A pressed note must never be missed because the palm is still catching up (fast slides and shifts):
  // carry the whole hand the rest of the way.
  // Fingers holding a note decide where; one that is only landing decides when nothing is held, or the hand would
  // stop halfway between the note it is playing and the next one.
  const holds = [1, 2, 3, 4].filter((f) => fs[f].pressing);
  const anchors = holds.length ? holds : [1, 2, 3, 4].filter((f) => fs[f].phase === 'land');
  const miss = new THREE.Vector3();
  for (let pass = 0; pass < 3; pass++) {
    miss.set(0, 0, 0);
    let n = 0;
    for (const f of anchors) {
      const s = fs[f];
      const fp = rig.fingers[f];
      if (fp.err < 0.08) continue;
      const m = _v.copy(s.contact).addScaledVector(UP, FINGERS[f].R[2] * 0.92).sub(fp.T);
      if (s.flat) m.z = 0; // a barre may lie anywhere along its strings
      miss.add(m);
      n++;
    }
    if (!n) break;
    miss.divideScalar(n);
    rig.palm.x += miss.x;
    rig.palm.y += miss.y;
    rig.palm.z += miss.z;
    fr = palmFrame(rig.palm, rig.frame);
    solveAll();
  }
  for (let f = 1; f <= 4; f++) rig.phis[f] = rig.fingers[f].phi;

  // Wrist below the palm; thumb from the base of the palm to the back of the neck (over the top during bends).
  rig.wrist.copy(fr.c).addScaledVector(fr.f, -8.6).addScaledVector(fr.n, -0.2);
  const cmc = rig.thumb.cmc.copy(fr.c).addScaledVector(fr.a, -3.3).addScaledVector(fr.f, -5.4).addScaledVector(fr.n, 1.1);
  const behind = new THREE.Vector3(fr.c.x - 1.3, -NECK_DEPTH - THUMB.R[2] * 0.95, 0.35);
  const over = new THREE.Vector3(fr.c.x - 0.6, -0.9, boardHalfWidth(fr.c.x) + 0.85);
  const tip = rig.thumb.tip.copy(behind).lerp(over, bendThumb);
  const distal = new THREE.Vector3(0, 0.22, 1).lerp(new THREE.Vector3(0, -0.7, 0.6), bendThumb).normalize();
  const ipT = new THREE.Vector3().copy(tip).addScaledVector(distal, -THUMB.L[2]);
  twoBone(cmc, ipT, THUMB.L[0], THUMB.L[1], new THREE.Vector3().copy(fr.n).multiplyScalar(-1).addScaledVector(fr.a, -0.4), rig.thumb.mcp, rig.thumb.ip);
  rig.thumb.tip.copy(rig.thumb.ip).addScaledVector(distal, THUMB.L[2]);
}

function twoBone(root: THREE.Vector3, end: THREE.Vector3, a: number, b: number, pole: THREE.Vector3, joint: THREE.Vector3, endOut: THREE.Vector3) {
  const dir = new THREE.Vector3().subVectors(end, root);
  let d = dir.length();
  dir.divideScalar(d || 1);
  d = Math.max(Math.abs(a - b) + 0.05, Math.min(a + b - 0.02, d));
  endOut.copy(root).addScaledVector(dir, d);
  const cosA = (a * a + d * d - b * b) / (2 * a * d);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const p = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  joint.copy(root).addScaledVector(dir, a * cosA).addScaledVector(p, a * sinA);
}
