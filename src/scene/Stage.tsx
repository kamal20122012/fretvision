// The 3D stage: lighting, camera presets that follow the hand along the neck, and all the scene parts.
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { FrameClock, frame } from './frame';
import { Guitar } from './Guitar';
import { Strings } from './Strings';
import { Hand } from './Hand';
import { Markers } from './Markers';
import { Pick } from './Pick';

export type CameraPreset = 'tab' | 'player' | 'front' | 'closeup';

export const CAMERA_PRESETS: Record<CameraPreset, { label: string; hint: string; offset: [number, number, number]; fov: number }> = {
  tab: { label: 'Tab view', hint: 'Headstock left, high E on top, like the tab below', offset: [0, 27, 15], fov: 38 },
  player: { label: 'Player', hint: 'Over your shoulder, how you see your own neck', offset: [3, 15, 24], fov: 40 },
  front: { label: 'Teacher', hint: 'Facing you, like a lesson video', offset: [0, 25, -16], fov: 38 },
  closeup: { label: 'Close-up', hint: 'Tight on the fingers', offset: [-2, 16.5, 13.5], fov: 36 },
};

export interface StageOptions {
  camera: CameraPreset;
  follow: boolean;
  ghostHand: boolean;
  showHand: boolean;
  fingerLabels: boolean;
  showPick: boolean;
  fretNumbers: boolean;
}

function CameraRig({ preset, follow }: { preset: CameraPreset; follow: boolean }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const transition = useRef(1);
  const lastX = useRef(frame.handX);

  useEffect(() => {
    transition.current = 0;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = CAMERA_PRESETS[preset].fov;
    cam.updateProjectionMatrix();
  }, [preset, camera]);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    const x = frame.handX + 2;
    if (follow) {
      const dx = x - lastX.current;
      c.target.x += dx;
      camera.position.x += dx;
    }
    lastX.current = x;

    if (transition.current < 1) {
      transition.current = Math.min(1, transition.current + dt / 0.8);
      const k = 1 - Math.pow(1 - transition.current, 3);
      const off = CAMERA_PRESETS[preset].offset;
      const tgt = new THREE.Vector3(follow ? x : c.target.x, -0.5, 0);
      c.target.lerp(tgt, k);
      camera.position.lerp(new THREE.Vector3(tgt.x + off[0], tgt.y + off[1], tgt.z + off[2]), k);
    }
    c.update();
  });

  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} minDistance={6} maxDistance={110} />;
}

/** Landing-page camera: a slow, unattended drift between the close-up and player angles, framing the hand off to
 * one side so text can sit beside it. No orbit controls, so the page still scrolls over the canvas. */
function CinematicCamera() {
  const { camera } = useThree();
  const target = useRef(new THREE.Vector3(frame.handX, -0.5, 0));
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = 34;
    cam.updateProjectionMatrix();
  }, [camera]);
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  useFrame((state, dt) => {
    const t = still ? 0 : state.clock.elapsedTime;
    const k = 0.5 - 0.5 * Math.cos((t / 22) * Math.PI * 2); // 0 → 1 → 0 over 22 s
    const off = new THREE.Vector3(16 + 6 * k, 19 + 4 * k, 22 + 6 * k);
    // Wide screens keep the hand to the right of the headline; tall ones centre it.
    const side = state.size.width / state.size.height < 1 ? -4 : -9;
    const want = new THREE.Vector3(frame.handX + side + 1.5 * Math.sin(t / 13), -2, 1);
    target.current.lerp(want, 1 - Math.exp(-dt * 1.5));
    camera.position.lerp(target.current.clone().add(off), 1 - Math.exp(-dt * 1.2));
    camera.lookAt(target.current);
  });
  return null;
}

function KeyLight() {
  const light = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    const l = light.current;
    if (!l) return;
    l.position.set(frame.handX - 8, 34, 16);
    l.target.position.set(frame.handX, 0, 0);
    l.target.updateMatrixWorld();
  });
  return (
    <directionalLight
      ref={light}
      intensity={2.4}
      color="#fff3e2"
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0004}
      shadow-normalBias={0.02}
      shadow-camera-left={-18}
      shadow-camera-right={18}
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

export function Stage({ options, cinematic = false }: { options: StageOptions; cinematic?: boolean }) {
  const off = CAMERA_PRESETS[options.camera].offset;
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ position: [frame.handX + off[0], off[1], off[2]], fov: 38, near: 0.5, far: 600 }}
    >
      <FrameClock />
      {import.meta.env.DEV && <StlExportHook />}
      {cinematic ? <CinematicCamera /> : <CameraRig preset={options.camera} follow={options.follow} />}
      <ambientLight intensity={0.35} />
      <hemisphereLight args={['#ffe9cf', '#1a1410', 0.6]} />
      <KeyLight />
      <directionalLight position={[20, 10, -30]} intensity={0.9} color="#9fc4ff" />
      <Environment resolution={256}>
        <Lightformer form="rect" intensity={2.2} position={[0, 12, 8]} scale={[40, 6, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#ffd4a3" position={[-20, 6, -10]} rotation-y={Math.PI / 3} scale={[20, 4, 1]} />
        <Lightformer form="ring" intensity={1.5} color="#9fc4ff" position={[30, 8, -6]} scale={8} />
      </Environment>

      <Guitar showFretNumbers={options.fretNumbers} />
      <Strings />
      <Markers />
      {options.showHand && <Hand ghost={options.ghostHand} showLabels={options.fingerLabels} />}
      {options.showPick && <Pick />}
    </Canvas>
  );
}
