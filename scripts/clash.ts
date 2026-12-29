import { readFileSync } from 'node:fs';
import { prepareSong } from '../src/engine/prepare';
import { computePose } from '../src/scene/pose';
import { newRig, stepRig, fingerOverlap } from '../src/scene/rig';
import { pressX } from '../src/engine/guitar';
for (const file of process.argv.slice(2)) {
let raw: any; for (const l of readFileSync(file,'utf8').trim().split('\n')) { try { const m = JSON.parse(l); if (m.type==='result') raw = m.song; } catch {} }
const song = prepareSong(raw,'x'); const spb = 60/song.tempo; const rig = newRig(); const dt=1/60;
const end = song.events[song.events.length-1].start+2; const cat = new Map<string,number>(); const ex: string[] = [];
for (let t=0; t/spb<end; t+=dt){ const b=t/spb; const pose=computePose(song,b,spb,t); stepRig(rig,pose.fingers,(pressX(pose.handFret)+pressX(pose.handFret+3))/2,dt,0);
  for (let f=1;f<=3;f++) for (let g=f+1;g<=4;g++){ const ov=fingerOverlap(rig.fingers[f],f,rig.fingers[g],g); if (ov<0.15) continue;
    const ph=(x:number)=>pose.fingers[x].pressing?'press':pose.fingers[x].phase; const k=`${f}${g} ${ph(f)}/${ph(g)}`; cat.set(k,(cat.get(k)??0)+1);
    if (ex.length<6 && pose.fingers[f].pressing && pose.fingers[g].pressing) { const a=pose.fingers[f].placement!, c=pose.fingers[g].placement!; ex.push(`b${b.toFixed(2)} f${f} fret${a.fret} s${a.string} | f${g} fret${c.fret} s${c.string} ov ${ov.toFixed(2)}`);} } }
console.log(file.split('/').pop(), [...cat].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([k,v])=>`${k}:${v}`).join('  ')); console.log('  '+ex.join('\n  '));
}
