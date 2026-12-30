// Finger choreography: a per-finger timeline of "placements" (where a fingertip is pressed, from when until when),
// and a deterministic trajectory between them: lift off the string, travel in a low arc, hover, then land on the beat.
// Being a pure function of time, it is exact at any playback speed and when scrubbing or stepping.
import * as THREE from 'three';
import type { Note, Song } from '../types';
import { fretX, pressX, stringY, stringZ, bendPush } from '../engine/guitar';
import { bendCurve, slideSeconds, smooth } from '../engine/expression';

export interface Placement {
  finger: number;
  string: number; // for a barre: the lowest (thickest) string it covers
  coverFrom: number; // barre covers strings coverFrom..string
  fret: number;
  flat: boolean;
  start: number; // beats: when it must be down
  release: number; // beats: when it may lift
  releaseKind: 'lift' | 'pull';
  handAway: boolean; // released because the hand moves to a new position (lift before the hand starts gliding)
  notes: Note[]; // notes played from this placement (empty for a bend-support finger)
  support: Placement | null; // bend-support finger: follows this placement's bend
  slideFrom: Placement | null;
  slideTo: Placement | null; // the finger stays down and slides on to this one, arriving on its beat
  hammer: boolean;
  xOff: number; // small stagger when two fingers share a fret
  share: number; // fingers on the same fret at once: 0 alone, else 1 + how many higher fingers share it
  shareN: number; // how many fingers share that fret at once
}

export interface Choreo {
  fingers: Placement[][]; // [1..4]
}

export interface FingerState {
  contact: THREE.Vector3; // where the fingertip's pad touches (or hovers over)
  pressing: boolean;
  flat: boolean;
  weight: number; // how much the palm should accommodate this finger
  relax: number; // 0..1 blend from `contact` towards the finger's relaxed curl over the palm (rig.ts)
  string: number;
  phase: 'press' | 'lift' | 'travel' | 'hover' | 'land' | 'rest';
  placement: Placement | null;
}

const PRESS_Y = 0.16; // pad contact height when the string is pressed to the fret
const LIFT_H = 0.5;
const HOVER_H = 0.45;
const HAMMER_H = 1.15;
const REST_H = 1.35;

// ---------------------------------------------------------------------------------------------

export function buildChoreo(song: Song): Choreo {
  const evs = song.events;
  const raw: Placement[][] = [[], [], [], [], []];

  for (const ev of evs) {
    const byFinger = new Map<number, Note[]>();
    for (const n of ev.notes) if (n.fret > 0 && n.finger > 0) byFinger.set(n.finger, [...(byFinger.get(n.finger) ?? []), n]);
    for (const [f, ns] of byFinger) {
      const flat = ns.length > 1 || ns.some((n) => n.barre);
      const strings = ns.map((n) => n.string);
      const lowest = Math.max(...strings);
      raw[f].push({
        finger: f,
        string: flat ? lowest : ns[0].string,
        coverFrom: flat ? Math.min(...strings) : ns[0].string,
        fret: ns[0].fret,
        flat,
        start: ev.start,
        release: Infinity,
        releaseKind: 'lift',
        handAway: false,
        notes: ns,
        support: null,
        slideFrom: null,
        slideTo: null,
        hammer: ns[0].technique === 'hammer_on',
        xOff: 0,
        share: 0,
        shareN: 1,
      });
    }
  }

  // A pull-off needs its lower finger waiting on the string before the upper one flicks off: plant it with the note it
  // pulls from, or as soon as it has finished what it was playing.
  for (let f = 1; f <= 4; f++)
    raw[f].forEach((p, i) => {
      const n = p.notes[0];
      if (n.technique !== 'pull_off' || p.flat) return;
      let from: Note | undefined;
      for (let k = n.event - 1; k >= 0 && !from; k--) from = evs[k].notes.find((m) => m.string === n.string);
      if (!from || from.fret <= n.fret || from.finger <= f) return;
      // Only from the same hand position, within a natural reach, and with no other finger in the way.
      if (from.fret - n.fret - (from.finger - f) > 0) return;
      for (let k = from.event; k < n.event; k++) {
        if (evs[k].handFret !== evs[n.event].handFret) return;
        if (evs[k].notes.some((m) => m.fret > 0 && (m.barre || m.finger === f || (m.finger < f ? m.fret > n.fret : m.fret < n.fret) || Math.abs(m.fret - n.fret) > Math.abs(m.finger - f)))) return;
      }
      const before = raw[f][i - 1];
      const free = before ? Math.max(...before.notes.map((m) => m.start + m.duration)) : 0;
      p.start = Math.min(p.start, Math.max(from.start, free));
    });

  // When may each placement lift?
  for (let f = 1; f <= 4; f++) {
    const list = raw[f];
    list.forEach((p, i) => {
      const next = list[i + 1];
      let rel = next ? next.start : Infinity;
      let kind: 'lift' | 'pull' = 'lift';
      let away = false;
      const e0 = p.notes[0].event;
      for (let k = e0 + 1; k < evs.length && evs[k].start < rel; k++) {
        const ev = evs[k];
        let hit = false;
        for (const m of ev.notes) {
          const onIt = m.string >= p.coverFrom && m.string <= p.string;
          if (onIt && m.finger !== f && (m.fret === 0 || m.fret < p.fret)) {
            hit = true;
            if (m.technique === 'pull_off' && m.string === p.string) kind = 'pull';
          }
          // Another finger pressing higher on this string silences the held note: nothing left to hold.
          if (!p.flat && m.string === p.string && m.finger !== f && m.finger > 0 && m.fret > p.fret) hit = true;
        }
        const fretted = ev.notes.some((m) => m.fret > 0);
        if (fretted && Math.abs(p.fret - (ev.handFret + f - 1)) > 1) hit = away = true; // hand moved away
        for (const m of ev.notes) {
          if (m.fret <= 0 || m.finger === f || m.finger === 0 || (p.flat && f === 1)) continue;
          // Fingers can't cross: a higher finger behind this one, or a lower finger in front of it.
          if ((m.finger > f && m.fret < p.fret) || (m.finger < f && m.fret > p.fret)) hit = true;
          // Holding on would need a stretch of five frets or more, or two frets more than one per finger between
          // these two fingers (index fret 2 with middle fret 5 is not a hand shape anyone holds).
          const span = Math.abs(m.fret - p.fret);
          if (span >= 4 || span - Math.abs(m.finger - f) >= 2) hit = true;
        }
        if (hit) {
          rel = ev.start;
          break;
        }
      }
      const noteEnd = Math.max(...p.notes.map((n) => n.start + n.duration));
      if (!Number.isFinite(rel) || rel > noteEnd + 2) rel = Math.max(noteEnd + 0.5, Math.min(rel, noteEnd + 2));
      // A plain note may be held on for economy, but nobody holds a string bent once its note is over.
      const end = p.notes[p.notes.length - 1];
      if (end.bend > 0 && end.technique === 'bend' && rel > noteEnd) [rel, kind, away] = [noteEnd, 'lift', false];
      p.release = rel;
      p.releaseKind = kind;
      p.handAway = away && Number.isFinite(rel) && rel === evs.find((e) => e.start === rel)?.start;
    });
  }

  // Merge re-picks of a spot the finger is still holding (no re-press), and mark slides.
  const fingers: Placement[][] = [[], [], [], [], []];
  for (let f = 1; f <= 4; f++) {
    for (const p of raw[f]) {
      const prev = fingers[f][fingers[f].length - 1];
      const sameSpot = prev && prev.fret === p.fret && (prev.flat && p.flat ? true : prev.string === p.string && prev.flat === p.flat);
      if (prev && sameSpot && prev.release >= p.start - 1e-6 && !p.hammer) {
        // A barre picked one string at a time stays down as one placement covering every string it plays.
        prev.string = Math.max(prev.string, p.string);
        prev.coverFrom = Math.min(prev.coverFrom, p.coverFrom);
        prev.release = Math.max(prev.release, p.release);
        prev.releaseKind = p.releaseKind;
        prev.handAway = p.handAway;
        prev.notes.push(...p.notes);
        continue;
      }
      if (prev && p.notes[0].technique.startsWith('slide') && prev.string === p.string && !prev.flat && prev.release >= p.start - 1e-6) {
        p.slideFrom = prev;
        prev.slideTo = p;
        prev.release = p.start;
      }
      fingers[f].push(p);
    }
  }

  // Bend support: free fingers behind a bending finger press the same string and push with it.
  for (let g = 4; g >= 2; g--) {
    for (const p of fingers[g]) {
      if (!p.notes.some((n) => n.bend > 0)) continue;
      for (let h = g - 1, back = 1; h >= 1 && back <= 2; h--, back++) {
        const fret = p.fret - back;
        if (fret < 1) break;
        const list = fingers[h];
        const holding = list.find((q) => q.start <= p.start + 1e-6 && q.release >= p.start - 1e-6);
        if (holding) {
          if (holding.string === p.string && holding.fret === fret && !holding.flat) {
            holding.release = Math.max(holding.release, p.release);
            holding.support = p;
            continue;
          }
          // Still ringing a note of its own: it can't help. Otherwise it lets go and comes to help.
          if (holding.notes.some((n) => n.start + n.duration > p.start - 1e-6) || holding.support) break;
          holding.release = Math.min(holding.release, p.start);
        }
        // Help until this finger's own next note (if that leaves time for a real push), else not at all.
        if (list.some((q) => q !== holding && q.start <= p.start && q.release > p.start - 0.25)) break;
        const nextOwn = list.find((q) => q.start > p.start);
        const until = Math.min(p.release, nextOwn ? nextOwn.start : Infinity);
        if (until - p.start < 0.5) break;
        list.push({
          finger: h,
          string: p.string,
          coverFrom: p.string,
          fret,
          flat: false,
          start: p.start,
          release: until,
          releaseKind: 'lift',
          handAway: false,
          notes: [],
          support: p,
          slideFrom: null,
          slideTo: null,
          hammer: false,
          xOff: 0,
          share: 0,
          shareN: 1,
        });
        list.sort((a, b) => a.start - b.start);
      }
    }
  }

  // Fingers behind the same fret at once: fingers are wider than the string spacing, so their tips are staggered
  // along the fret space, the highest finger near the wire and each lower one further back.
  for (let f = 1; f <= 4; f++) {
    for (const p of fingers[f]) {
      if (p.flat) continue;
      let above = 0;
      let n = 1;
      for (let g = 1; g <= 4; g++) {
        if (g === f) continue;
        if (fingers[g].some((q) => q.fret === p.fret && !q.flat && q.start < p.release && q.release > p.start)) {
          n++;
          if (g > f) above++;
        }
      }
      if (n > 1) (p.share = 1 + above), (p.shareN = n);
    }
  }

  return { fingers };
}

// ---------------------------------------------------------------------------------------------

function lastStartLE(list: Placement[], t: number) {
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].start <= t + 1e-6) (ans = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return ans;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeIn = (t: number) => t * t;

/** Sideways string displacement (cm) for bends and vibrato on the note sounding from placement p. */
function sideways(p: Placement, beat: number, spb: number, seconds: number): number {
  const src = p.support ?? p;
  let note: Note | null = null;
  for (const n of src.notes) if (n.start <= beat + 1e-6) note = n;
  if (!note) return 0;
  let z = 0;
  if (note.bend > 0) z += bendPush(note.string, note.bend) * bendCurve(note.technique, (beat - note.start) * spb, note.duration * spb);
  if (note.technique === 'vibrato') {
    const t = (beat - note.start) / note.duration;
    if (t >= 0 && t <= 1.3) z += Math.sin(seconds * Math.PI * 2 * 5.6) * 0.13 * clamp01(t * 3);
  }
  return z;
}

/** Pad contact point for a placement at a moment (bends, vibrato and slides included). */
// How far behind the fret wire each fingertip presses, cm (index sits furthest back, pinky closest to the fret).
const BEHIND = [0, 1.35, 0.85, 0.8, 0.6];

/** Pressing point for a finger on a fret: measured players' per-finger distances, closer to the fret up the neck. */
export function fingerPressX(fret: number, finger: number) {
  if (fret <= 0) return pressX(fret);
  const a = fretX(fret - 1);
  const b = fretX(fret);
  const behind = Math.min((b - a) * 0.6, Math.max((b - a) * 0.15, BEHIND[finger] ?? 0.8) - (fret >= 7 ? 0.3 : 0));
  return b - behind;
}

/** Fingers sharing a fret: rank 0 (highest finger) close to the wire, each lower finger a step further back. */
function sharedPressX(fret: number, rank: number, n: number) {
  const a = fretX(fret - 1);
  const b = fretX(fret);
  const w = b - a;
  const near = Math.max(0.3, w * 0.14);
  const step = Math.min(1.35, (w * 0.8 - near) / Math.max(1, n - 1));
  return b - near - rank * step;
}

function pressedPoint(p: Placement, beat: number, spb: number, seconds: number, out = new THREE.Vector3()) {
  let x = (p.flat ? pressX(p.fret) : p.share ? sharedPressX(p.fret, p.share - 1, p.shareN) : fingerPressX(p.fret, p.finger)) + p.xOff;
  if (p.slideTo) {
    const to = p.slideTo;
    const from = p.notes[p.notes.length - 1];
    const dur = slideSeconds(to.fret - p.fret, (to.start - from.start) * spb);
    const k = smooth(clamp01(1 - ((to.start - beat) * spb) / Math.max(0.01, dur)));
    x += (fingerPressX(to.fret, p.finger) - x) * k;
  }
  const z = p.flat ? stringZ(p.string, x) + 0.3 : stringZ(p.string, x) + sideways(p, beat, spb, seconds);
  return out.set(x, PRESS_Y, z);
}

/** Hand position (index-finger fret) as a continuous value: glides to the next position just before it is needed. */
export function handFretAt(song: Song, beat: number, spb: number): number {
  const evs = song.events;
  if (!evs.length) return 1;
  let i = -1;
  for (let lo = 0, hi = evs.length - 1; lo <= hi; ) {
    const mid = (lo + hi) >> 1;
    if (evs[mid].start <= beat + 1e-6) (i = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  const cur = i >= 0 ? evs[i].handFret : evs[0].handFret;
  let j = i + 1;
  while (j < evs.length && !evs[j].notes.some((n) => n.fret > 0)) j++;
  if (j >= evs.length) return cur;
  const next = evs[j].handFret;
  const lead = (evs[j].start - beat) * spb;
  // Coming out of open strings the hand is free, so a long move can start earlier and look unhurried.
  const free = j > 0 && !evs[j - 1].notes.some((n) => n.fret > 0);
  const room = free ? (evs[j].start - lastFrettedBefore(evs, j)) * spb * 0.6 : 0.3;
  const glide = free ? Math.max(0.3, Math.min(0.3 + 0.04 * Math.abs(next - cur), room)) : 0.3;
  const k = 1 - smooth(clamp01(lead / glide));
  return cur + (next - cur) * k;
}

function lastFrettedBefore(evs: Song['events'], j: number) {
  for (let i = j - 1; i >= 0; i--) if (evs[i].notes.some((n) => n.fret > 0)) return evs[i].end;
  return 0;
}

function restPoint(f: number, base: number, out = new THREE.Vector3()) {
  const x = pressX(base + f - 1) - 0.2;
  return out.set(x, stringY(x) + REST_H, stringZ(2.3, x));
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

/** Where finger f is at `beat`. */
export function fingerAt(ch: Choreo, song: Song, f: number, beat: number, spb: number, seconds: number): FingerState {
  const list = ch.fingers[f];
  const i = lastStartLE(list, beat);
  const P = i >= 0 ? list[i] : null;
  const N = list[i + 1] ?? null;
  const base = handFretAt(song, beat, spb);
  const rest = (b = base) => restPoint(f, b, new THREE.Vector3());

  // Travel timing (seconds) towards N, used to decide when P must let go.
  const travel = (from: THREE.Vector3, to: THREE.Vector3, hammer: boolean) => {
    const dist = from.distanceTo(to);
    return { lift: 0.05, move: Math.min(0.26, Math.max(0.08, 0.07 + 0.012 * dist)), hover: 0.05, land: hammer ? 0.028 : 0.045 };
  };

  if (P) {
    let leave = P.release;
    if (N && N.slideFrom !== P) {
      const a = pressedPoint(P, P.start, spb, seconds, tmpA);
      const b = pressedPoint(N, N.start, spb, seconds, tmpB);
      const tr = travel(a, b, N.hammer);
      const need = (tr.lift + tr.move + tr.hover + tr.land) / spb;
      const minHold = P.start + Math.min(0.12 / spb, (P.release - P.start) * 0.5);
      leave = Math.max(minHold, Math.min(leave, N.start - need));
    }
    // The hand glides to its next position ~0.3 s before that note: let go before it starts moving.
    if (P.handAway) leave = Math.max(P.start + Math.min(0.12 / spb, (P.release - P.start) * 0.5), Math.min(leave, P.release - 0.34 / spb));
    if (beat < leave) {
      return {
        contact: pressedPoint(P, beat, spb, seconds),
        pressing: true,
        flat: P.flat,
        weight: 1,
        relax: 0,
        string: P.string,
        phase: 'press',
        placement: P,
      };
    }
    return moving(pressedPoint(P, leave, spb, seconds, new THREE.Vector3()), leave, P);
  }
  return moving(null, -Infinity, null);

  function moving(A0: THREE.Vector3 | null, depart: number, from: Placement | null): FingerState {
    const tNow = beat * spb;
    const tDep = depart * spb;
    // Lifted point above where the finger was (a pull-off flicks towards the floor as it leaves).
    const Ah = A0 ? A0.clone() : rest();
    if (A0) {
      Ah.y += LIFT_H;
      if (from?.releaseKind === 'pull') (Ah.z -= 0.45), (Ah.y += 0.15);
    }

    if (!N) {
      // Nothing more for this finger: lift, then drift to a relaxed spot over the hand.
      const s = A0 ? clamp01((tNow - tDep) / 0.05) : 1;
      if (A0 && s < 1) return st(A0.clone().lerp(Ah, smooth(s)), 'lift', 0.5);
      const k = A0 ? smooth(clamp01((tNow - tDep - 0.05) / 0.35)) : 1;
      return st(Ah, 'rest', 0.15, k);
    }

    const B = pressedPoint(N, N.start, spb, seconds, new THREE.Vector3());
    const Bh = B.clone();
    Bh.y += N.hammer ? HAMMER_H : HOVER_H;
    // Players put the finger down before the other hand plucks: ~45 ms on the same string, ~60 ms on a new one
    // (Heijink & Meulenbroek 2002). A hammer-on is the exception: the landing is the sound.
    const lead = N.hammer ? 0 : Math.min(from && from.string === N.string ? 0.045 : 0.06, Math.max(0, (N.start * spb - tDep) * 0.3));
    const tLand = N.start * spb - lead;
    let tr = travel(Ah, Bh, N.hammer);
    let total = tr.lift + tr.move + tr.hover + tr.land;
    const avail = tLand - tDep;

    // A long gap (or no previous spot): wait relaxed over the hand, then go.
    let start = Ah;
    let tGo = tDep + (A0 ? tr.lift : 0);
    if (!A0 || avail > total + 1.0) {
      const restNow = rest(handFretAt(song, Math.min(beat, N.start - total / spb - 0.1), spb));
      // Get ready early: the finger arrives over its target and hovers there for a moment before it lands.
      const ready = Math.min(0.35, Math.max(0, avail - total - 1.0));
      const tWaitEnd = tLand - total - ready;
      if (A0 && tNow < tDep + tr.lift) return st(A0.clone().lerp(Ah, smooth((tNow - tDep) / tr.lift)), 'lift', 0.5);
      if (A0 && tNow < tDep + tr.lift + 0.35) {
        const k = smooth(clamp01((tNow - tDep - tr.lift) / 0.35));
        return st(Ah, 'rest', 0.2, k);
      }
      if (tNow < tWaitEnd) return st(restNow, 'rest', 0.15, 1);
      start = restNow;
      tGo = tWaitEnd;
    } else if (avail < total) {
      const s = Math.max(0.05, avail) / total;
      tr = { lift: tr.lift * s, move: tr.move * s, hover: tr.hover * s, land: tr.land * s };
      total = avail;
    } else {
      // Spare time: travel a little slower and arrive early, then hover.
      tr.move = Math.min(tr.move * 1.6, avail - tr.lift - tr.land - tr.hover);
    }

    if (A0 && start === Ah && tNow < tDep + tr.lift) {
      return st(A0.clone().lerp(Ah, smooth(clamp01((tNow - tDep) / tr.lift))), 'lift', 0.5);
    }
    const tMoveEnd = tGo + tr.move;
    if (tNow < tMoveEnd) {
      const s = clamp01((tNow - tGo) / tr.move);
      const k = smooth(s);
      const p = start.clone().lerp(Bh, k);
      const dist = start.distanceTo(Bh);
      p.y += Math.min(0.9, 0.12 + 0.06 * dist) * Math.sin(Math.PI * s);
      return st(p, 'travel', 0.45 + 0.4 * k, start === Ah ? 0 : 1 - k);
    }
    const tLandStart = tLand - tr.land;
    if (tNow < tLandStart) return st(Bh, 'hover', 0.9);
    const s = clamp01((tNow - tLandStart) / tr.land);
    return st(Bh.clone().lerp(B, easeIn(s)), 'land', 1);

    function st(contact: THREE.Vector3, phase: FingerState['phase'], weight: number, relax = 0): FingerState {
      const target = phase === 'rest' ? null : N;
      return {
        contact,
        pressing: false,
        flat: !!target?.flat && (phase === 'hover' || phase === 'land'),
        weight,
        relax,
        string: target?.string ?? 0,
        phase,
        placement: target,
      };
    }
  }
}

export interface StringPress {
  x: number | null;
  bendZ: number;
}

/** Strings held down by the pressing fingers. */
export function stringPresses(fs: FingerState[]): StringPress[] {
  const out: StringPress[] = Array.from({ length: 7 }, () => ({ x: null, bendZ: 0 }));
  for (let f = 1; f <= 4; f++) {
    const s = fs[f];
    if (!s?.pressing || !s.placement) continue;
    const p = s.placement;
    for (let k = p.coverFrom; k <= p.string; k++) {
      const cur = out[k];
      const x = s.contact.x;
      if (cur.x === null || x > cur.x) out[k] = { x, bendZ: k === p.string && !p.flat ? s.contact.z - stringZ(k, x) : 0 };
    }
  }
  return out;
}
