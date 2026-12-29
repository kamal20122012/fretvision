// A flat pick over the soundhole that moves to the next string and strokes through it on every picked note
// (alternating down/up). Hammer-ons, pull-offs and slides aren't picked, so it stays put for those.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stringZ } from '../engine/guitar';
import { transport } from '../audio/transport';
import { frame } from './frame';
import { PICK_X, stringY } from './Guitar';

const UNPICKED = new Set(['hammer_on', 'pull_off', 'slide_up', 'slide_down']);

export function Pick() {
  const ref = useRef<THREE.Group>(null);
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, 1.35);
    s.bezierCurveTo(0.95, 1.35, 1.25, 0.75, 0.95, 0.05);
    s.bezierCurveTo(0.6, -0.75, 0.2, -1.2, 0, -1.25);
    s.bezierCurveTo(-0.2, -1.2, -0.6, -0.75, -0.95, 0.05);
    s.bezierCurveTo(-1.25, 0.75, -0.95, 1.35, 0, 1.35);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.04, bevelSegments: 2 });
    g.center();
    return g;
  }, []);
  const mat = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#e8492f', roughness: 0.3, clearcoat: 1, sheen: 0.3 }), []);
  const pos = useRef(new THREE.Vector3(PICK_X, 1.2, 0));

  useFrame((_, dt) => {
    const g = ref.current;
    const song = transport.song;
    const pose = frame.pose;
    if (!g || !song || !pose) return;
    const beat = frame.beat;

    // The picked note sounding now, and the next one to be picked.
    let lastPicked: { z: number; start: number; dir: number } | null = null;
    let nextPicked: { z: number; start: number } | null = null;
    const from = Math.max(0, (pose.event?.index ?? 0) - 6);
    for (let k = from; k < song.events.length && k < from + 20; k++) {
      const ev = song.events[k];
      const picked = ev.notes.filter((n) => !UNPICKED.has(n.technique));
      if (!picked.length) continue;
      const zs = picked.map((n) => stringZ(n.string, PICK_X));
      const z = picked.length > 1 ? Math.min(...zs) : zs[0];
      if (ev.start <= beat) lastPicked = { z, start: ev.start, dir: k % 2 ? -1 : 1 };
      else if (!nextPicked) nextPicked = { z, start: ev.start };
    }

    const y0 = stringY(PICK_X) + 0.55;
    let tz = lastPicked?.z ?? 0;
    let ty = y0 + 0.4;
    let tilt = 0;
    if (lastPicked) {
      const age = (beat - lastPicked.start) * frame.secPerBeat;
      // The stroke: pass through the string over ~60 ms.
      const stroke = Math.min(1, age / 0.06);
      tz = lastPicked.z + lastPicked.dir * (0.9 * stroke - 0.45);
      ty = y0 + (age < 0.06 ? -0.35 : 0.05 + Math.min(0.4, age * 1.2));
      tilt = lastPicked.dir * 0.35 * (1 - stroke);
    }
    if (nextPicked) {
      const lead = (nextPicked.start - beat) * frame.secPerBeat;
      if (lead < 0.22) {
        const k = 1 - lead / 0.22;
        tz += (nextPicked.z - 0.45 - tz) * k;
        ty += (y0 - ty) * k;
      }
    }
    pos.current.x = PICK_X;
    pos.current.y += (ty - pos.current.y) * (1 - Math.exp(-dt * 30));
    pos.current.z += (tz - pos.current.z) * (1 - Math.exp(-dt * 30));
    g.position.copy(pos.current);
    g.rotation.set(-Math.PI / 2 + 0.25, tilt, Math.PI / 2 + 0.2);
  });

  return (
    <group ref={ref}>
      <mesh userData={{ stl: 'pick' }} geometry={geo} material={mat} castShadow />
    </group>
  );
}
