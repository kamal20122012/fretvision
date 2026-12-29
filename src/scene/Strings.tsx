// Six strings that get pressed to the fret, pushed sideways in bends, and shimmer while they ring.
// Which string to play is always explicit: the string glows in the finger's colour along the part that is plucked
// (and pre-lights just before), its name lights up at the nut, and a tag over the soundhole says which string to pick.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { CalculatePosition } from '@react-three/drei/web/Html';
import * as THREE from 'three';
import { FINGER_COLORS, SCALE, stringZ } from '../engine/guitar';
import { transport } from '../audio/transport';
import { frame } from './frame';
import { SADDLE_X, stringY, BODY_TOP, SOUNDHOLE_X } from './Guitar';

const SHORT = ['', 'e', 'B', 'G', 'D', 'A', 'E'];
import type { Note } from '../types';

const RADII = [0, 0.03, 0.036, 0.046, 0.054, 0.062, 0.072];
const NUT_X = -0.35;
// Pluck tags sit over the soundhole on the neck side of the pick, so the pick never covers them; even strings are
// staggered toward the neck so neighbouring tags do not stack on top of each other.
const PLUCK_TAG_X = SOUNDHOLE_X + 0.6;
const SADDLE_Y = BODY_TOP + 1.3;
// When the camera follows the hand low on the neck the soundhole can be out of view: keep the pluck tag on screen,
// pinned to the edge it went past (even strings a tag-width further in, so neighbours do not stack).
const pinned = (inset: number): CalculatePosition => (el, camera, size) => {
  const [x, y] = defaultPos(el, camera, size);
  const pad = 34 + inset;
  return [Math.min(Math.max(x, pad), size.width - pad), Math.min(Math.max(y, 18), size.height - 18)];
};
const tagPos = new THREE.Vector3();
const defaultPos: CalculatePosition = (el, camera, size) => {
  const v = tagPos.setFromMatrixPosition(el.matrixWorld).project(camera);
  return [(v.x * 0.5 + 0.5) * size.width, (-v.y * 0.5 + 0.5) * size.height];
};
const pinOdd = pinned(0);
const pinEven = pinned(56);
const up = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpD = new THREE.Vector3();

function place(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
  tmpD.subVectors(b, a);
  const len = tmpD.length();
  mesh.position.copy(a).addScaledVector(tmpD, 0.5);
  mesh.quaternion.setFromUnitVectors(up, tmpD.divideScalar(len || 1));
  mesh.scale.set(1, len, 1);
}

/** The note that most recently started on this string (within the last few events). */
function lastNoteOn(stringNum: number): Note | null {
  const song = transport.song;
  const ev = frame.pose?.event;
  if (!song || !ev) return null;
  for (let k = ev.index; k >= 0 && k > ev.index - 24; k--) {
    const n = song.events[k].notes.find((m) => m.string === stringNum);
    if (n) return n;
  }
  return null;
}

export function Strings() {
  const mats = useMemo(
    () =>
      [0, 1, 2, 3, 4, 5, 6].map(
        (s) =>
          new THREE.MeshStandardMaterial({
            color: s >= 3 ? '#c9a46a' : '#e4e7ec',
            metalness: 1,
            roughness: s >= 3 ? 0.42 : 0.2,
            emissive: new THREE.Color('#000'),
          }),
      ),
    [],
  );
  const blurMats = useMemo(
    () => [0, 1, 2, 3, 4, 5, 6].map(() => new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false })),
    [],
  );
  const geos = useMemo(() => RADII.map((r) => new THREE.CylinderGeometry(r, r, 1, 10, 1)), []);
  const blurGeos = useMemo(() => RADII.map((r) => new THREE.CylinderGeometry(r * 3.2, r * 3.2, 1, 10, 1)), []);

  const segA = useRef<(THREE.Mesh | null)[]>([]);
  const segB = useRef<(THREE.Mesh | null)[]>([]);
  const blur = useRef<(THREE.Mesh | null)[]>([]);
  const glow = useRef<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const nutTags = useRef<(HTMLDivElement | null)[]>([]);
  const pluckTags = useRef<(HTMLDivElement | null)[]>([]);

  useFrame((_, dt) => {
    const pose = frame.pose;
    // The next notes, per string: how soon (seconds) and with which finger.
    const song = transport.song;
    const upcoming: ({ lead: number; finger: number; open: boolean } | null)[] = [null, null, null, null, null, null, null];
    if (song && pose) {
      for (let k = Math.max(0, (pose.event?.index ?? 0)); k < song.events.length; k++) {
        const ev = song.events[k];
        if (ev.start <= frame.beat + 1e-4) continue;
        for (const n of ev.notes) upcoming[n.string] ??= { lead: (ev.start - frame.beat) * frame.secPerBeat, finger: n.finger, open: n.fret === 0 };
        break;
      }
    }
    for (let s = 1; s <= 6; s++) {
      const a = segA.current[s];
      const b = segB.current[s];
      const bl = blur.current[s];
      if (!a || !b || !bl) continue;

      const press = pose?.strings[s];
      const nut = tmpA.set(NUT_X, stringY(0) - 0.02, stringZ(s, 0));
      const saddle = new THREE.Vector3(SADDLE_X, SADDLE_Y, stringZ(s, SCALE));
      let mid: THREE.Vector3;
      if (press && press.x !== null) {
        mid = tmpB.set(press.x, 0.11, stringZ(s, press.x) + press.bendZ);
      } else {
        mid = tmpB.set(2, stringY(2), stringZ(s, 2));
      }
      place(a, nut, mid);

      // Ringing: amplitude from the last note on this string.
      const n = lastNoteOn(s);
      let amp = 0;
      let color = FINGER_COLORS[0];
      if (n && frame.beat >= n.start) {
        const sec = (frame.beat - n.start) * frame.secPerBeat;
        const durSec = n.duration * frame.secPerBeat;
        const muted = n.technique === 'palm_mute' || n.technique === 'dead_note';
        amp = Math.exp(-sec * (muted ? 14 : 2.2)) * (sec > durSec + 0.35 ? Math.exp(-(sec - durSec - 0.35) * 10) : 1);
        color = FINGER_COLORS[n.finger];
      }
      const t = frame.seconds;
      const shimmer = frame.playing ? Math.sin(t * 97 + s * 1.7) * amp * 0.035 : 0;
      const vib = new THREE.Vector3(mid.x, mid.y, mid.z);
      saddle.y += shimmer;
      place(b, vib, saddle);
      // The glow covers the part of the string that sounds: from the fret (or the nut, for an open string) to the bridge.
      const openNow = !press || press.x === null;
      place(bl, openNow ? nut : vib, saddle);
      const up = upcoming[s];
      const pre = up ? Math.max(0, 1 - up.lead / 0.7) : 0;
      const bm = bl.material as THREE.MeshBasicMaterial;
      bm.opacity = Math.max(amp * 0.7, pre * 0.25);
      bm.color.set(amp * 0.7 >= pre * 0.25 ? color : FINGER_COLORS[up?.finger ?? 0]);

      // Name at the nut and the pluck tag: bright when just plucked, half-lit just before it is played, subtle while
      // it rings on (arpeggios leave many strings ringing; only the one being played should stand out).
      const age = n && frame.beat >= n.start ? (frame.beat - n.start) * frame.secPerBeat : Infinity;
      const active = age < 0.4 ? 1 : pre > 0.05 ? 0.5 : amp > 0.25 ? 0.25 : 0;
      const tagColor = amp > 0.25 ? color : FINGER_COLORS[up?.finger ?? 0];
      const nt = nutTags.current[s];
      if (nt) {
        const lit = active >= 0.5;
        nt.style.background = lit ? tagColor : 'rgba(12,13,16,0.55)';
        nt.style.color = lit ? '#0c0d10' : active ? tagColor : 'rgba(255,255,255,0.45)';
        nt.style.opacity = active === 0.5 ? '0.8' : '1';
        nt.style.transform = `scale(${active === 1 ? 1.25 : 1})`;
        nt.style.zIndex = String(Math.round(active * 4));
      }
      const pt = pluckTags.current[s];
      if (pt) {
        pt.style.display = active >= 0.5 ? 'block' : 'none';
        pt.style.borderColor = tagColor;
        pt.style.opacity = active === 1 ? '1' : '0.55';
        const open = amp > 0.25 ? n?.fret === 0 : up?.open;
        pt.textContent = `${SHORT[s]}${open ? ' · open' : ''}`;
      }

      glow.current[s] += (amp - glow.current[s]) * (1 - Math.exp(-dt * 20));
      const m = mats[s];
      m.emissive.set(color).multiplyScalar(glow.current[s] * 0.9);
    }
  });

  return (
    <group>
      {[1, 2, 3, 4, 5, 6].map((s) => (
        <group key={s}>
          <mesh userData={{ stl: 'strings' }} ref={(m) => (segA.current[s] = m)} geometry={geos[s]} material={mats[s]} castShadow />
          <mesh userData={{ stl: 'strings' }} ref={(m) => (segB.current[s] = m)} geometry={geos[s]} material={mats[s]} castShadow />
          <mesh ref={(m) => (blur.current[s] = m)} geometry={blurGeos[s]} material={blurMats[s]} />
          <group position={[NUT_X - 2.7, 0.35, stringZ(s, 0) * 1.25]}>
            <Html center zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
              <div ref={(el) => void (nutTags.current[s] = el)} className="string-tag">
                {SHORT[s]}
              </div>
            </Html>
          </group>
          <group position={[PLUCK_TAG_X + (s % 2 ? 0 : -2.2), 0.6, stringZ(s, PLUCK_TAG_X)]}>
            <Html center zIndexRange={[4, 0]} calculatePosition={s % 2 ? pinOdd : pinEven} style={{ pointerEvents: 'none' }}>
              <div ref={(el) => void (pluckTags.current[s] = el)} className="pluck-tag" style={{ display: 'none' }} />
            </Html>
          </group>
        </group>
      ))}
    </group>
  );
}
