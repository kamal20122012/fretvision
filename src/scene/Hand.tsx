// The fretting hand, drawn from the anatomical rig in rig.ts, as if the ink of the page had grown fingers: a rigid palm with the knuckles fixed in it,
// fixed-length finger bones with real joint limits, and a thumb behind the neck (over the top during bends).
// Fingertip positions come from the choreography (choreo.ts), so every press lands exactly on the beat.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { pressX, stringZ } from '../engine/guitar';
import { frame } from './frame';
import { FINGERS, newRig, stepRig } from './rig';
import { seam } from './seam';
import { createHandMesh, poseHand } from './handMesh';
import type { FingerState } from './choreo';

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

/** The colour of the ink: the hand, and whatever is sounding. */
export const INK = '#2438e0';

/** A white numeral, painted on the back of the fingertip. */
function numeral(f: number) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.font = "600 104px 'Archivo Variable', sans-serif";
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(f), S / 2, S / 2 + 7);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function Hand({ ghost, numbers }: { ghost: boolean; numbers: boolean }) {
  const press = useMemo(() => ({ value: [0, 0, 0, 0, 0] }), []);
  const skin = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: INK, roughness: 0.58, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.55 });
    // Pressing whitens a fingertip: the ink pales towards the pad for as long as the finger holds the string.
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPress = press;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aTip;\nuniform float uPress[5];\nvarying float vPress;\nvarying float vArm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvArm = position.y;\nint tipF = int(floor(aTip));\nvPress = tipF > 0 ? fract(aTip) * uPress[tipF] : 0.0;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vPress;\nvarying float vArm;')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = mix(vec3(0.984, 0.984, 0.976), gl_FragColor.rgb, smoothstep(-29.0, -20.0, vArm));') // the arm fades into the paper
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.70, 1.0), vPress * 0.85);');
    };
    return m;
  }, [press]);
  const marks = useMemo(() => [0, 1, 2, 3, 4].map((f) => new THREE.MeshBasicMaterial({ map: numeral(f), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, toneMapped: false })), []);

  // One continuous skinned skin over the rig's bones (bone lengths and radii are the rig's own).
  const hand = useMemo(() => createHandMesh(skin), [skin]);
  const markGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);

  const rig = useRef(newRig());
  const bendThumb = useRef(0);
  const nailRefs = useRef<(THREE.Mesh | null)[]>([]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    // Only the see-through mode is drawn as transparent: a solid hand must sort and occlude like any solid object.
    if (skin.transparent !== ghost) {
      skin.transparent = ghost;
      skin.needsUpdate = true;
    }
    skin.opacity = ghost ? 0.42 : 1;
    skin.depthWrite = !ghost;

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

      const down = fs[f].pressing ? 1 : 0;
      press.value[f] += (down - press.value[f]) * (1 - Math.exp(-dt * (down ? 40 : 12)));

      // The finger's number, on the back of its last bone, above the pad and the discs, reading upright from the page's side.
      const mark = nailRefs.current[f];
      if (mark) {
        const r3 = FINGERS[f].R[2];
        const bone = v().subVectors(fp.T, fp.D).normalize();
        const back = v().copy(fp.u).multiplyScalar(Math.sin(fp.phi)).addScaledVector(fp.n, -Math.cos(fp.phi)).normalize();
        mark.position.copy(fp.T).addScaledVector(bone, -1.5).addScaledVector(back, r3 * 0.95);
        const up = bone.multiplyScalar(-1);
        mark.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v().crossVectors(up, back), up, back));
        if (seam.layout.vertical && seam.layout.joined) mark.rotateZ(Math.PI / 2);
        mark.scale.setScalar(r3 * 1.7);
      }
    }
  });

  return (
    <group>
      {numbers && [1, 2, 3, 4].map((f) => <mesh key={f} ref={(m) => void (nailRefs.current[f] = m)} geometry={markGeo} material={marks[f]} renderOrder={3} />)}
      <primitive object={hand.mesh} userData={{ stl: 'hand' }} />
      {hand.bones.map((b, i) => (
        <primitive key={i} object={b} />
      ))}
    </group>
  );
}
