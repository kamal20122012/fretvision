// Teaching overlays on the fretboard.
//
// Notes, by how soon they come:
//   now    a solid disc in the finger's colour with the finger number, where the fingertip presses
//   next   a hollow disc with the finger number and a thin countdown ring that closes exactly on the beat
//   later  a small faint dot (the note after next), so you can see where the hand is heading
// Open strings are marked at the nut ("0"). Plus the hand-position box, the shift target and technique callouts.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { FINGER_COLORS, boardHalfWidth, fretX, pressX, stringZ } from '../engine/guitar';
import { transport } from '../audio/transport';
import { frame } from './frame';
import { fingerPressX } from './choreo';
import type { Note } from '../types';

const MAX = 14;
const _dir = new THREE.Vector3();
const TECH_LABEL: Record<string, (n: Note) => string> = {
  hammer_on: () => 'Hammer-on',
  pull_off: () => 'Pull-off',
  slide_up: () => 'Slide ↑',
  slide_down: () => 'Slide ↓',
  bend: (n) => `Bend ${bendText(n.bend)}`,
  bend_release: (n) => `Bend ${bendText(n.bend)} & release`,
  prebend_release: (n) => `Pre-bend ${bendText(n.bend)}, release`,
  vibrato: () => 'Vibrato',
  palm_mute: () => 'Palm mute',
  harmonic: () => 'Harmonic',
  dead_note: () => 'Muted',
};
export function bendText(b: number) {
  if (b <= 0.6) return '¼';
  if (b <= 1.2) return '½';
  if (b <= 2.2) return 'full';
  return `${(b / 2).toFixed(1)}×`;
}

export const OPEN_X = -1.05; // where an open-string marker sits: just behind the nut

function markerX(n: Note) {
  return n.fret === 0 ? OPEN_X : fingerPressX(n.fret, n.finger);
}

/** A disc texture: solid (finger colour, dark number) or hollow (coloured outline and number). */
function discTexture(color: string, label: string, solid: boolean) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.beginPath();
  g.arc(S / 2, S / 2, S / 2 - 6, 0, Math.PI * 2);
  if (solid) {
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.stroke();
  } else {
    g.fillStyle = 'rgba(10,11,14,0.72)';
    g.fill();
    g.lineWidth = 9;
    g.strokeStyle = color;
    g.stroke();
  }
  g.fillStyle = solid ? '#0c0d10' : color;
  g.font = `800 ${S * 0.56}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, S / 2, S / 2 + S * 0.03);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A thin ring that is drawn only up to `progress` (0…1), clockwise from the top. */
function countdownMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: { progress: { value: 0 }, color: { value: new THREE.Color('#fff') }, opacity: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float progress; uniform vec3 color; uniform float opacity;
      void main(){
        vec2 p = vUv - 0.5;
        float a = atan(p.x, -p.y) / 6.2831853 + 0.5;
        if (a > progress) discard;
        gl_FragColor = vec4(color, opacity);
      }`,
  });
}

export function Markers({ lookahead = 2.5 }: { lookahead?: number }) {
  const discs = useRef<(THREE.Mesh | null)[]>([]);
  const arcs = useRef<(THREE.Mesh | null)[]>([]);
  const box = useRef<THREE.Mesh>(null);
  const target = useRef<THREE.Mesh>(null);
  const targetEdge = useRef<THREE.LineSegments>(null);
  const targetLabel = useRef<THREE.Group>(null);
  const targetEl = useRef<HTMLDivElement>(null);
  const callout = useRef<THREE.Group>(null);
  const calloutEl = useRef<HTMLDivElement>(null);

  const discGeo = useMemo(() => new THREE.PlaneGeometry(1.25, 1.25), []);
  const arcGeo = useMemo(() => new THREE.RingGeometry(0.8, 0.9, 64), []);
  const dotGeo = useMemo(() => new THREE.CircleGeometry(0.2, 24), []);
  // [finger][solid?]
  const tex = useMemo(
    () => [0, 1, 2, 3, 4].map((f) => [discTexture(FINGER_COLORS[f], String(f), false), discTexture(FINGER_COLORS[f], String(f), true)]),
    [],
  );
  const discMats = useMemo(
    () => Array.from({ length: MAX }, () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false })),
    [],
  );
  const arcMats = useMemo(() => Array.from({ length: MAX }, () => countdownMaterial()), []);
  const boxMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffd38a', transparent: true, opacity: 0.07, depthWrite: false }), []);
  const targetMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#4cc3ff', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }), []);
  const edgeGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), []);
  const edgeMat = useMemo(() => new THREE.LineBasicMaterial({ color: '#4cc3ff', transparent: true, opacity: 0, toneMapped: false }), []);

  useFrame(({ camera }) => {
    // Discs lie flat on the board but turn so their numbers read upright from wherever the camera is.
    camera.getWorldDirection(_dir);
    const yaw = Math.atan2(-_dir.x, -_dir.z);
    const song = transport.song;
    const pose = frame.pose;
    let used = 0;
    let calloutText = '';
    let calloutPos: THREE.Vector3 | null = null;

    if (song && pose) {
      const beat = frame.beat;
      const spb = frame.secPerBeat;
      // Which upcoming events are "next" and "later": the first two that start after now.
      let nextIdx = -1;
      let laterIdx = -1;
      const from = Math.max(0, (pose.event?.index ?? 0) - 3);
      for (let k = from; k < song.events.length; k++) {
        if (song.events[k].start > beat + 1e-4) {
          if (nextIdx < 0) nextIdx = k;
          else {
            laterIdx = k;
            break;
          }
        }
      }
      const place = (n: Note, kind: 'now' | 'next' | 'later', age: number, lead: number) => {
        if (used >= MAX) return;
        const i = used++;
        const d = discs.current[i];
        const a = arcs.current[i];
        if (!d || !a) return;
        const x = markerX(n);
        const z = stringZ(n.string, Math.max(0, x));
        const m = discMats[i];
        const am = arcMats[i];
        d.position.set(x, 0.03 + i * 0.001, z);
        a.position.set(x, 0.035, z);
        d.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
        a.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
        d.visible = true;
        a.visible = false;
        if (kind === 'now') {
          d.geometry = discGeo;
          m.map = tex[n.finger][1];
          m.color.set('#ffffff');
          m.opacity = 1;
          d.scale.setScalar(1 + Math.max(0, 0.25 - age) * 1.2);
          if (!calloutText && n.technique !== 'none' && TECH_LABEL[n.technique]) {
            calloutText = TECH_LABEL[n.technique](n);
            calloutPos = new THREE.Vector3(x, 0.4, z + 1.6);
          }
        } else if (kind === 'next') {
          d.geometry = discGeo;
          m.map = tex[n.finger][0];
          m.color.set('#ffffff');
          // Countdown over the last beat (at least 0.6 s): the ring closes as the note arrives.
          const win = Math.max(0.6, Math.min(1.6, spb * Math.max(1, song.pulse)));
          const k = Math.max(0, Math.min(1, 1 - lead / win));
          m.opacity = 0.55 + 0.45 * k;
          d.scale.setScalar(0.85 + 0.15 * k);
          a.visible = k > 0;
          am.uniforms.progress.value = k;
          am.uniforms.color.value.set(FINGER_COLORS[n.finger]);
          am.uniforms.opacity.value = 0.95;
        } else {
          d.geometry = dotGeo;
          m.map = null;
          m.color.set(FINGER_COLORS[n.finger]);
          m.opacity = 0.45;
          d.scale.setScalar(1);
        }
        // The next and later spots are usually under a hovering finger: draw them over the hand, like an x-ray.
        const over = kind !== 'now';
        if (m.depthTest === over) {
          m.depthTest = !over;
          m.needsUpdate = true;
        }
        am.depthTest = false;
        d.renderOrder = over ? 20 : 5;
        a.renderOrder = 21;
        m.needsUpdate = true;
      };

      // A fretted note only rings while its finger still holds it: once the finger has moved on, drop its marker
      // (otherwise a long bass note shows the finger's number where that finger no longer is).
      const stillHeld = (n: Note) => {
        if (n.fret <= 0 || n.finger <= 0) return true;
        const fs = pose.fingers[n.finger];
        const p = fs?.placement;
        if (!fs || !p) return true;
        const onIt = p.fret === n.fret && n.string >= p.coverFrom && n.string <= p.string;
        return onIt && (fs.pressing || fs.phase === 'land' || fs.phase === 'press');
      };
      // Sounding notes (still ringing from earlier events too).
      for (let k = Math.max(0, (pose.event?.index ?? 0) - 6); k < song.events.length; k++) {
        const ev = song.events[k];
        if (ev.start > beat) break;
        for (const n of ev.notes) if (beat >= n.start && beat < n.start + n.duration && stillHeld(n)) place(n, 'now', (beat - n.start) * spb, 0);
      }
      if (nextIdx >= 0) {
        const ev = song.events[nextIdx];
        const lead = (ev.start - beat) * spb;
        if (ev.start - beat <= lookahead * Math.max(1, song.pulse)) for (const n of ev.notes) place(n, 'next', 0, lead);
      }
      if (laterIdx >= 0 && song.events[laterIdx].start - beat <= lookahead * Math.max(1, song.pulse)) {
        for (const n of song.events[laterIdx].notes) place(n, 'later', 0, 0);
      }

      // Hand position box: the four frets under the hand.
      if (box.current) {
        const b = pose.baseFret;
        const x0 = b <= 1 ? 0 : fretX(b - 1);
        const x1 = fretX(Math.min(b + 3, 20));
        const tx = (x0 + x1) / 2;
        const w = x1 - x0;
        box.current.position.x += (tx - box.current.position.x) * 0.18;
        box.current.scale.x += (w - box.current.scale.x) * 0.18;
        box.current.scale.z = boardHalfWidth(tx) * 2;
      }

      // Upcoming position shift: show the destination about a beat and a half ahead.
      let shown = 0;
      if (target.current && targetEdge.current) {
        const sh = song.shifts.find((s) => s.at > beat + 1e-4);
        const ahead = Math.max(1, song.pulse * 1.5);
        const lead = sh ? sh.at - beat : Infinity;
        if (sh && lead <= ahead) {
          shown = 1 - Math.max(0, lead - ahead * 0.35) / (ahead * 0.65);
          const x0 = sh.to <= 1 ? 0 : fretX(sh.to - 1);
          const x1 = fretX(Math.min(sh.to + 3, 20));
          const cx = (x0 + x1) / 2;
          for (const m of [target.current, targetEdge.current]) {
            m.position.set(cx, 0.012, 0);
            m.scale.set(x1 - x0, boardHalfWidth(cx) * 2, 1);
          }
          if (targetLabel.current && targetEl.current) {
            targetLabel.current.position.set(cx, 0.4, -boardHalfWidth(cx) - 1.1);
            targetEl.current.textContent = `Shift to fret ${sh.to}`;
          }
        }
        targetMat.opacity = 0.16 * shown;
        edgeMat.opacity = 0.9 * shown;
        target.current.visible = targetEdge.current.visible = shown > 0.01;
      }
      if (targetEl.current) targetEl.current.style.display = shown > 0.2 ? 'block' : 'none';
    }

    for (let i = used; i < MAX; i++) {
      const d = discs.current[i];
      if (d) d.visible = false;
      const a = arcs.current[i];
      if (a) a.visible = false;
    }

    if (callout.current && calloutEl.current) {
      callout.current.visible = !!calloutText;
      if (calloutPos) callout.current.position.copy(calloutPos);
      calloutEl.current.textContent = calloutText;
      calloutEl.current.style.display = calloutText ? 'block' : 'none';
    }
  });

  return (
    <group>
      <mesh ref={target} rotation={[-Math.PI / 2, 0, 0]} material={targetMat} visible={false}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      <lineSegments ref={targetEdge} geometry={edgeGeo} material={edgeMat} rotation={[-Math.PI / 2, 0, 0]} visible={false} />
      <group ref={targetLabel}>
        <Html center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
          <div ref={targetEl} className="shift-callout" style={{ display: 'none' }} />
        </Html>
      </group>
      <mesh ref={box} position={[pressX(5), 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]} material={boxMat} scale={[1, 1, 1]}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      {Array.from({ length: MAX }, (_, i) => (
        <group key={i}>
          {/* Discs are drawn above the strings so they stay readable under the fingers. */}
          <mesh ref={(m) => (discs.current[i] = m)} geometry={discGeo} material={discMats[i]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5} visible={false} />
          <mesh ref={(m) => (arcs.current[i] = m)} geometry={arcGeo} material={arcMats[i]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={6} visible={false} />
        </group>
      ))}
      <group ref={callout} visible={false}>
        <Html center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
          <div ref={calloutEl} className="tech-callout" />
        </Html>
      </group>
    </group>
  );
}
