// The fretting hand, drawn from the anatomical rig in rig.ts: a rigid palm with the knuckles fixed in it,
// fixed-length finger bones with real joint limits, and a thumb behind the neck (over the top during bends).
// Fingertip positions come from the choreography (choreo.ts), so every press lands exactly on the beat.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { FINGER_COLORS, pressX, stringZ } from '../engine/guitar';
import { frame } from './frame';
import { FINGERS, newRig, stepRig } from './rig';
import { createHandMesh, poseHand } from './handMesh';
import type { FingerState } from './choreo';

const Y = new THREE.Vector3(0, 1, 0);
const v = () => new THREE.Vector3();

function idleFingers(x: number): FingerState[] {
  const out: FingerState[] = [null as unknown as FingerState];
  for (let f = 1; f <= 4; f++) {
    const px = pressX(5 + f - 1) - 0.2;
    out.push({ contact: v().set(px, 1.7, stringZ(2.3, px)), pressing: false, flat: false, weight: 0.15, relax: 1, string: 0, phase: 'rest', placement: null });
  }
  void x;
  return out;
}

export interface HandProps {
  ghost: boolean;
  showLabels: boolean;
}

export function Hand({ ghost, showLabels }: HandProps) {
  const skin = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#d99a78',
        roughness: 0.55,
        sheen: 1,
        sheenColor: new THREE.Color('#ffb59a'),
        sheenRoughness: 0.5,
        clearcoat: 0.08,
        clearcoatRoughness: 0.7,
        transparent: false,
        opacity: 1,
      }),
    [],
  );
  const nails = useMemo(
    () =>
      [0, 1, 2, 3, 4].map(
        (f) =>
          new THREE.MeshPhysicalMaterial({
            color: FINGER_COLORS[f],
            emissive: new THREE.Color(FINGER_COLORS[f]),
            emissiveIntensity: 0.35,
            roughness: 0.25,
            clearcoat: 1,
            transparent: true,
          }),
      ),
    [],
  );

  // One continuous skinned skin over the rig's bones (bone lengths and radii are the rig's own).
  const hand = useMemo(() => createHandMesh(skin), [skin]);
  const nailGeo = useMemo(() => new THREE.SphereGeometry(1, 20, 12), []);

  const rig = useRef(newRig());
  const bendThumb = useRef(0);
  const nailRefs = useRef<(THREE.Mesh | null)[]>([]);
  const labelRefs = useRef<(THREE.Group | null)[]>([]);
  const labelEls = useRef<(HTMLDivElement | null)[]>([]);
  const forearm = useRef<THREE.Mesh>(null);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    // Only the see-through mode is drawn as transparent: a solid hand must sort and occlude like any solid object.
    if (skin.transparent !== ghost) {
      skin.transparent = ghost;
      skin.needsUpdate = true;
    }
    skin.opacity = ghost ? 0.42 : 1;
    skin.depthWrite = !ghost;
    nails.forEach((n) => (n.opacity = ghost ? 0.6 : 1));

    const pose = frame.pose;
    const fs = pose?.fingers ?? idleFingers(frame.handX);

    // Thumb hooks over the neck while a bend is held (more leverage), otherwise sits behind it.
    const bending = fs.some((s, f) => f > 0 && s.pressing && s.placement && (s.placement.support || s.placement.notes.some((n) => n.bend > 0)));
    bendThumb.current += ((bending ? 1 : 0) - bendThumb.current) * (1 - Math.exp(-dt * 7));

    const R = rig.current;
    stepRig(R, fs, frame.handX, dt, bendThumb.current);
    const fr = R.frame;

    poseHand(hand.bones, fr, R.fingers, R.thumb);
    for (let f = 1; f <= 4; f++) {
      const fp = R.fingers[f];

      // Nail on the back of the fingertip (the side away from the flexion direction).
      const nail = nailRefs.current[f];
      const r3 = FINGERS[f].R[2];
      if (nail) {
        const bone = v().subVectors(fp.T, fp.D).normalize();
        const back = v().copy(fp.n).multiplyScalar(-1);
        const c = Math.cos(fp.phi);
        const s = Math.sin(fp.phi);
        // Perpendicular to the distal bone, in the finger plane, on the dorsal side.
        back.copy(fp.u).multiplyScalar(s).addScaledVector(fp.n, -c).normalize();
        nail.position.copy(fp.T).addScaledVector(bone, -0.55).addScaledVector(back, r3 * 0.78);
        nail.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v().crossVectors(bone, back), bone, back));
        nail.scale.set(r3 * 0.62, r3 * 0.85, r3 * 0.16);
      }
      const label = labelRefs.current[f];
      if (label) {
        label.position.copy(fp.D).add(v().set(0, 1.6, 0));
        const el = labelEls.current[f];
        const st = fs[f];
        if (el) el.style.opacity = st.pressing || st.phase === 'land' || st.phase === 'hover' ? '1' : '0.35';
      }
    }

    const W = R.wrist;
    if (forearm.current) {
      const elbow = v().copy(W).addScaledVector(fr.f, -15).addScaledVector(fr.n, -3).add(v().set(4, -2, 0));
      forearm.current.position.copy(W).lerp(elbow, 0.5);
      forearm.current.quaternion.setFromUnitVectors(Y, v().subVectors(elbow, W).normalize());
    }

  });

  return (
    <group>
      {[1, 2, 3, 4].map((f) => (
        <group key={f}>
          <mesh userData={{ stl: 'fingernails' }} ref={(m) => (nailRefs.current[f] = m)} geometry={nailGeo} material={nails[f]} />
          {showLabels && (
            <group ref={(g) => (labelRefs.current[f] = g)}>
              <Html center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
                <div
                  ref={(el) => {
                    labelEls.current[f] = el;
                  }}
                  className="finger-label"
                  style={{ background: FINGER_COLORS[f] }}
                >
                  {f}
                </div>
              </Html>
            </group>
          )}
        </group>
      ))}
      <primitive object={hand.mesh} userData={{ stl: 'hand' }} />
      {hand.bones.map((b, i) => (
        <primitive key={i} object={b} />
      ))}
      <mesh userData={{ stl: 'forearm' }} ref={forearm} material={skin} castShadow>
        <capsuleGeometry args={[2.4, 15, 8, 20]} />
      </mesh>
    </group>
  );
}
