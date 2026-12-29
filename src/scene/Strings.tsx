// Six strings. Each is pressed to its fret, pushed sideways by bends, and shakes from the finger to its far end while it
// rings. On the joined desk the far end is the page: the string stops exactly where its printed line begins.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { SCALE, stringZ } from '../engine/guitar';
import { transport } from '../audio/transport';
import { frame } from './frame';
import { INK } from './Hand';
import { seam } from './seam';
import { SADDLE_X, stringY, BODY_TOP } from './Guitar';
import type { Note } from '../types';

const RADII = [0, 0.034, 0.042, 0.054, 0.066, 0.078, 0.092];
const NUT_X = -0.35;
const CLEAR = 0.24; // cm between a bent string and the one it pushes
const shoved: ({ x: number; z: number } | null)[] = Array(7).fill(null);
const SADDLE_Y = BODY_TOP + 1.3;
const up = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const ink = new THREE.Color(INK);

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

/** A standing wave between the string's two ends, which stay still. */
function shaking<M extends THREE.Material>(m: M, shake: { value: number }, swell: boolean) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uShake = shake;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uShake;')
      .replace(
        '#include <begin_vertex>',
        swell
          ? '#include <begin_vertex>\ntransformed.xz += normalize(position.xz) * uShake * sin(3.14159 * (position.y + 0.5));'
          : '#include <begin_vertex>\ntransformed.z += uShake * sin(3.14159 * (position.y + 0.5));',
      );
  };
  return m;
}

export function Strings() {
  const parts = useMemo(
    () =>
      RADII.map((r, s) => {
        const wound = s >= 4;
        const metal = () => new THREE.MeshStandardMaterial({ color: wound ? '#a56a34' : '#7d858f', metalness: 0.85, roughness: wound ? 0.45 : 0.3 });
        const shake = { value: 0 };
        const swell = { value: 0 };
        return {
          shake,
          swell,
          rest: metal(),
          live: shaking(metal(), shake, false),
          blur: shaking(new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), swell, true),
          geo: new THREE.CylinderGeometry(r || 0.01, r || 0.01, 1, 10, 1),
          longGeo: new THREE.CylinderGeometry(r || 0.01, r || 0.01, 1, 10, 48),
        };
      }),
    [],
  );
  const segA = useRef<(THREE.Mesh | null)[]>([]);
  const segB = useRef<(THREE.Mesh | null)[]>([]);
  const blur = useRef<(THREE.Mesh | null)[]>([]);

  useFrame(() => {
    const pose = frame.pose;
    const joined = seam.layout.joined;
    // A bent string shoves its neighbours along in front of it: each is caught as the finger reaches it.
    shoved.fill(null);
    for (let s = 1; s <= 6; s++) {
      const p = pose?.strings[s];
      if (!p || p.x === null || Math.abs(p.bendZ) < 0.15) continue;
      const dir = Math.sign(p.bendZ); // + is towards low E, the higher string numbers
      let front = stringZ(s, p.x) + p.bendZ;
      for (let k = s + dir; k >= 1 && k <= 6; k += dir) {
        const own = stringZ(k, p.x);
        front += dir * CLEAR;
        if ((front - own) * dir <= 0) break;
        const there = shoved[k];
        if (!there || Math.abs(front - own) > Math.abs(there.z - own)) shoved[k] = { x: p.x, z: front };
      }
    }
    for (let s = 1; s <= 6; s++) {
      const a = segA.current[s];
      const b = segB.current[s];
      const bl = blur.current[s];
      if (!a || !b || !bl) continue;
      const press = pose?.strings[s];
      const nut = tmpA.set(NUT_X, stringY(0) - 0.02, stringZ(s, 0));
      const end = joined ? seam.ends[s] : tmpC.set(SADDLE_X, SADDLE_Y, stringZ(s, SCALE));
      const held = !!press && press.x !== null;
      const push = shoved[s];
      // Pushed aside but not pressed down: it rides at its own height, unless a finger is holding it further up the neck.
      const aside = push && !(held && press!.x! > push.x) ? push : null;
      const mid = aside ? tmpB.set(aside.x, held ? 0.11 : stringY(aside.x) * 0.8, aside.z) : held ? tmpB.set(press!.x!, 0.11, stringZ(s, press!.x!) + press!.bendZ) : tmpB.copy(nut);
      a.visible = held || !!aside;
      if (a.visible) place(a, nut, mid);
      place(b, mid, end);
      place(bl, mid, end);

      // Ringing: how hard the last note on this string is still shaking it.
      const n = lastNoteOn(s);
      let amp = 0;
      if (n && frame.beat >= n.start) {
        const sec = (frame.beat - n.start) * frame.secPerBeat;
        const dur = n.duration * frame.secPerBeat;
        const muted = n.technique === 'palm_mute' || n.technique === 'dead_note';
        amp = Math.exp(-sec * (muted ? 14 : 1.9)) * (sec > dur + 0.35 ? Math.exp(-(sec - dur - 0.35) * 10) : 1);
      }
      const p = parts[s];
      const moving = frame.playing || transport.previewing;
      p.swell.value = amp * 0.17;
      p.shake.value = moving ? Math.sin(frame.seconds * 74 + s) * amp * 0.17 : 0;
      p.blur.opacity = amp * 0.42;
      p.live.emissive.copy(ink).multiplyScalar(Math.min(1, amp * 1.3));
    }
  });

  return (
    <group>
      {[1, 2, 3, 4, 5, 6].map((s) => (
        <group key={s}>
          <mesh ref={(m) => void (segA.current[s] = m)} geometry={parts[s].geo} material={parts[s].rest} castShadow frustumCulled={false} />
          <mesh ref={(m) => void (segB.current[s] = m)} geometry={parts[s].longGeo} material={parts[s].live} castShadow frustumCulled={false} />
          <mesh ref={(m) => void (blur.current[s] = m)} geometry={parts[s].longGeo} material={parts[s].blur} frustumCulled={false} />
        </group>
      ))}
    </group>
  );
}
