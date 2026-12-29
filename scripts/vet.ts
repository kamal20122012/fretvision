// Robustness report for transcriptions: `npx tsx scripts/vet.ts result.ndjson…` (the /api/transcribe stream) or raw JSON.
// For each song: what the reader returned, what the engine made of it (timing sanity, playability, shifts),
// and the same headless hand check as hand-check.ts.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { RawSong } from '../src/types';
import { prepareSong } from '../src/engine/prepare';
import { computePose } from '../src/scene/pose';
import { FINGERS, effectiveContact, fingerOverlap, newRig, palmInNeck, stepRig } from '../src/scene/rig';
import { NECK_DEPTH, boardHalfWidth, pressX, stringY } from '../src/engine/guitar';

function loadRaw(path: string): RawSong | string {
  const text = readFileSync(path, 'utf8');
  if (path.endsWith('.json')) return JSON.parse(text);
  for (const line of text.trim().split('\n').reverse()) {
    try {
      const m = JSON.parse(line);
      if (m.type === 'result') return m.song;
      if (m.type === 'error') return `ERROR: ${m.message}`;
    } catch {
      /* partial line */
    }
  }
  return 'ERROR: no result in stream';
}

for (const path of process.argv.slice(2)) {
  const name = path.split('/').pop()!.replace(/\.(ndjson|json)$/, '');
  console.log(`\n=== ${name}`);
  const raw = loadRaw(path);
  if (typeof raw === 'string') {
    console.log(raw);
    continue;
  }
  const song = prepareSong(raw, 'x');
  const bpm = song.beatsPerMeasure;
  console.log(
    `"${song.title}" ${song.artist ? `by ${song.artist} ` : ''}· ${raw.source_kind} · ${raw.time_signature.beats}/${raw.time_signature.beat_unit} · tempo ${raw.tempo} ${raw.tempo_unit ?? '?'} (♩=${Math.round(song.tempo)}) · ${song.measures} bars · ${song.notes.length} notes · ${song.events.length} events · ${song.sections.length} sections`,
  );

  // Reader-side sanity: notes outside their bar, bars overfilled, pitch vs tab disagreement, technique use.
  const outOfBar = raw.notes.filter((n) => n.beat < 1 - 1e-6 || n.beat - 1 >= bpm + 1e-6).length;
  const overhang = raw.notes.filter((n) => n.beat - 1 + n.duration > bpm + 0.05 && !n.tied).length;
  const tabbed = raw.notes.filter((n) => n.string >= 1 && n.fret >= 0);
  let mismatch = 0;
  for (const n of tabbed) {
    const open = song.tuning[6 - n.string] + song.capo;
    if (open + n.fret !== n.midi) mismatch++;
  }
  const tech = new Map<string, number>();
  for (const n of song.notes) if (n.technique !== 'none') tech.set(n.technique, (tech.get(n.technique) ?? 0) + 1);
  const emptyBars: number[] = [];
  for (let m = 1; m <= song.measures; m++) if (!raw.notes.some((n) => n.measure === m)) emptyBars.push(m);
  console.log(
    `reader: ${tabbed.length}/${raw.notes.length} notes with string+fret · pitch≠tab ${mismatch} · beat outside bar ${outOfBar} · overhang past barline ${overhang} · empty bars ${emptyBars.length ? emptyBars.join(',') : 'none'} · techniques ${[...tech].map(([k, v]) => `${k}×${v}`).join(' ') || 'none'}`,
  );

  // Engine-side playability.
  let stretch = 0, badFinger = 0, maxChord = 0, highFret = 0;
  for (const ev of song.events) {
    maxChord = Math.max(maxChord, ev.notes.length);
    const fr = ev.notes.filter((n) => n.fret > 0);
    for (const n of fr) {
      highFret = Math.max(highFret, n.fret);
      const off = n.fret - ev.handFret;
      if (off < 0 || off > 4) stretch++;
    }
    const used = new Map<number, number>();
    for (const n of fr) {
      if (n.barre) continue;
      const prev = used.get(n.finger);
      if (prev !== undefined && prev !== n.fret) badFinger++;
      used.set(n.finger, n.fret);
    }
  }
  const sizes = song.shifts.map((s) => Math.abs(s.to - s.from));
  console.log(
    `engine: biggest chord ${maxChord} · highest fret ${highFret} · notes outside the hand window ${stretch} · one finger on two frets ${badFinger} · shifts ${song.shifts.length} (${(song.shifts.length / song.measures).toFixed(1)}/bar, max ${Math.max(0, ...sizes)} frets, guided ${song.shifts.filter((s) => s.guide).length})`,
  );
  console.log(`warnings (${song.warnings.length}):`);
  for (const w of song.warnings) console.log(`  - ${w}`);

  // Hand check at full speed.
  const spb = 60 / song.tempo;
  const end = (song.events[song.events.length - 1]?.start ?? 0) + 2;
  const rig = newRig();
  const dt = 1 / 60;
  let pressN = 0, pressErr = 0, pressMax = 0, miss = 0, neck = 0, maxV = 0, ms = 0, frames = 0;
  const prevT: THREE.Vector3[] = [];
  const why: string[] = [];
  const ang = { press: [0, 0, 0, 0, 0], idle: [0, 0, 0, 0, 0], idleH: 0, mcpNeg: 0, roll: 0, palmY: 0, palmHits: 0, clash: 0, clashMax: 0 };
  const seen = new Set<string>();
  for (let t = 0; t / spb < end; t += dt) {
    const pose = computePose(song, t / spb, spb, t);
    const t0 = performance.now();
    stepRig(rig, pose.fingers, (pressX(pose.handFret) + pressX(pose.handFret + 3)) / 2, dt, 0);
    ms += performance.now() - t0;
    frames++;
    ang.roll += rig.palm.roll;
    let ov = 0;
    for (let f = 1; f <= 3; f++) for (let g = f + 1; g <= 4; g++) ov = Math.max(ov, fingerOverlap(rig.fingers[f], f, rig.fingers[g], g));
    if (ov > 0.4) ang.clash++;
    ang.clashMax = Math.max(ang.clashMax, ov);
    const pin = palmInNeck(rig.frame);
    if (pin > 0.05) ang.palmHits++;
    ang.palmY += rig.palm.y;
    for (let f = 1; f <= 4; f++) {
      const fp = rig.fingers[f];
      const st = pose.fingers[f];
      const tip = fp.T.clone().addScaledVector(new THREE.Vector3(0, 1, 0), -FINGERS[f].R[2] * 0.92);
      const want = effectiveContact(rig.frame, f, st);
      if (st.flat) want.z = tip.z = 0;
      {
        const g = st.pressing ? ang.press : st.phase === 'rest' ? ang.idle : null;
        if (g) {
          g[0]++; g[1] += fp.angles[1]; g[2] += fp.angles[2]; g[3] += fp.angles[3];
          if (st.pressing && fp.angles[1] < 0) ang.mcpNeg++;
          if (!st.pressing) ang.idleH += fp.T.y - FINGERS[f].R[2] - stringY(fp.T.x);
        }
      }
      if (st.pressing) {
        const e = tip.distanceTo(want);
        pressN++;
        pressErr += e;
        pressMax = Math.max(pressMax, e);
        if (e > 0.3) {
          miss++;
          if (process.env.WHY) {
            const pl = st.placement!;
            const held = [1, 2, 3, 4].filter((g) => pose.fingers[g].pressing).map((g) => `${g}:f${pose.fingers[g].placement!.fret}s${pose.fingers[g].placement!.string}`).join(' ');
            const key = `${f}-${pl.start}`;
            if (!seen.has(key)) {
              seen.add(key);
              why.push(`b${(t / spb).toFixed(2)} f${f} err ${e.toFixed(1)} fret ${pl.fret} s${pl.string}${pl.flat ? ' barre' : ''} start ${pl.start.toFixed(2)} rel ${pl.release.toFixed(2)} hand ${pose.handFret.toFixed(1)} | pressing ${held}`);
            }
          }
        }
      }
      for (const q of [fp.P, fp.D]) if (q.x > 0 && Math.abs(q.z) < boardHalfWidth(q.x) - 0.2 && q.y < stringY(q.x) - 0.1 && q.y > -NECK_DEPTH) neck++;
      if (prevT[f]) maxV = Math.max(maxV, fp.T.distanceTo(prevT[f]) / dt);
      prevT[f] = fp.T.clone();
    }
  }
  const dg = (g: number[], i: number) => ((g[i] / Math.max(1, g[0])) * 57.3).toFixed(0);
  console.log(
    `pose: pressing MCP/PIP/DIP ${dg(ang.press, 1)}/${dg(ang.press, 2)}/${dg(ang.press, 3)}° (MCP bent back ${((100 * ang.mcpNeg) / Math.max(1, ang.press[0])).toFixed(0)}% of presses) · idle ${dg(ang.idle, 1)}/${dg(ang.idle, 2)}/${dg(ang.idle, 3)}° at ${(ang.idleH / Math.max(1, ang.idle[0])).toFixed(2)} cm · palm roll ${((ang.roll / frames) * 57.3).toFixed(0)}° y ${(ang.palmY / frames).toFixed(1)} · palm in neck ${((100 * ang.palmHits) / frames).toFixed(0)}% · fingers overlapping >4 mm ${((100 * ang.clash) / frames).toFixed(1)}% of frames (worst ${ang.clashMax.toFixed(2)} cm)`,
  );
  console.log(
    (why.length ? `misses (${why.length} placements):\n  ` + why.slice(0, Number(process.env.WHY) || 12).join('\n  ') + '\n' : '') + `hand: ${frames} frames, ${(ms / frames).toFixed(2)} ms/frame · press error mean ${(pressErr / Math.max(1, pressN)).toFixed(3)} max ${pressMax.toFixed(2)} cm · presses >3mm ${miss}/${pressN} · joints in neck ${neck} · max tip speed ${maxV.toFixed(0)} cm/s`,
  );
}
