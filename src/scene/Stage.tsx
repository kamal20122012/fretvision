// The guitar and the hand, and the two ways of looking at them. Joined: the camera is solved so the strings meet the
// lines of the page (seam.ts). Free: the usual lesson-video angles, which can be turned by hand.
import { useCallback, useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { FrameClock, frame } from './frame';
import { awake, wake } from './awake';
import { seam, solveView, type View } from './seam';
import { Guitar } from './Guitar';
import { Strings } from './Strings';
import { Hand } from './Hand';
import { Pick } from './Pick';

export type CameraPreset = 'page' | 'player' | 'front' | 'closeup' | 'whole';

export const CAMERA_PRESETS: Record<CameraPreset, { label: string; hint: string; offset: [number, number, number]; fov: number; at?: number }> = {
  page: { label: 'Page', hint: 'The lines of the page run into the strings', offset: [0, 27, 15], fov: 38 },
  player: { label: 'Your eyes', hint: 'Over your shoulder, how you see your own neck', offset: [3, 15, 24], fov: 34 },
  front: { label: 'Teacher', hint: 'Like a teacher sitting opposite', offset: [0, 25, -16], fov: 34 },
  closeup: { label: 'Close up', hint: 'Tight on the fingers', offset: [-2, 15, 13.5], fov: 30 },
  whole: { label: 'Whole guitar', hint: 'Step back and see where on the neck you are', offset: [4, 58, 46], fov: 29, at: 29 },
};

export interface StageOptions {
  camera: CameraPreset;
  ghostHand: boolean;
  showHand: boolean;
  fingerNumbers: boolean;
  showPick: boolean;
  fretNumbers: boolean;
}

const newView = (): View => ({ pos: new THREE.Vector3(), target: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), fov: 11 });

/** Where along the neck the page's camera is centred. It holds still while the hand works, and moves for real shifts. */
function useCentre() {
  const at = useRef(frame.handX);
  const goal = useRef(frame.handX);
  return (dt: number, snap: boolean) => {
    if (snap || Math.abs(frame.handX - goal.current) > 2.6) goal.current = frame.handX;
    at.current = snap ? goal.current : at.current + (goal.current - at.current) * (1 - Math.exp(-dt * 4));
    return at.current;
  };
}

function CameraRig({ preset }: { preset: CameraPreset }) {
  const joined = preset === 'page';
  const controls = useRef<OrbitControlsImpl>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const centre = useCentre();
  const blend = useRef(1);
  const from = useRef(newView());
  const now = useRef(newView());
  const want = useRef(newView());
  const lastX = useRef(frame.handX);
  const first = useRef(true);
  seam.camera = camera;

  useEffect(() => {
    if (first.current) return;
    const f = from.current;
    f.pos.copy(camera.position);
    f.target.copy(now.current.target);
    f.up.copy(camera.up);
    f.fov = camera.fov;
    blend.current = 0;
    lastX.current = frame.handX;
  }, [preset, camera]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    seam.size = state.size;
    const w = want.current;
    const c = controls.current;
    const x = centre(dt, first.current);
    if (first.current && !joined) blend.current = 0.999;
    first.current = false;
    if (joined) solveView(x, w);
    else {
      const p = CAMERA_PRESETS[preset];
      w.target.set(p.at ?? frame.handX + 2, -0.5, 0);
      w.pos.set(p.offset[0], p.offset[1], p.offset[2]).add(w.target);
      w.up.set(0, 1, 0);
      w.fov = p.fov;
    }
    const n = now.current;
    if (blend.current < 1) {
      blend.current = Math.min(1, blend.current + dt / 0.9);
      const t = blend.current;
      const k = t * t * (3 - 2 * t);
      n.pos.lerpVectors(from.current.pos, w.pos, k);
      n.target.lerpVectors(from.current.target, w.target, k);
      n.up.lerpVectors(from.current.up, w.up, k).normalize();
      n.fov = from.current.fov + (w.fov - from.current.fov) * k;
    } else if (joined) {
      n.pos.copy(w.pos);
      n.target.copy(w.target);
      n.up.copy(w.up);
      n.fov = w.fov;
    } else if (c) {
      // The learner may have turned the view: only follow the hand along the neck.
      const dx = CAMERA_PRESETS[preset].at === undefined ? frame.handX - lastX.current : 0;
      c.target.x += dx;
      camera.position.x += dx;
      n.target.copy(c.target);
      c.update();
    }
    lastX.current = frame.handX;
    if (blend.current < 1 || joined || !c) {
      camera.position.copy(n.pos);
      camera.up.copy(n.up);
      camera.lookAt(n.target);
      c?.target.copy(n.target);
    }
    if (camera.fov !== n.fov) {
      camera.fov = n.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }, -5);

  return joined ? null : <OrbitControls ref={controls} enableDamping={false} onChange={() => wake(300)} onStart={() => wake()} minDistance={8} maxDistance={110} />;
}

/** Draws only while something moves (awake.ts), and with fewer pixels on a computer that can't keep up. */
function Pace() {
  const invalidate = useThree((s) => s.invalidate);
  const setDpr = useThree((s) => s.setDpr);
  const size = useThree((s) => s.size);
  const scale = useRef(1);
  const best = useCallback(() => Math.min(window.devicePixelRatio, 2, Math.sqrt(MOST_PIXELS / Math.max(1, size.width * size.height))), [size]);
  useEffect(() => {
    setDpr(Math.max(1, best() * scale.current));
    wake();
  }, [best, setDpr]);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let gaps: number[] = [];
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (!awake()) return void ((last = 0), (gaps = []));
      invalidate();
      if (last) gaps.push(t - last);
      last = t;
      if (gaps.length < 60) return;
      // Slower than 25 frames a second for two seconds. (A steady 30 is a browser saving battery: fewer pixels won't help.)
      const typical = gaps.sort((a, b) => a - b)[30];
      gaps = [];
      if (typical > 40 && best() * scale.current > 1) {
        scale.current *= 0.8;
        setDpr(Math.max(1, best() * scale.current));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [invalidate, setDpr, best]);
  return null;
}
const MOST_PIXELS = 3.6e6;

/** One lamp, low and to the left, so every finger throws its shadow along the board. */
function Lamp() {
  const light = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    const l = light.current;
    if (!l) return;
    l.position.set(frame.handX - 22, 24, -4);
    l.target.position.set(frame.handX, 0, 0);
    l.target.updateMatrixWorld();
  });
  return (
    <directionalLight
      ref={light}
      intensity={3.3}
      color="#fff6ea"
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0004}
      shadow-normalBias={0.02}
      shadow-radius={5}
      shadow-camera-left={-20}
      shadow-camera-right={20}
      shadow-camera-top={18}
      shadow-camera-bottom={-18}
      shadow-camera-near={1}
      shadow-camera-far={90}
    />
  );
}

/** Dev only: exposes window.fretvisionExportStl() (see stlExport.ts). */
function StlExportHook() {
  const scene = useThree((st) => st.scene);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { fretvisionExportStl?: () => Promise<unknown> };
    w.fretvisionExportStl = () => import('./stlExport').then((m) => m.exportParts(scene));
    return () => {
      delete w.fretvisionExportStl;
    };
  }, [scene]);
  return null;
}

export function Stage({ options }: { options: StageOptions }) {
  const joined = options.camera === 'page';
  useEffect(() => wake(), [options]);
  return (
    <Canvas shadows frameloop="demand" gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }} camera={{ position: [20, 80, 45], fov: 11, near: 1, far: 700 }} resize={{ debounce: 0, scroll: false }}>
      <Pace />
      <FrameClock />
      {import.meta.env.DEV && <StlExportHook />}
      <CameraRig preset={options.camera} />
      <hemisphereLight args={['#ffffff', '#aab2d6', 0.7]} />
      <Lamp />
      <directionalLight position={[30, 14, -26]} intensity={0.8} color="#dfe6ff" />
      <directionalLight position={[-6, 6, 30]} intensity={0.9} color="#fff3e2" />
      <Environment resolution={256}>
        <Lightformer form="rect" intensity={2.4} position={[0, 14, 6]} scale={[60, 5, 1]} />
        <Lightformer form="rect" intensity={1} position={[-20, 6, -10]} rotation-y={Math.PI / 3} scale={[20, 6, 1]} />
      </Environment>
      <Guitar showFretNumbers={options.fretNumbers} body={!joined} />
      <Strings />
      {options.showHand && <Hand ghost={options.ghostHand} numbers={options.fingerNumbers} />}
      {options.showPick && !joined && <Pick />}
    </Canvas>
  );
}
