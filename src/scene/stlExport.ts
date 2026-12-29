// Development tool: export the 3D scene as one binary STL per part, in millimetres, Z up, in assembled positions
// (import them together and they line up). Parts are meshes tagged with userData.stl, or inside a group tagged so.
// Skinned meshes (the hand) are exported as currently posed. Run from the browser console in dev:
//   await window.fretvisionExportStl()   → files land in ./exports/stl/ via the local API (server/index.ts).
import * as THREE from 'three';

const MM_PER_UNIT = 10; // scene units are centimetres

function partOf(o: THREE.Object3D): string | null {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (typeof p.userData.stl === 'string') return p.userData.stl;
  return null;
}

/** Binary STL of the given meshes, in world space, converted to Z-up millimetres. */
export function meshesToStl(meshes: THREE.Mesh[]): ArrayBuffer {
  let tris = 0;
  for (const m of meshes) {
    const g = m.geometry;
    tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  }
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const header = 'FretVision part, millimetres, Z up';
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, tris, true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), cb = new THREE.Vector3();
  let off = 84;
  const put = (v: THREE.Vector3) => {
    // Y-up (three.js) → Z-up (CAD/slicers): (x, y, z) → (x, -z, y)
    dv.setFloat32(off, v.x, true);
    dv.setFloat32(off + 4, -v.z, true);
    dv.setFloat32(off + 8, v.y, true);
    off += 12;
  };
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    const g = m.geometry;
    const idx = g.index;
    const count = idx ? idx.count : g.getAttribute('position').count;
    const flip = m.matrixWorld.determinant() < 0;
    for (let i = 0; i < count; i += 3) {
      const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
      // getVertexPosition applies skinning and morph targets (local space).
      for (const [v, k] of [[a, ia], [b, flip ? ic : ib], [c, flip ? ib : ic]] as const) {
        m.getVertexPosition(k, v).applyMatrix4(m.matrixWorld).multiplyScalar(MM_PER_UNIT);
      }
      cb.subVectors(c, b);
      ab.subVectors(a, b);
      cb.cross(ab).normalize();
      put(cb);
      put(a);
      put(b);
      put(c);
      dv.setUint16(off, 0, true);
      off += 2;
    }
  }
  return buf;
}

/** Group the scene's tagged meshes by part name. */
export function collectParts(scene: THREE.Object3D) {
  const parts = new Map<string, THREE.Mesh[]>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    const name = partOf(m);
    if (!name) return;
    if (!parts.has(name)) parts.set(name, []);
    parts.get(name)!.push(m);
  });
  return parts;
}

export async function exportParts(scene: THREE.Object3D) {
  const written: { part: string; triangles: number; bytes: number }[] = [];
  for (const [part, meshes] of collectParts(scene)) {
    const stl = meshesToStl(meshes);
    const res = await fetch(`/api/dev/stl/${encodeURIComponent(part)}`, { method: 'POST', body: stl });
    if (!res.ok) throw new Error(`${part}: ${res.status} ${await res.text()}`);
    written.push({ part, triangles: (stl.byteLength - 84) / 50, bytes: stl.byteLength });
  }
  return written;
}
