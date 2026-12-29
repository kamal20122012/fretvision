// The instrument: a dreadnought-style acoustic built from the same measurements the fingering uses,
// so a fingertip at pressX(fret) lands exactly behind that fret wire.
import { useMemo } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import {
  BOARD_HALF_END,
  BOARD_HALF_NUT,
  NECK_DEPTH,
  NUM_FRETS,
  SCALE,
  boardHalfWidth,
  stringY,
  BOARD_END,
  fretCenterX,
  fretX,
  stringZ,
} from '../engine/guitar';

export const BOARD_T = 0.55; // fretboard thickness
export const BODY_TOP = -0.95;
export const BODY_START = fretX(14) - 1.5;
export const SOUNDHOLE_X = BOARD_END + 5.2;
export const PICK_X = SOUNDHOLE_X + 2.6;
export const SADDLE_X = SCALE;

export { stringY, BOARD_END };

function extrudeXZ(points: [number, number][], depth: number, bevel = 0, curveSegments = 12) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments,
  });
  geo.rotateX(Math.PI / 2); // shape y -> z, extrusion -> -y
  return geo;
}

function bodyOutline(): [number, number][] {
  // Half-width profile along the body (x from BODY_START to the tail).
  const len = 51;
  const prof: [number, number][] = [
    [0, 4.2],
    [0.06, 10.5],
    [0.16, 13.6],
    [0.28, 13.9],
    [0.42, 12.2],
    [0.52, 12.6],
    [0.66, 17.6],
    [0.8, 19.6],
    [0.92, 16.4],
    [0.985, 8.5],
    [1, 0],
  ];
  const curve = new THREE.SplineCurve(prof.map(([t, w]) => new THREE.Vector2(BODY_START + t * len, w)));
  const top = curve.getPoints(80).map((p) => [p.x, p.y] as [number, number]);
  const bottom = [...top].reverse().map(([x, z]) => [x, -z] as [number, number]);
  return [[BODY_START, 0], ...top, ...bottom];
}

const wood = {
  board: new THREE.MeshStandardMaterial({ color: '#2a1810', roughness: 0.78 }),
  neck: new THREE.MeshPhysicalMaterial({ color: '#7a4424', roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.35 }),
  top: new THREE.MeshPhysicalMaterial({ color: '#d7a865', roughness: 0.34, clearcoat: 0.9, clearcoatRoughness: 0.18 }),
  sides: new THREE.MeshPhysicalMaterial({ color: '#5a2c16', roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.25 }),
  bridge: new THREE.MeshStandardMaterial({ color: '#1d110b', roughness: 0.55 }),
  bone: new THREE.MeshStandardMaterial({ color: '#efe7d4', roughness: 0.4 }),
  fret: new THREE.MeshStandardMaterial({ color: '#d9dde2', metalness: 1, roughness: 0.22 }),
  pearl: new THREE.MeshPhysicalMaterial({ color: '#f3efe6', roughness: 0.2, iridescence: 0.8, iridescenceIOR: 1.6, sheen: 0.5 }),
  hole: new THREE.MeshBasicMaterial({ color: '#070504' }),
  binding: new THREE.MeshStandardMaterial({ color: '#f0e8d8', roughness: 0.5 }),
  chrome: new THREE.MeshStandardMaterial({ color: '#c8ccd2', metalness: 1, roughness: 0.18 }),
};

export function Guitar({ showFretNumbers = true }: { showFretNumbers?: boolean }) {
  const geos = useMemo(() => {
    const board = extrudeXZ(
      [
        [-0.05, -BOARD_HALF_NUT],
        [BOARD_END, -BOARD_HALF_END - 0.05],
        [BOARD_END, BOARD_HALF_END + 0.05],
        [-0.05, BOARD_HALF_NUT],
      ],
      BOARD_T,
    );
    const neck = extrudeXZ(
      [
        [-0.6, -BOARD_HALF_NUT + 0.25],
        [BODY_START + 3, -BOARD_HALF_END + 0.1],
        [BODY_START + 3, BOARD_HALF_END - 0.1],
        [-0.6, BOARD_HALF_NUT - 0.25],
      ],
      NECK_DEPTH - BOARD_T - 0.35,
      0.32,
    );
    const outline = bodyOutline();
    const top = extrudeXZ(outline, 0.25, 0, 4);
    const sides = extrudeXZ(outline, 10, 0.15, 4);
    const head = extrudeXZ(
      [
        [0, -BOARD_HALF_NUT - 0.1],
        [-3, -3.4],
        [-17.5, -3.9],
        [-19, -2.6],
        [-19, 2.6],
        [-17.5, 3.9],
        [-3, 3.4],
        [0, BOARD_HALF_NUT + 0.1],
      ],
      1.4,
      0.12,
    );
    return { board, neck, top, sides, head };
  }, []);

  const frets = useMemo(() => Array.from({ length: NUM_FRETS }, (_, i) => i + 1), []);
  const inlays = [3, 5, 7, 9, 15, 17, 19];

  return (
    <group>
      {/* Fretboard + neck */}
      <mesh userData={{ stl: 'fretboard' }} geometry={geos.board} material={wood.board} receiveShadow castShadow />
      <mesh userData={{ stl: 'neck' }} geometry={geos.neck} material={wood.neck} position={[0, -BOARD_T - 0.32, 0]} castShadow receiveShadow />

      {/* Nut */}
      <mesh userData={{ stl: 'nut' }} position={[-0.35, 0.05, 0]} material={wood.bone} castShadow>
        <boxGeometry args={[0.6, 0.62, BOARD_HALF_NUT * 2]} />
      </mesh>

      {/* Frets */}
      {frets.map((n) => {
        const half = boardHalfWidth(fretX(n));
        return (
          <mesh key={n} userData={{ stl: 'frets' }} position={[fretX(n), 0.02, 0]} rotation={[Math.PI / 2, 0, 0]} material={wood.fret} castShadow receiveShadow>
            <cylinderGeometry args={[0.11, 0.11, half * 2, 10]} />
          </mesh>
        );
      })}

      {/* Inlays */}
      {inlays.map((n) => (
        <mesh key={n} position={[fretCenterX(n), 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} material={wood.pearl}>
          <circleGeometry args={[0.36, 32]} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[fretCenterX(12), 0.003, s * 1.15]} rotation={[-Math.PI / 2, 0, 0]} material={wood.pearl}>
          <circleGeometry args={[0.36, 32]} />
        </mesh>
      ))}
      {/* Side dots on the low-E edge (what the player glances at) */}
      {[...inlays, 12].map((n) => (
        <mesh key={`side${n}`} userData={{ stl: 'side-dots' }} position={[fretCenterX(n), -BOARD_T / 2, boardHalfWidth(fretCenterX(n)) + 0.01]} material={wood.bone}>
          <sphereGeometry args={[0.11, 12, 12]} />
        </mesh>
      ))}

      {/* Headstock, tilted back */}
      <group rotation={[0, 0, 0.22]} position={[-0.6, 0.0, 0]}>
        <mesh userData={{ stl: 'headstock' }} geometry={geos.head} material={wood.neck} position={[0, -0.2, 0]} castShadow receiveShadow />
        {[0, 1, 2].map((i) => (
          <group key={i} userData={{ stl: 'tuners' }}>
            {[-1, 1].map((side) => (
              <group key={side} position={[-6 - i * 4.4, -0.8, side * 3.6]}>
                <mesh material={wood.chrome} position={[0, 0.9, -side * 0.9]}>
                  <cylinderGeometry args={[0.28, 0.32, 1.4, 16]} />
                </mesh>
                <mesh material={wood.chrome} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, side * 1.2]}>
                  <cylinderGeometry args={[0.18, 0.18, 2.2, 10]} />
                </mesh>
                <mesh material={wood.bone} position={[0, 0, side * 2.6]} scale={[1.3, 0.45, 0.9]}>
                  <sphereGeometry args={[0.85, 20, 16]} />
                </mesh>
              </group>
            ))}
          </group>
        ))}
      </group>

      {/* Body */}
      <group position={[0, BODY_TOP, 0]}>
        <mesh userData={{ stl: 'body-top' }} geometry={geos.top} material={wood.top} receiveShadow />
        <mesh userData={{ stl: 'body-back-and-sides' }} geometry={geos.sides} material={wood.sides} position={[0, -0.25, 0]} receiveShadow />
        {/* Soundhole + rosette */}
        <mesh position={[SOUNDHOLE_X, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} material={wood.hole}>
          <circleGeometry args={[4.3, 48]} />
        </mesh>
        {[4.75, 5.35].map((r, i) => (
          <mesh key={r} position={[SOUNDHOLE_X, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} material={i ? wood.binding : wood.bridge}>
            <ringGeometry args={[r, r + (i ? 0.12 : 0.35), 64]} />
          </mesh>
        ))}
        {/* Bridge + saddle + pins */}
        <mesh userData={{ stl: 'bridge' }} position={[SADDLE_X + 0.9, 0.45, 0]} material={wood.bridge} castShadow receiveShadow>
          <boxGeometry args={[3, 0.9, 15]} />
        </mesh>
        <mesh userData={{ stl: 'saddle' }} position={[SADDLE_X, 1.05, 0]} material={wood.bone} castShadow>
          <boxGeometry args={[0.28, 0.5, 7.4]} />
        </mesh>
        {[1, 2, 3, 4, 5, 6].map((s) => (
          <mesh key={s} userData={{ stl: 'bridge-pins' }} position={[SADDLE_X + 1.6, 0.95, stringZ(s, SCALE) * 1.05]} material={wood.bone}>
            <sphereGeometry args={[0.22, 14, 10]} />
          </mesh>
        ))}
      </group>

      {showFretNumbers &&
        [1, 3, 5, 7, 9, 12, 15, 17, 19].map((n) => (
          <Html key={n} position={[fretCenterX(n), -0.2, boardHalfWidth(fretCenterX(n)) + 1.3]} center zIndexRange={[1, 0]}>
            <div className="fret-num">{n}</div>
          </Html>
        ))}
    </group>
  );
}
