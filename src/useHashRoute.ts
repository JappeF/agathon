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

// the page in the app before this one (oldURL, so a tab set with replaceState counts)
let before = '';
window.addEventListener('hashchange', (e) => {
  const old = e.oldURL ? new URL(e.oldURL).hash : '';
  if (old.startsWith('#/') && old !== location.hash) before = old;
});
/** Where a Back button leads: the page you came from, or `home` when this one was opened directly. */
export const backTo = (home: string) => before || home;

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
