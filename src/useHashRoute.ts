import { useEffect, useState } from 'react';

export const VIEWS = ['library', 'spells', 'characters', 'help'] as const;
export type View = (typeof VIEWS)[number];

export interface Route {
  view: View;
  /** Path segments after the view, e.g. ['<character id>', 'traits']. */
  parts: string[];
}

// a stray % in a hand-typed or damaged link must not take the app down
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const parse = (): Route => {
  const [head, ...parts] = location.hash.replace(/^#\/?/, '').split('/').map(decode);
  const view = (VIEWS as readonly string[]).includes(head) ? (head as View) : 'library';
  return { view, parts: parts.filter(Boolean) };
};

// Where you were on each page visited. Going back builds the page anew, so its scroll position
// is kept here: every history entry gets a number in history.state, and the position goes with it.
const stamped = (): number | undefined => history.state?.n;
let entry = stamped() ?? 0;
const positions = new Map<number, number>();
const stamp = () => history.replaceState({ ...history.state, n: entry }, '');
stamp();

window.addEventListener('scroll', () => positions.set(entry, scrollY), { passive: true });

window.addEventListener('hashchange', (e) => {
  const n = stamped();
  // our own event after a replaceState (a sheet tab): still the same entry
  if (!e.oldURL) {
    if (n === undefined) stamp();
    return;
  }
  if (n !== undefined) {
    entry = n;
    const y = positions.get(n);
    if (y !== undefined) scrollBackTo(y);
  } else {
    entry++;
    stamp();
    positions.set(entry, scrollY);
  }
});

/**
 * The page fills in bit by bit (the database, the library), and on a slow phone the page you
 * left is still on screen for a moment: hold the position until it has kept for half a second
 * after the page settled. The first touch, key or scroll of your own ends it.
 */
function scrollBackTo(y: number) {
  const start = performance.now();
  let since = 0;
  let height = 0;
  let stop = false;
  const cancel = () => (stop = true);
  const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'hashchange'];
  inputs.forEach((t) => window.addEventListener(t, cancel, { passive: true, once: true }));
  let last = start;
  const step = () => {
    const now = performance.now();
    const h = document.documentElement.scrollHeight;
    // a new height, a slip, or a frame that took long (still busy building): count anew
    if (h !== height || Math.abs(scrollY - y) >= 2 || now - last > 100) since = now;
    height = h;
    last = now;
    if (!stop) {
      if (Math.abs(scrollY - y) >= 2) window.scrollTo(0, y);
      if (now - since < 500 && now - start < 8000) return void requestAnimationFrame(step);
    }
    inputs.forEach((t) => window.removeEventListener(t, cancel));
  };
  requestAnimationFrame(step);
}

/** A Back button: to the page you came from, or to `home` when this one was opened directly. */
export const goBack = (home: string) => {
  if (entry > 0) history.back();
  else go(home);
};

/** Route from the URL hash (#/characters/<id>/<tab>), so back and links work. */
export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (...segments: string[]) => {
  location.hash = '#/' + segments.map(encodeURIComponent).join('/');
};
