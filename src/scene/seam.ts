// The seam: where the six printed lines of the page become the six strings of the guitar.
//
// The page never moves to follow the camera. Its lines sit at fixed pixels, and the camera is solved every frame so
// that the strings, at one point along the neck (xSeam), fall exactly on those pixels. On a wide desk the neck runs
// left to right with the page on its right; on a phone everything turns 90 degrees, nut on top, like a chord diagram.
import * as THREE from 'three';
import { BOARD_END, stringZ } from '../engine/guitar';

export interface DeskLayout {
  w: number;
  h: number; // of the drawing area the camera fills
  vertical: boolean;
  joined: boolean; // the page runs into the strings (otherwise: a free camera above an ordinary strip of tab)
  seam: number; // px along the lines
  mid: number; // px across the lines, halfway between strings 3 and 4
  gap: number; // px between lines
}

const PITCH = Math.PI / 3; // the camera looks down at the board from 60 degrees
const FOV = 11; // long lens, so the string spacing stays even
const SIN = Math.sin(PITCH);
const COS = Math.cos(PITCH);
const STRING_Y = 0.3;

export const seam = {
  layout: { w: 1, h: 1, vertical: false, joined: true, seam: 1, mid: 1, gap: 20 } as DeskLayout,
  x: 20, // how far along the neck the seam is, in cm
  k: 40, // px per cm at the seam
  ends: Array.from({ length: 7 }, () => new THREE.Vector3()), // where each string meets its line
  camera: null as THREE.Camera | null,
  size: { width: 1, height: 1 },
  top: 0, // px between the top of the desk and the top of the drawing area
};

/** Px across the lines of string s (1 = high E): on top on a wide desk, on the right on a phone. */
export const lineAt = (l: DeskLayout, s: number) => l.mid + (s - 3.5) * l.gap * (l.vertical ? -1 : 1);

export interface View {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
  fov: number;
}

/** The camera that puts the strings on the page's lines, with `centre` (cm along the neck) near the middle. */
export function solveView(centre: number, out: View): View {
  const l = seam.layout;
  // Two rounds, because the string spread (and so the scale) depends a little on where the seam falls.
  let x = seam.x;
  let k = seam.k;
  for (let i = 0; i < 2; i++) {
    const spread = stringZ(6, x) - stringZ(1, x);
    k = l.gap / ((spread / 5) * SIN);
    const visible = l.seam / k;
    x = Math.min(BOARD_END - 0.2, Math.max(visible - 1.5, centre + visible * (l.vertical ? 0.56 : 0.5)));
  }
  seam.x = x;
  seam.k = k;
  const P = out.target.set(x, STRING_Y, 0);
  const across = out.up.set(0, COS, -SIN); // towards high E, as seen
  if (l.vertical) {
    P.x += (l.h / 2 - l.seam) / k;
    P.addScaledVector(across, (l.w / 2 - l.mid) / k);
  } else {
    P.x += (l.w / 2 - l.seam) / k;
    P.addScaledVector(across, (l.mid - l.h / 2) / k);
  }
  const dist = l.h / (2 * k * Math.tan((FOV * Math.PI) / 360));
  out.pos.copy(P);
  out.pos.y += SIN * dist;
  out.pos.z += COS * dist;
  // Each string ends where the ray through its line's pixel meets the height of the strings.
  for (let s = 1; s <= 6; s++) {
    const off = ((3.5 - s) * l.gap) / k;
    const q = seam.ends[s].set(x, STRING_Y, 0).addScaledVector(across, off);
    const t = (out.pos.y - STRING_Y) / (out.pos.y - q.y);
    q.sub(out.pos).multiplyScalar(t).add(out.pos);
  }
  if (l.vertical) out.up.set(-1, 0, 0);
  else out.up.set(0, 1, 0);
  out.fov = FOV;
  return out;
}

const _p = new THREE.Vector3();
/** Where a point of the guitar is on the desk, in px. */
export function toDesk(x: number, y: number, z: number): [number, number] {
  if (!seam.camera) return [-999, -999];
  _p.set(x, y, z).project(seam.camera);
  return [(_p.x * 0.5 + 0.5) * seam.size.width, seam.top + (-_p.y * 0.5 + 0.5) * seam.size.height];
}
