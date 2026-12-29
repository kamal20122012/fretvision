import { readFileSync } from 'node:fs';
import { prepareSong } from '../src/engine/prepare';
import { computePose } from '../src/scene/pose';
import { newRig, stepRig, fingerOverlap, segDist } from '../src/scene/rig';
import { pressX, fretX } from '../src/engine/guitar';
const [file, bs, fa, fb] = process.argv.slice(2);
let raw: any; for (const l of readFileSync(file,'utf8').trim().split('\n')) { try { const m = JSON.parse(l); if (m.type==='result') raw = m.song; } catch {} }
const song = prepareSong(raw,'x'); const spb = 60/song.tempo; const rig = newRig(); const dt=1/60;
for (let t=0;;t+=dt){ const b=t/spb; const pose=computePose(song,b,spb,t); stepRig(rig,pose.fingers,(pressX(pose.handFret)+pressX(pose.handFret+3))/2,dt,0);
 if (b>=Number(bs)) { for (const f of [Number(fa),Number(fb)]) { const s=pose.fingers[f], p=s.placement as any, fp=rig.fingers[f];
   console.log(`f${f} fret ${p.fret} s${p.string} share ${p.share} contact x ${s.contact.x.toFixed(2)} z ${s.contact.z.toFixed(2)} fretwire ${fretX(p.fret).toFixed(2)} | K ${fp.K.x.toFixed(1)},${fp.K.y.toFixed(1)},${fp.K.z.toFixed(1)} P ${fp.P.x.toFixed(1)},${fp.P.y.toFixed(1)},${fp.P.z.toFixed(1)} D ${fp.D.x.toFixed(1)},${fp.D.y.toFixed(1)},${fp.D.z.toFixed(1)} T ${fp.T.x.toFixed(1)},${fp.T.y.toFixed(1)},${fp.T.z.toFixed(1)}`);}
   const A=rig.fingers[Number(fa)], B=rig.fingers[Number(fb)]; console.log('overlap', fingerOverlap(A,Number(fa),B,Number(fb)).toFixed(2)); break; } }
