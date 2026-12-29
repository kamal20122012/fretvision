// Turns what Claude read off the page (RawSong) into a playable, teachable Song:
// absolute timing, a string and fret for every note (chosen to keep the hand still), and a finger for every note.
import type { Finger, Note, NoteEvent, RawNote, RawSong, Section, Shift, Song, Technique, TempoUnit } from '../types';
import { NUM_FRETS, STANDARD_TUNING, openMidi } from './guitar';

interface Pos {
  string: number;
  fret: number;
}

interface WorkNote {
  start: number;
  duration: number;
  midi: number;
  technique: Technique;
  bend: number;
  tied: boolean;
  fixed: Pos | null;
}

const EPS = 0.02;
const LEGATO: Technique[] = ['hammer_on', 'pull_off', 'slide_up', 'slide_down'];

export function prepareSong(raw: RawSong, id: string = crypto.randomUUID()): Song {
  const warnings = [...(raw.warnings ?? [])];
  const tuning = raw.tuning?.length === 6 && raw.tuning.every((m) => m >= 20 && m <= 80) ? raw.tuning : STANDARD_TUNING;
  const capo = clamp(Math.round(raw.capo || 0), 0, 12);
  const tsBeats = clamp(raw.time_signature?.beats || 4, 1, 16);
  const tsUnit = [1, 2, 4, 8, 16].includes(raw.time_signature?.beat_unit) ? raw.time_signature.beat_unit : 4;
  const bpm = (tsBeats * 4) / tsUnit;
  const meter = meterOf(tsBeats, tsUnit);
  const mark = clamp(raw.tempo || 90, 20, 320);
  const unit = tempoUnitOf(raw, meter.compound, mark);
  const tempo = clamp(mark * UNIT_QUARTERS[unit] * (raw.tempo_scale || 1), 15, 480);

  // 1. Absolute times; merge ties into the note they continue.
  const sorted = [...(raw.notes ?? [])]
    .filter((n) => Number.isFinite(n.measure) && Number.isFinite(n.beat) && n.duration > 0)
    .map((n) => toWork(n, bpm))
    .sort((a, b) => a.start - b.start || b.midi - a.midi);

  const work: WorkNote[] = [];
  for (const n of sorted) {
    if (n.tied) {
      const prev = [...work].reverse().find((p) => p.midi === n.midi && Math.abs(p.start + p.duration - n.start) < 0.06);
      if (prev) {
        prev.duration = n.start + n.duration - prev.start;
        continue;
      }
    }
    work.push(n);
  }

  // Fixed (tab) positions win, and define pitch.
  for (const n of work) {
    if (n.fixed) n.midi = openMidi(tuning, n.fixed.string, capo) + n.fixed.fret;
  }

  // Bring out-of-range notes into the guitar's range by octaves.
  const lowest = tuning[0] + capo;
  const highest = tuning[5] + capo + NUM_FRETS;
  let moved = 0;
  for (const n of work) {
    while (n.midi < lowest) (n.midi += 12), moved++;
    while (n.midi > highest) (n.midi -= 12), moved++;
  }
  if (moved) warnings.push(`${moved} note(s) were moved by an octave to fit on the guitar.`);

  // 2. Group into events (notes that start together).
  const groups: WorkNote[][] = [];
  for (const n of work) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].start - n.start) < EPS && !g.some((o) => o.midi === n.midi)) g.push(n);
    else if (g && Math.abs(g[0].start - n.start) < EPS) continue; // duplicate pitch in a chord
    else groups.push([n]);
  }
  for (const g of groups) if (g.length > 6) g.splice(6);

  // 3. Choose string/fret for every event.
  const positions = chooseStrings(groups, tuning, capo, 60 / tempo);

  // 4. Choose hand position and fingers.
  const fingering = chooseFingers(groups, positions, 60 / tempo);

  // 5. Assemble.
  const notes: Note[] = [];
  const events: NoteEvent[] = groups.map((g, ei) => {
    const evNotes = g.map((w, ni) => {
      const p = positions[ei][ni];
      const f = fingering[ei].fingers[ni];
      const note: Note = {
        id: notes.length,
        start: w.start,
        duration: w.duration,
        midi: w.midi,
        string: p.string,
        fret: p.fret,
        finger: f.finger,
        barre: f.barre,
        technique: p.fret === 0 && (w.technique === 'bend' || w.technique === 'bend_release' || w.technique === 'prebend_release') ? 'none' : w.technique,
        bend: w.bend,
        tied: false,
        event: ei,
      };
      notes.push(note);
      return note;
    });
    const end = Math.max(...evNotes.map((n) => n.start + n.duration));
    return { index: ei, start: g[0].start, end, notes: evNotes, handFret: fingering[ei].base };
  });

  const lastMeasureFromNotes = Math.max(1, ...(raw.notes ?? []).map((n) => n.measure || 1));
  const length = Math.max(lastMeasureFromNotes * bpm, ...events.map((e) => e.end));
  const measures = Math.ceil(length / bpm - 1e-6);

  return {
    id,
    title: raw.title?.trim() || 'Untitled',
    artist: raw.artist?.trim() || '',
    tempo,
    tempoMark: { value: Math.round(mark * (raw.tempo_scale || 1) * 10) / 10, unit },
    pulse: meter.pulse,
    click: meter.click,
    beatsPerMeasure: bpm,
    timeSignature: [tsBeats, tsUnit],
    tuning,
    capo,
    sourceKind: raw.source_kind ?? 'guitar_standard_notation',
    notes,
    events,
    sections: buildSections(raw, bpm, measures),
    shifts: findShifts(events),
    measures,
    length: measures * bpm,
    warnings,
    raw,
    createdAt: Date.now(),
  };
}

function toWork(n: RawNote, bpm: number): WorkNote {
  const hasTab = n.string >= 1 && n.string <= 6 && n.fret >= 0 && n.fret <= NUM_FRETS;
  return {
    start: (n.measure - 1) * bpm + (n.beat - 1),
    duration: Math.max(0.0625, n.duration),
    midi: Math.round(n.midi),
    technique: n.technique ?? 'none',
    bend: n.technique?.includes('bend') ? clamp(n.bend_semitones || 2, 0.5, 4) : 0,
    tied: !!n.tied,
    fixed: hasTab ? { string: n.string, fret: n.fret } : null,
  };
}

// ---------------------------------------------------------------------------------------------
// String / fret choice: Viterbi over events. Each state is one placement of every note in the event.

function candidatesFor(n: WorkNote, tuning: number[], capo: number): Pos[] {
  if (n.fixed) return [n.fixed];
  const out: Pos[] = [];
  for (let s = 1; s <= 6; s++) {
    const fret = n.midi - openMidi(tuning, s, capo);
    if (fret >= 0 && fret <= NUM_FRETS) out.push({ string: s, fret });
  }
  return out.length ? out : [{ string: 1, fret: 0 }];
}

function eventCandidates(g: WorkNote[], tuning: number[], capo: number): Pos[][] {
  const per = g.map((n) => candidatesFor(n, tuning, capo));
  const out: Pos[][] = [];
  const cur: Pos[] = [];
  const walk = (i: number) => {
    if (out.length > 3000) return;
    if (i === per.length) {
      const fretted = cur.filter((p) => p.fret > 0).map((p) => p.fret);
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 5) return;
      out.push([...cur]);
      return;
    }
    for (const p of per[i]) {
      if (cur.some((c) => c.string === p.string)) continue;
      cur.push(p);
      walk(i + 1);
      cur.pop();
    }
  };
  walk(0);
  if (!out.length) out.push(per.map((p) => p[0])); // impossible chord: keep something playable-looking
  return out;
}

function centre(c: Pos[]): number | null {
  const f = c.filter((p) => p.fret > 0).map((p) => p.fret);
  return f.length ? (Math.min(...f) + Math.max(...f)) / 2 : null;
}

function localCost(c: Pos[], g: WorkNote[]): number {
  let cost = 0;
  const fretted = c.filter((p) => p.fret > 0).map((p) => p.fret);
  if (fretted.length) {
    const span = Math.max(...fretted) - Math.min(...fretted);
    if (span > 3) cost += (span - 3) * 2.5;
    for (const f of fretted) {
      cost += f * 0.025;
      if (f > 12) cost += (f - 12) * 0.08;
    }
  }
  c.forEach((p, i) => {
    const t = g[i].technique;
    if (t.includes('bend')) {
      if (p.fret === 0) cost += 100;
      if (p.string >= 5) cost += 1.5;
      if (p.fret < 3) cost += 1;
    }
    if (t === 'vibrato' && p.fret === 0) cost += 2;
    if (t.startsWith('slide') && p.fret === 0) cost += 30;
  });
  return cost;
}

/** Moving the hand is hard in a hurry and easy with time to spare: 2.2 at speed, 1 around a third of a second, 0.6 in slow music. */
function hurry(from: WorkNote[], to: WorkNote[], spb: number) {
  return clamp(0.35 / Math.max(0.01, (to[0].start - from[0].start) * spb), 0.6, 2.2);
}

function transitionCost(prev: Pos[], cur: Pos[], pg: WorkNote[], g: WorkNote[], lastCentre: number | null, rush: number): number {
  let cost = 0;
  const pc = centre(prev) ?? lastCentre;
  const cc = centre(cur);
  if (pc !== null && cc !== null) {
    const shift = Math.abs(cc - pc);
    cost += shift <= 2 ? shift * 0.35 : 0.7 + (shift - 2) * 0.9 * rush;
  }
  if (g.length === 1 && pg.length === 1) {
    const t = g[0].technique;
    const a = prev[0];
    const b = cur[0];
    if (LEGATO.includes(t)) {
      if (a.string !== b.string) cost += 40;
      else if (t === 'hammer_on' && b.fret <= a.fret) cost += 40;
      else if (t === 'pull_off' && b.fret >= a.fret) cost += 40;
      else if (t.startsWith('slide') && (a.fret === 0 || b.fret === 0)) cost += 30;
    }
    cost += Math.abs(a.string - b.string) * 0.04;
  } else {
    // A slur inside chords or over a held bass still has to stay on one string.
    g.forEach((n, i) => {
      if (!LEGATO.includes(n.technique)) return;
      const up = n.technique === 'hammer_on' || n.technique === 'slide_up';
      if (!prev.some((a) => a.string === cur[i].string && (up ? a.fret < cur[i].fret : a.fret > cur[i].fret))) cost += 12;
    });
  }
  return cost;
}

function chooseStrings(groups: WorkNote[][], tuning: number[], capo: number, spb: number): Pos[][] {
  if (!groups.length) return [];
  const cands = groups.map((g) => eventCandidates(g, tuning, capo));
  const score: number[][] = [];
  const back: number[][] = [];
  const centres: (number | null)[][] = [];

  score[0] = cands[0].map((c) => localCost(c, groups[0]));
  back[0] = cands[0].map(() => -1);
  centres[0] = cands[0].map((c) => centre(c));

  for (let i = 1; i < groups.length; i++) {
    score[i] = [];
    back[i] = [];
    centres[i] = [];
    const rush = hurry(groups[i - 1], groups[i], spb);
    cands[i].forEach((c, ci) => {
      const lc = localCost(c, groups[i]);
      let best = Infinity;
      let arg = 0;
      cands[i - 1].forEach((p, pi) => {
        const s = score[i - 1][pi] + transitionCost(p, c, groups[i - 1], groups[i], centres[i - 1][pi], rush);
        if (s < best) (best = s), (arg = pi);
      });
      score[i][ci] = best + lc;
      back[i][ci] = arg;
      centres[i][ci] = centre(c) ?? centres[i - 1][arg];
    });
  }

  const out: Pos[][] = new Array(groups.length);
  let k = score[groups.length - 1].indexOf(Math.min(...score[groups.length - 1]));
  for (let i = groups.length - 1; i >= 0; i--) {
    out[i] = cands[i][k];
    k = back[i][k];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Hand position and fingers: Viterbi over the index-finger fret ("base"); one finger per fret inside it.

interface FingerChoice {
  finger: Finger;
  barre: boolean;
}

interface Fingering {
  base: number;
  fingers: FingerChoice[];
}

const FINGER_EFFORT = [0, 0, 0.02, 0.08, 0.3];

function assignFingers(pos: Pos[], g: WorkNote[], base: number): { fingers: FingerChoice[]; cost: number } | null {
  const fingers: FingerChoice[] = pos.map(() => ({ finger: 0 as Finger, barre: false }));
  const idx = pos.map((_, i) => i).filter((i) => pos[i].fret > 0);
  if (!idx.length) return { fingers, cost: 0 };

  for (const i of idx) if (pos[i].fret < base || pos[i].fret > base + 4) return null;

  let cost = 0;
  // Group fretted notes by fret.
  const byFret = new Map<number, number[]>();
  for (const i of idx) byFret.set(pos[i].fret, [...(byFret.get(pos[i].fret) ?? []), i]);
  const frets = [...byFret.keys()].sort((a, b) => a - b);

  const tryAssign = (barreLowest: boolean): number | null => {
    let next = 1;
    let c = 0;
    for (const fret of frets) {
      const members = byFret.get(fret)!.sort((a, b) => pos[b].string - pos[a].string); // low string first
      const desired = Math.min(4, fret - base + 1);
      if (fret - base + 1 > 4) c += 1.2; // pinky stretch
      if (barreLowest && fret === frets[0] && members.length >= 2) {
        if (next > 1 || desired !== 1) return null;
        members.forEach((i) => (fingers[i] = { finger: 1, barre: true }));
        c += 0.5;
        next = 2;
        continue;
      }
      const k = members.length;
      const f0 = Math.max(next, Math.min(desired, 5 - k));
      if (f0 + k - 1 > 4) return null;
      members.forEach((i, j) => {
        const f = (f0 + j) as Finger;
        fingers[i] = { finger: f, barre: false };
        c += Math.abs(f - desired) * 0.5;
      });
      next = f0 + k;
    }
    return c;
  };

  // One finger per string, or the index laid across the lowest fret: whichever is easier. A barre would choke an
  // open string that has to ring under it or beyond it.
  const separate = tryAssign(false);
  const kept = fingers.map((f) => ({ ...f }));
  const lowestFret = byFret.get(frets[0])!;
  const barreTop = Math.max(...lowestFret.map((i) => pos[i].string));
  const chokes = pos.some((p) => p.fret === 0 && p.string < barreTop);
  const barre = lowestFret.length >= 2 && (separate === null || !chokes) ? tryAssign(true) : null;
  if (separate === null && barre === null) return null;
  if (separate !== null && (barre === null || separate <= barre + 0.3)) {
    kept.forEach((f, i) => (fingers[i] = f));
    cost += separate;
  } else cost += barre!;

  // Strong fingers first: the pinky is there for reach, not for a note played over and over.
  for (const i of idx) cost += FINGER_EFFORT[fingers[i].finger];
  for (const i of idx) {
    if (g[i].technique.includes('bend')) {
      const f = fingers[i].finger;
      cost += f === 3 ? 0 : f === 2 ? 0.3 : f === 1 ? 0.9 : 4.5;
    }
  }
  return { fingers, cost };
}

function chooseFingers(groups: WorkNote[][], positions: Pos[][], spb: number): Fingering[] {
  if (!groups.length) return [];
  const MAX_BASE = NUM_FRETS - 3;
  const bases = Array.from({ length: MAX_BASE }, (_, i) => i + 1);

  type Cell = { cost: number; back: number; fingers: FingerChoice[] } | null;
  const table: Cell[][] = [];

  for (let i = 0; i < groups.length; i++) {
    const rush = i ? hurry(groups[i - 1], groups[i], spb) : 1;
    const row: Cell[] = bases.map((b): Cell => {
      const a = assignFingers(positions[i], groups[i], b);
      if (!a) return null;
      let best = Infinity;
      let arg = -1;
      if (i === 0) best = 0;
      else {
        table[i - 1].forEach((prev, pb) => {
          if (!prev) return;
          const moved = Math.abs(bases[pb] - b);
          let t = (moved * 0.6 + (moved ? 0.8 : 0)) * rush;
          const g = groups[i];
          // A hammer-on or pull-off happens inside one hand position: both notes are fretted at once.
          if (g.length === 1 && groups[i - 1].length === 1 && (g[0].technique === 'hammer_on' || g[0].technique === 'pull_off')) {
            const pf = prev.fingers[0].finger;
            const cf = a.fingers[0].finger;
            if (moved) t += 6;
            if (pf && cf && (g[0].technique === 'pull_off' ? cf >= pf : cf <= pf)) t += 6;
          }
          // A slide keeps the same finger on the string.
          if (g.length === 1 && groups[i - 1].length === 1 && g[0].technique.startsWith('slide')) {
            if (prev.fingers[0].finger !== a.fingers[0].finger) t += 3;
          }
          if (prev.cost + t < best) (best = prev.cost + t), (arg = pb);
        });
      }
      if (!Number.isFinite(best)) return null;
      return { cost: best + a.cost, back: arg, fingers: a.fingers };
    });
    // No feasible hand position (very wide chord): fall back to the lowest fretted note's fret.
    if (!row.some((r) => r !== null)) {
      const fretted = positions[i].filter((p) => p.fret > 0).map((p) => p.fret);
      const b = clamp(fretted.length ? Math.min(...fretted) : 1, 1, MAX_BASE);
      const prevBest = i === 0 ? 0 : Math.min(...table[i - 1].map((r) => (r ? r.cost : Infinity)));
      const prevArg = i === 0 ? -1 : table[i - 1].findIndex((r) => r && r.cost === prevBest);
      row[b - 1] = {
        cost: prevBest + 5,
        back: prevArg,
        fingers: positions[i].map((p) => ({ finger: (p.fret > 0 ? clamp(p.fret - b + 1, 1, 4) : 0) as Finger, barre: false })),
      };
    }
    table.push(row);
  }

  const out: Fingering[] = new Array(groups.length);
  const last = table[groups.length - 1];
  let k = -1;
  let best = Infinity;
  last.forEach((c, j) => c && c.cost < best && ((best = c.cost), (k = j)));
  for (let i = groups.length - 1; i >= 0; i--) {
    const cell = table[i][k]!;
    out[i] = { base: bases[k], fingers: cell.fingers };
    k = cell.back;
  }

  stabilizeShapes(positions, out);

  // Events with only open strings don't need the hand: it stays where it last fretted (the glide to the next
  // position happens just before it is needed, see handFretAt). Before the first fretted note it rests low
  // on the neck, unless that note is about to come.
  const firstFretted = out.findIndex((_, i) => positions[i].some((p) => p.fret > 0));
  for (let i = 0; i < out.length; i++) {
    if (positions[i].some((p) => p.fret > 0)) continue;
    if (i > 0 && (firstFretted < 0 || i > firstFretted)) out[i].base = out[i - 1].base;
    else if (firstFretted >= 0 && groups[firstFretted][0].start - groups[0][0].start <= 2) out[i].base = out[firstFretted].base; // a short pickup: start in place
    else out[i].base = 1;
  }
  return out;
}

/**
 * Keep chord shapes: if a note sits where a finger is already holding (same string, fret and hand position),
 * play it with that finger instead of re-deciding, so arpeggios over a held chord look like a held chord.
 */
function stabilizeShapes(positions: Pos[][], out: Fingering[]) {
  let held = new Map<number, { fret: number; finger: Finger }>(); // string -> what is held
  let heldBase = -1;
  out.forEach((ev, i) => {
    const pos = positions[i];
    if (ev.base !== heldBase && pos.some((p) => p.fret > 0)) {
      held = new Map();
      heldBase = ev.base;
    }
    const used = new Set<number>();
    const reuse = pos.map((p) => {
      const h = held.get(p.string);
      return p.fret > 0 && h && h.fret === p.fret ? h.finger : 0;
    });
    // Only reuse when it doesn't collide with another note in this event.
    const counts = new Map<number, number>();
    reuse.forEach((f) => f && counts.set(f, (counts.get(f) ?? 0) + 1));
    pos.forEach((p, j) => {
      const f = reuse[j];
      if (f && counts.get(f) === 1 && !ev.fingers[j].barre) {
        const other = ev.fingers.findIndex((c, k) => k !== j && c.finger === f && pos[k].fret > 0);
        if (other === -1) ev.fingers[j] = { finger: f as Finger, barre: false };
      }
      if (p.fret > 0) used.add(ev.fingers[j].finger);
    });
    // Update what the hand is holding: a finger that moved lets go of its old spot.
    for (const [s, h] of held) if (used.has(h.finger)) held.delete(s);
    pos.forEach((p, j) => {
      if (p.fret > 0) held.set(p.string, { fret: p.fret, finger: ev.fingers[j].finger });
      else held.delete(p.string); // an open string can't be fretted at the same time
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Tempo and meter: what the clock runs on (quarter notes) vs. how a musician counts it.

const UNIT_QUARTERS: Record<TempoUnit, number> = { quarter: 1, dotted_quarter: 1.5, eighth: 0.5, half: 2 };

function meterOf(beats: number, unit: number) {
  const q = 4 / unit; // quarters per written beat
  const compound = unit >= 8 && beats >= 6 && beats % 3 === 0; // 6/8, 9/8, 12/8: felt in dotted quarters
  if (compound) return { compound, pulse: q * 3, click: q };
  return { compound, pulse: q, click: q };
}

function tempoUnitOf(raw: RawSong, compound: boolean, mark: number): TempoUnit {
  if (raw.tempo_unit && raw.tempo_unit in UNIT_QUARTERS) return raw.tempo_unit;
  // Older reads didn't say. In compound meter a modest number is almost always the dotted-quarter pulse.
  if (compound) return mark <= 130 ? 'dotted_quarter' : 'eighth';
  return raw.time_signature?.beat_unit === 2 ? 'half' : 'quarter';
}

// ---------------------------------------------------------------------------------------------
// Position shifts, for teaching: where the hand moves, and which finger guides the move.

function findShifts(events: NoteEvent[]): Shift[] {
  const out: Shift[] = [];
  let prev: NoteEvent | null = null;
  for (const ev of events) {
    const fretted = ev.notes.filter((n) => n.fret > 0 && n.finger > 0);
    if (!fretted.length) continue;
    const rest = ev.index > 0 ? events[ev.index - 1] : null; // open strings just before: the hand was free there
    const fromRest = !prev || (rest !== prev && rest !== null && rest.start - prev.end > 1);
    const origin = prev && !fromRest ? prev : rest;
    if (origin && origin.handFret !== ev.handFret) {
      const before = fromRest ? [] : origin.notes.filter((n) => n.fret > 0 && n.finger > 0);
      // A finger that plays the same string on both sides of the shift can stay on it and slide.
      let guide: Shift['guide'] = null;
      for (const n of fretted) {
        const b = before.find((m) => m.finger === n.finger && m.string === n.string && !m.barre && !n.barre);
        if (b && (!guide || n.technique.startsWith('slide'))) guide = { finger: n.finger, string: n.string };
      }
      const lead = [...fretted].sort((a, b) => a.finger - b.finger)[0];
      out.push({
        event: ev.index,
        at: ev.start,
        fromEvent: origin.index,
        from: origin.handFret,
        to: ev.handFret,
        guide,
        lead: { finger: lead.finger, string: lead.string, fret: lead.fret },
        fromRest,
      });
    }
    prev = ev;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

function buildSections(raw: RawSong, bpm: number, measures: number): Section[] {
  const list = [...(raw.sections ?? [])]
    .filter((s) => s.start_measure >= 1 && s.end_measure >= s.start_measure)
    .sort((a, b) => a.start_measure - b.start_measure);

  const out: Section[] = [];
  let cursor = 1;
  for (const s of list) {
    const start = Math.max(cursor, s.start_measure);
    const end = Math.min(measures, s.end_measure);
    if (start > end) continue;
    if (start > cursor) out.push(mk(`Bars ${cursor}–${start - 1}`, cursor, start - 1));
    out.push(mk(s.name || `Bars ${start}–${end}`, start, end));
    cursor = end + 1;
  }
  while (cursor <= measures) {
    const end = Math.min(measures, cursor + 3);
    out.push(mk(`Bars ${cursor}–${end}`, cursor, end));
    cursor = end + 1;
  }
  return out;

  function mk(name: string, sm: number, em: number): Section {
    return { name, startMeasure: sm, endMeasure: em, start: (sm - 1) * bpm, end: em * bpm };
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
