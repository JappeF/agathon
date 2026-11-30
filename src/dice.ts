import { useEffect, useState } from 'react';
import { HEALTH_LEVELS, woundLevel, type Character } from './character';
import { highestRank } from './library/search';
import type { Combo } from './library/data';
import type { Sphere } from './types';

/**
 * Rolls in the app, for when there is no table (a game on Discord) or no dice at hand.
 * Nothing is decided or spent for the player: a roll shows its dice, what they make and,
 * for magick, the Paradox the book says it brings. Willpower, Quintessence and Paradox stay
 * the player's to mark on the sheet. The tray also works as a calculator: it says how many
 * dice at what difficulty before anything is rolled.
 *
 * M20's dice (page numbers as printed):
 * - d10s against a difficulty; each die at or above it is a success, each 1 takes one away.
 * - No success rolled and a 1 among the dice: a botch (p. 393).
 * - A specialty (on a trait or Sphere of four dots or more): every 10 counts as two successes (pp. 274, 512).
 * - Willpower: one automatic success, declared before the roll; it also keeps a roll from
 *   botching (pp. 330, 395). One point per turn.
 * - Wound penalties take dice from the pool; incapacitated, nothing can be done (p. 334).
 * - Magick rolls Arete against the highest Sphere +3 (coincidental), +4 (vulgar) or +5
 *   (vulgar with witnesses), at least 3. The book keeps modifiers within +3 / -3; the tray
 *   lets the difficulty be set freely, as the Storyteller says. Quintessence lowers it one
 *   per point, at most 3 (more only to cancel a raise). Past 10 every step asks one more
 *   success (p. 536).
 * - Paradox: vulgar magick brings one point; a botch brings one per dot of the highest Sphere
 *   (coincidental), one plus that (vulgar), or two plus twice that (with witnesses). More than
 *   five and the Storyteller may roll for a backlash (p. 501).
 */

export type CastMode = 'coincidental' | 'vulgar' | 'witnessed';
export const CAST_MODES: { id: CastMode; label: string; add: number }[] = [
  { id: 'coincidental', label: 'Coincidental', add: 3 },
  { id: 'vulgar', label: 'Vulgar', add: 4 },
  { id: 'witnessed', label: 'With witnesses', add: 5 },
];

export interface PoolPart {
  name: string;
  dice: number;
}

export interface RollSpec {
  /** a new key starts the tray afresh */
  key: string;
  characterId: string;
  label: string;
  parts: PoolPart[];
  /** a plain roll's difficulty; magick works its own out */
  difficulty: number;
  /** whether the wound penalty counts at first (not on a Willpower roll) */
  wounds: boolean;
  /** specialties that could apply, "Brawl: Dirty Fighting" */
  specialties?: string[];
  /** the traits tapped on the sheet that make this pool (they show as picked there) */
  picks?: string[];
  magick?: {
    highest: number;
    mode: CastMode;
    /** no spell behind it (Arete tapped on the sheet): the highest Sphere is picked in the tray */
    free?: boolean;
  };
  note?: string;
}

export interface RollOptions {
  difficulty: number;
  extra: number;
  specialty: boolean;
  willpower: boolean;
  wounds: boolean;
  /** magick */
  mode?: CastMode;
  highest?: number;
  modifier?: number;
  quintessence?: number;
}

export interface Roll {
  id: number;
  at: number;
  label: string;
  /** "Dexterity 3 + Brawl 2, wounds -1" */
  expr: string;
  difficulty: number;
  dice: number[];
  successes: number;
  botch: boolean;
  willpower: boolean;
  specialty: boolean;
  /** "3 successes", "Failure", "Botch" */
  result: string;
  notes: string[];
  tone: 'good' | 'bad' | 'botch';
}

// ---------- the tray: one for the whole app ----------

let traySpec: RollSpec | null = null;
const trayListeners = new Set<(s: RollSpec | null) => void>();

export function openTray(spec: RollSpec) {
  traySpec = spec;
  trayListeners.forEach((l) => l(traySpec));
}

export function closeTray() {
  traySpec = null;
  trayListeners.forEach((l) => l(traySpec));
}

export function useTray(): RollSpec | null {
  const [s, setS] = useState(traySpec);
  useEffect(() => {
    trayListeners.add(setS);
    setS(traySpec);
    return () => {
      trayListeners.delete(setS);
    };
  }, []);
  return s;
}

// ---------- the rolls made, newest first (kept for this visit only) ----------

let nextId = 1;
let rolls: Roll[] = [];
const rollListeners = new Set<(r: Roll[]) => void>();

export function clearRolls() {
  rolls = [];
  rollListeners.forEach((l) => l(rolls));
}

export function useRolls(): Roll[] {
  const [r, setR] = useState(rolls);
  useEffect(() => {
    rollListeners.add(setR);
    setR(rolls);
    return () => {
      rollListeners.delete(setR);
    };
  }, []);
  return r;
}

// ---------- the rules ----------

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const signed = (n: number) => (n < 0 ? `${n}` : `+${n}`);

/** The wound penalty now: 0, -1 ... -5, or null when incapacitated. */
export function woundPenalty(c: Pick<Character, 'health'>): number | null {
  const worst = woundLevel(c);
  return worst < 0 ? 0 : HEALTH_LEVELS[worst].penalty;
}

/** The dice a pool comes to (never below 0). */
export function poolSize(spec: RollSpec, o: Pick<RollOptions, 'extra' | 'wounds'>, penalty: number | null): number {
  const base = spec.parts.reduce((n, p) => n + p.dice, 0) + o.extra;
  return Math.max(0, base + (o.wounds && penalty ? penalty : 0));
}

/** The base difficulty of a casting: highest Sphere +3 / +4 / +5, at least 3. */
export const baseDifficulty = (highest: number, mode: CastMode) => Math.max(3, highest + CAST_MODES.find((m) => m.id === mode)!.add);

/**
 * A casting's difficulty: the base, the Storyteller's adjustment (set freely in the tray: the
 * Storyteller's word counts, not a cap), then Quintessence; never below 3. Past 10 the roll
 * stays at 10 and each step asks one more success.
 */
export function castDifficulty(highest: number, mode: CastMode, adjust: number, quintessence: number) {
  const base = baseDifficulty(highest, mode);
  const total = Math.max(3, base + adjust - quintessence);
  return { base, total, difficulty: Math.min(10, total), extra: Math.max(0, total - 10) };
}

/**
 * Quintessence worth spending: at most 3 points' worth below the difficulty, more only to
 * cancel a raise (p. 537), never below 3, and no more than the wheel holds.
 */
export const maxQuintessence = (highest: number, mode: CastMode, adjust: number, held: number) => {
  const before = baseDifficulty(highest, mode) + adjust;
  return Math.max(0, Math.min(held, 3 + Math.max(0, adjust), before - 3));
};

/** Paradox a casting brings, by the chart on M20 p. 501. */
export function paradoxFor(mode: CastMode, highest: number, botch: boolean): number {
  if (botch) return mode === 'coincidental' ? highest : mode === 'vulgar' ? 1 + highest : 2 + 2 * highest;
  return mode === 'coincidental' ? 0 : 1;
}

/**
 * What a roll of d10s makes: successes (the Willpower one included) and whether it botched.
 * Pure, so the rules can be read here in one place.
 */
export function scoreDice(dice: number[], difficulty: number, o: { specialty: boolean; willpower: boolean }) {
  const hits = dice.filter((d) => d >= difficulty).length + (o.specialty ? dice.filter((d) => d === 10).length : 0);
  const ones = dice.filter((d) => d === 1).length;
  const rolled = Math.max(0, hits - ones);
  const botch = !o.willpower && hits === 0 && ones > 0;
  return { successes: rolled + (o.willpower ? 1 : 0), botch };
}

const d10 = () => {
  // crypto's random numbers, the top sliver rejected so every face is equally likely
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0] < 4294967290) return 1 + (a[0] % 10);
  }
};

/** Roll a pool now; `dice` only for tests. */
export function rollPool(spec: RollSpec, o: RollOptions, penalty: number | null, dice?: number[]): Roll {
  const size = poolSize(spec, o, penalty);
  const parts = spec.parts.map((p) => `${p.name} ${p.dice}`).join(' + ');
  const mods = [o.extra ? `${signed(o.extra)} dice` : '', o.wounds && penalty ? `wounds ${penalty}` : ''].filter(Boolean).join(', ');
  const magick = spec.magick && o.mode !== undefined && o.highest !== undefined;
  const cast = magick ? castDifficulty(o.highest!, o.mode!, o.modifier ?? 0, o.quintessence ?? 0) : null;
  const difficulty = cast ? cast.difficulty : o.difficulty;
  const rolled = dice ?? Array.from({ length: Math.min(size, 40) }, d10);
  const scored = scoreDice(rolled, difficulty, { specialty: o.specialty, willpower: o.willpower });
  const need = cast?.extra ?? 0;
  const net = scored.successes - need;
  const notes: string[] = [];
  if (need && !scored.botch) notes.push(`${plural(need, 'success', 'successes')} taken by the difficulty past 10`);
  if (cast) {
    const p = paradoxFor(o.mode!, o.highest!, scored.botch);
    if (p) notes.push(`${o.mode === 'coincidental' ? 'A coincidental botch' : scored.botch ? `A ${o.mode === 'witnessed' ? 'witnessed vulgar' : 'vulgar'} botch` : 'Vulgar magick'}: ${p} Paradox${p > 5 ? ', and the Storyteller may roll for a backlash' : ''}`);
  }
  const spent = [o.willpower ? '1 Willpower' : '', o.quintessence ? `${o.quintessence} Quintessence` : ''].filter(Boolean);
  if (spent.length) notes.push(`Spent ${spent.join(' and ')}: mark it on the sheet`);
  const roll: Roll = {
    id: nextId++,
    at: Date.now(),
    label: spec.label,
    expr: `${parts}${mods ? `, ${mods}` : ''}`,
    difficulty,
    dice: rolled,
    successes: Math.max(0, net),
    botch: scored.botch,
    willpower: o.willpower,
    specialty: o.specialty,
    result: scored.botch ? 'Botch' : net <= 0 ? 'Failure' : plural(net, 'success', 'successes'),
    notes,
    tone: scored.botch ? 'botch' : net > 0 ? 'good' : 'bad',
  };
  rolls = [roll, ...rolls].slice(0, 12);
  rollListeners.forEach((l) => l(rolls));
  return roll;
}

// ---------- the pools the app offers ----------

/** Specialties on traits (or Spheres) of four dots or more: they count. */
export function specialtiesOf(c: Character, names: string[], rating: (n: string) => number): string[] {
  return names.filter((n) => rating(n) >= 4 && c.specialties[n]?.trim()).map((n) => `${n}: ${c.specialties[n].trim()}`);
}

/** A casting of a library way or a spell idea's Spheres. */
export function castSpec(c: Character, label: string, combo: Combo, mode: CastMode, key: string): RollSpec {
  const used = Object.keys(combo.spheres) as Sphere[];
  return {
    key: `cast:${c.id}:${key}:${mode}`,
    characterId: c.id,
    label,
    parts: [{ name: 'Arete', dice: c.arete }],
    difficulty: 6,
    wounds: true,
    specialties: specialtiesOf(c, used, (s) => c.spheres[s as Sphere] ?? 0),
    magick: { highest: highestRank(combo), mode },
  };
}

/** Arete on its own, for a spell the app doesn't know: the highest Sphere is set in the tray. */
export function areteSpec(c: Character): RollSpec {
  const top = Math.max(1, ...Object.values(c.spheres));
  return {
    key: `arete:${c.id}`,
    characterId: c.id,
    label: 'Magick',
    parts: [{ name: 'Arete', dice: c.arete }],
    difficulty: 6,
    wounds: true,
    // any Sphere at four or more may have a specialty that fits the spell
    specialties: specialtiesOf(c, Object.keys(c.spheres), (s) => c.spheres[s as Sphere] ?? 0),
    magick: { highest: Math.min(5, top), mode: 'coincidental', free: true },
  };
}
