// The instrument: a dreadnought-style acoustic built from the same measurements the fingering uses,
// so a fingertip at pressX(fret) lands exactly behind that fret wire.
import { useMemo } from 'react';
import * as THREE from 'three';
import { Label } from './Label';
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

/** Maple: long fine grain with a few darker streaks, drawn once. */
function maple() {
  const W = 1024;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9c48c';
  g.fillRect(0, 0, W, H);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    const y = rnd() * H;
    const dark = rnd() < 0.2;
    g.strokeStyle = dark ? `rgba(140,84,34,${0.05 + rnd() * 0.12})` : `rgba(${rnd() < 0.5 ? '255,232,190' : '176,116,58'},${0.05 + rnd() * 0.12})`;
    g.lineWidth = 0.6 + rnd() * (dark ? 2.6 : 1.6);
    g.beginPath();
    const a = rnd() * 7;
    const wob = 1 + rnd() * 5;
    for (let x = 0; x <= W; x += 32) g.lineTo(x, y + Math.sin((x / W) * Math.PI * 2 + a) * wob);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 34, 1 / 7); // the geometry's uv is in cm
  t.anisotropy = 8;
  return t;
}
const grain = maple();

const wood = {
  board: new THREE.MeshStandardMaterial({ map: grain, roughness: 0.62, envMapIntensity: 0.5 }),
  neck: new THREE.MeshStandardMaterial({ map: grain, color: '#f0d2a4', roughness: 0.55, envMapIntensity: 0.5 }),
  top: new THREE.MeshStandardMaterial({ map: grain, color: '#fff1d8', roughness: 0.6, envMapIntensity: 0.5 }),
  sides: new THREE.MeshStandardMaterial({ map: grain, color: '#c98f55', roughness: 0.6, envMapIntensity: 0.5 }),
  bridge: new THREE.MeshStandardMaterial({ color: '#23262e', roughness: 0.6 }),
  bone: new THREE.MeshStandardMaterial({ color: '#f6f3ea', roughness: 0.45 }),
  fret: new THREE.MeshStandardMaterial({ color: '#e2e6ea', metalness: 1, roughness: 0.28 }),
  dot: new THREE.MeshStandardMaterial({ color: '#1d2130', roughness: 0.5 }),
  hole: new THREE.MeshBasicMaterial({ color: '#14161d' }),
  chrome: new THREE.MeshStandardMaterial({ color: '#d4d8dd', metalness: 1, roughness: 0.25 }),
};

/** Headstock outline: a narrow waist behind the nut, a gentle flare, a shallow crown. */
function headOutline(): [number, number][] {
  const half = new THREE.SplineCurve([[0, BOARD_HALF_NUT + 0.05], [-1.6, 2.2], [-4, 3.05], [-10, 3.35], [-16.4, 3.75], [-18.2, 3.1], [-18.9, 1.5], [-18.6, 0]].map(([x, z]) => new THREE.Vector2(x, z))).getPoints(60);
  const top = half.map((p) => [p.x, p.y] as [number, number]);
  return [...top, ...[...top].reverse().map(([x, z]) => [x, -z] as [number, number])];
}

export function Guitar({ showFretNumbers = true, body }: { showFretNumbers?: boolean; body: boolean }) {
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
    const head = extrudeXZ(headOutline(), 1.3, 0.12);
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
        <mesh key={n} position={[fretCenterX(n), 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} material={wood.dot}>
          <circleGeometry args={[0.36, 32]} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[fretCenterX(12), 0.003, s * 1.15]} rotation={[-Math.PI / 2, 0, 0]} material={wood.dot}>
          <circleGeometry args={[0.36, 32]} />
        </mesh>
      ))}
      {/* Side dots on the low-E edge (what the player glances at) */}
      {[...inlays, 12].map((n) => (
        <mesh key={`side${n}`} userData={{ stl: 'side-dots' }} position={[fretCenterX(n), -BOARD_T / 2, boardHalfWidth(fretCenterX(n)) + 0.01]} material={wood.dot}>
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
      <group position={[0, BODY_TOP, 0]} visible={body}>
        <mesh userData={{ stl: 'body-top' }} geometry={geos.top} material={wood.top} receiveShadow />
        <mesh userData={{ stl: 'body-back-and-sides' }} geometry={geos.sides} material={wood.sides} position={[0, -0.25, 0]} receiveShadow />
        {/* Soundhole + rosette */}
        <mesh position={[SOUNDHOLE_X, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} material={wood.hole}>
          <circleGeometry args={[4.3, 48]} />
        </mesh>
        {[4.75, 5.35].map((r, i) => (
          <mesh key={r} position={[SOUNDHOLE_X, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} material={wood.bridge}>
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
          <Label key={n} position={[fretCenterX(n), -BOARD_T - 0.55, boardHalfWidth(fretCenterX(n)) + 0.1]} center zIndexRange={[1, 0]}>
            <div className="fret-num">{n}</div>
          </Label>
        ))}
    </group>
  );
}
