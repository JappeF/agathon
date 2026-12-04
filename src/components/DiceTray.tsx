import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Character } from '../character';
import type { Combo } from '../library/data';
import { difficulties } from '../library/search';
import {
  CAST_MODES,
  castDifficulty,
  castSpec,
  clearRolls,
  closeTray,
  maxQuintessence,
  openTray,
  plural,
  poolSize,
  rollPool,
  useRolls,
  useTray,
  woundPenalty,
  type CastMode,
  type Roll,
  type RollSpec,
} from '../dice';

/** A d10 seen from above: a kite with its facets. */
export function D10Icon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="d10">
      <path d="M12 2.5 L21 10 L12 21.5 L3 10 Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M3 10 L12 13.5 L21 10 M12 13.5 V21.5 M8 6.2 L12 13.5 L16 6.2" fill="none" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" opacity="0.55" />
    </svg>
  );
}

/** A small d10 beside something on the sheet: it puts that roll in the tray. */
export function DieButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="die-btn" aria-label={label} title={label} onClick={onClick}>
      <D10Icon />
    </button>
  );
}

/**
 * The three base difficulties of a way to cast something. With a character they are
 * buttons: each opens the tray for that casting.
 */
export function CastDifficulties({ combo, character, label, rollKey }: { combo: Combo; character?: Character | null; label: string; rollKey: string }) {
  const d = difficulties(combo);
  const value = { coincidental: d.coincidental, vulgar: d.vulgar, witnessed: d.witnessed };
  if (!character)
    return (
      <div className="difficulty">
        {CAST_MODES.map((m) => (
          <span key={m.id}>
            {m.label} <strong>{value[m.id]}</strong>
          </span>
        ))}
      </div>
    );
  return (
    <div className="difficulty">
      {CAST_MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          className="diff-roll"
          aria-label={`Roll it ${m.label.toLowerCase()}, difficulty ${value[m.id]}`}
          title={`Roll it ${m.label.toLowerCase()}`}
          onClick={() => openTray(castSpec(character, label, combo, m.id, rollKey))}
        >
          {m.label} <strong>{value[m.id]}</strong>
          <D10Icon size={15} />
        </button>
      ))}
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// minus and plus as drawn lines, the same size and weight (a typed "-" came out smaller)
const sign = (d: string) => (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const MINUS = sign('M3 8h10');
const PLUS = sign('M3 8h10M8 3v10');

function Stepper({ label, value, shown, min, max, onChange }: { label: string; value: number; shown?: string; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <span className="tray-step" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" aria-label={`${label} down`} disabled={value <= min} onClick={() => onChange(clamp(value - 1, min, max))}>
        {MINUS}
      </button>
      <b className="tray-num">{shown ?? value}</b>
      <button type="button" aria-label={`${label} up`} disabled={value >= max} onClick={() => onChange(clamp(value + 1, min, max))}>
        {PLUS}
      </button>
    </span>
  );
}

/**
 * Minimized: the tray as one bar, so the sheet under it can be scrolled and tapped. Each new
 * pool mounts the tray afresh, so the flag lives here: it stays small while traits are tapped,
 * and the next tray after closing opens full. Per visit, nothing stored.
 */
let minimized = false;

/** The tray as the app shows it: whatever was last put in it, for as long as it's open. */
export function DiceTray() {
  const spec = useTray();
  useEffect(() => {
    if (!spec) minimized = false;
  }, [spec]);
  if (!spec) return null;
  return <Tray key={spec.key} spec={spec} />;
}

const CHEVRON = (d: string) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const CROSS = CHEVRON('M4 4l8 8M12 4l-8 8');

const signedNum = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/**
 * The dice tray, bottom right (above the nav on a phone): the pool, what can change it,
 * Roll, and the roll it made with the ones before. Nothing on the sheet changes when you
 * roll; spending stays yours to mark.
 */
function Tray({ spec }: { spec: RollSpec }) {
  const c = useLiveQuery(() => db.characters.get(spec.characterId), [spec.characterId]);
  const magick = spec.magick;
  const [difficulty, setDifficulty] = useState(spec.difficulty);
  const [extra, setExtra] = useState(0);
  const [specialty, setSpecialty] = useState(false);
  const [willpower, setWillpower] = useState(false);
  const [wounds, setWounds] = useState(spec.wounds);
  const [mode, setMode] = useState<CastMode>(magick?.mode ?? 'coincidental');
  const [highest, setHighest] = useState(magick?.highest ?? 1);
  // the Storyteller's raise or bonus on a casting, set through its difficulty
  const [adjust, setAdjust] = useState(0);
  const [quint, setQuint] = useState(0);
  const [earlier, setEarlier] = useState(false);
  const [fresh, setFresh] = useState(0);
  // the last roll made in this tray: the bar shows only that, never a roll of another pool
  const [own, setOwn] = useState(0);
  const [mini, setMiniState] = useState(minimized);
  const setMini = (m: boolean) => setMiniState((minimized = m));
  const rolls = useRolls();

  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(0), 700);
    return () => clearTimeout(t);
  }, [fresh]);
  // Escape puts the tray away first, before a dialog under it hears the key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      closeTray();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // the page keeps room under its end for the tray
  useEffect(() => {
    document.documentElement.classList.add('tray-open');
    return () => document.documentElement.classList.remove('tray-open');
  }, []);
  // minimized, the page needs only a little room
  useEffect(() => {
    document.documentElement.classList.toggle('tray-mini', mini);
    return () => document.documentElement.classList.remove('tray-mini');
  }, [mini]);

  const penalty = c ? woundPenalty(c) : 0;
  // unknown until the character has loaded: no "none left" flashing by
  const wpLeft = c ? Math.max(0, c.willpower - c.willpowerSpent) : null;
  const size = poolSize(spec, { extra, wounds }, penalty);
  const out = wounds && penalty === null;
  const qMax = magick ? maxQuintessence(highest, mode, adjust, c?.quintessence ?? 0) : 0;
  const q = Math.min(quint, qMax);
  const cast = magick ? castDifficulty(highest, mode, adjust, q) : null;
  const [last, ...older] = rolls;
  const roll = () => {
    const r = rollPool(
      spec,
      { difficulty, extra, specialty, willpower, wounds, ...(magick ? { mode, highest, modifier: adjust, quintessence: q } : {}) },
      penalty,
    );
    setFresh(r.id);
    setOwn(r.id);
  };
  const canRoll = !out && size > 0;
  const close = (
    <button type="button" className="tray-icon tray-close" aria-label="Put the dice away" title="Put the dice away" onClick={closeTray}>
      {CROSS}
    </button>
  );

  if (mini) {
    const mine = rolls.find((r) => r.id === own);
    return (
      <aside className="dice-tray mini" aria-label="Dice">
        <button type="button" className="tray-title tray-title-btn" title="Show the dice" onClick={() => setMini(false)}>
          <D10Icon size={18} />
          <span>{spec.label}</span>
        </button>
        <span className="tray-mini-out" aria-live="polite">
          {mine && <b className={`tray-mini-result ${mine.tone}${fresh === mine.id ? ' fresh' : ''}`}>{mine.result}</b>}
        </span>
        <button type="button" className="btn btn-gold tray-roll-mini" disabled={!canRoll} onClick={roll}>
          {canRoll ? `Roll ${size}` : 'No dice'}
        </button>
        <button type="button" className="tray-icon tray-min" aria-label="Show the dice" title="Show the dice" aria-expanded={false} onClick={() => setMini(false)}>
          {CHEVRON('M4 10l4-4 4 4')}
        </button>
        {close}
      </aside>
    );
  }

  return (
    <aside className="dice-tray" aria-label="Dice">
      <div className="tray-head">
        <span className="tray-title">
          <D10Icon size={18} />
          <span>{spec.label}</span>
        </span>
        <span className="tray-head-btns">
          <button type="button" className="tray-icon tray-min" aria-label="Minimize the dice" title="Minimize the dice" aria-expanded={true} onClick={() => setMini(true)}>
            {CHEVRON('M4 6l4 4 4-4')}
          </button>
          {close}
        </span>
      </div>
      <p className="tray-pool">
        {c && c.name !== spec.label && <span className="tray-who">{c.name}: </span>}
        {spec.parts.map((p, i) => (
          <span key={p.name + i}>
            {i > 0 && ' + '}
            {p.name} <b>{p.dice}</b>
          </span>
        ))}
      </p>
      {spec.note && <p className="tray-note">{spec.note}</p>}

      {magick && (
        <div className="tray-modes" role="group" aria-label="How it is cast">
          {CAST_MODES.map((m) => (
            <button key={m.id} type="button" className={`tray-mode${mode === m.id ? ' on' : ''}`} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      )}
      <div className="tray-controls">
        {magick?.free && <Stepper label="Highest Sphere" value={highest} min={1} max={5} onChange={setHighest} />}
        {/* always settable: the Storyteller's word counts. For magick it starts at the base and
            past 10 each step asks one more success */}
        {cast ? (
          <Stepper
            label="Difficulty"
            value={cast.total}
            shown={cast.extra ? `10+${cast.extra}` : String(cast.total)}
            min={3}
            max={15}
            onChange={(v) => setAdjust(adjust + v - cast.total)}
          />
        ) : (
          <Stepper label="Difficulty" value={difficulty} min={2} max={10} onChange={setDifficulty} />
        )}
        {magick && <Stepper label="Quintessence" value={q} min={0} max={qMax} onChange={setQuint} />}
        <Stepper label="Dice" value={extra} shown={signedNum(extra)} min={-20} max={20} onChange={setExtra} />
      </div>
      {cast && (
        <p className="tray-diff">
          Highest Sphere {highest} {signedNum(CAST_MODES.find((m) => m.id === mode)!.add)}
          {adjust ? `, Storyteller ${signedNum(adjust)}` : ''}
          {q ? `, Quintessence -${q}` : ''}
          {cast.extra > 0 && `: difficulty 10 and ${plural(cast.extra, 'more success', 'more successes')}`}
        </p>
      )}
      <div className="tray-ticks">
        {spec.specialties?.length ? (
          <label className="check tray-tick">
            <input type="checkbox" checked={specialty} onChange={(e) => setSpecialty(e.target.checked)} />
            <span>
              {spec.specialties.join(', ')} <small>(a 10 counts twice)</small>
            </span>
          </label>
        ) : null}
        <label className="check tray-tick">
          <input type="checkbox" checked={willpower} disabled={!willpower && wpLeft === 0} onChange={(e) => setWillpower(e.target.checked)} />
          <span>
            Willpower <small>{wpLeft === 0 ? '(none left)' : '(one sure success)'}</small>
          </span>
        </label>
        {penalty !== 0 && (
          <label className="check tray-tick">
            <input type="checkbox" checked={wounds} onChange={(e) => setWounds(e.target.checked)} />
            <span>
              Wounds <small>({penalty === null ? 'incapacitated' : penalty})</small>
            </span>
          </label>
        )}
      </div>
      <button type="button" className="btn btn-gold tray-roll" disabled={!canRoll} onClick={roll}>
        {out ? 'Incapacitated: no actions' : size > 0 ? `Roll ${plural(size, 'die', 'dice')}` : 'No dice left'}
      </button>

      {last && (
        <div className="tray-result" aria-live="polite">
          <RollView r={last} fresh={fresh === last.id} named={last.label !== spec.label} />
          <div className="tray-actions">
            {older.length > 0 && (
              <button type="button" className="tray-link" aria-expanded={earlier} onClick={() => setEarlier(!earlier)}>
                {earlier ? 'Fewer' : `${older.length} earlier`}
              </button>
            )}
            <button type="button" className="tray-link" onClick={clearRolls}>
              Clear
            </button>
          </div>
          {earlier && (
            <ul className="tray-earlier">
              {older.map((r) => (
                <li key={r.id} className={r.tone}>
                  <span>{r.label}</span>
                  <b>{r.result}</b>
                  <small>{r.dice.join(' ')}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}

/** One roll: the dice as faces (successes gold, 10s bright, 1s Paradox pink), then what they make. */
function RollView({ r, fresh, named }: { r: Roll; fresh: boolean; named: boolean }) {
  const top = Math.min(10, r.difficulty);
  return (
    <div className={`tray-roll-view ${r.tone}${fresh ? ' fresh' : ''}`} data-roll={r.id}>
      <div className="dice-row" aria-label={`Rolled ${r.dice.join(', ')}`}>
        {r.dice.map((d, i) => (
          <span key={i} className={`die ${d === 1 ? 'one' : d >= top ? (d === 10 ? 'ten' : 'hit') : 'miss'}`} style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
            {d}
          </span>
        ))}
        {r.willpower && <span className="die wp">WP</span>}
      </div>
      <p className="roll-result">{r.result}</p>
      <p className="roll-expr">
        {named && `${r.label}, `}
        {r.expr}, difficulty {r.difficulty}
        {r.specialty && ', specialty'}
      </p>
      {r.notes.map((n) => (
        <p key={n} className="roll-note">
          {n}
        </p>
      ))}
    </div>
  );
}
