// The dice tray: pools from the sheet, castings from the library, favorites and spell
// ideas, M20's scoring (specialty, botch, Willpower, wounds, the casting difficulty and its
// Paradox) and that nothing is spent for the player. The dice are loaded here: the page's
// random numbers come from a queue the checks fill, so every outcome is known.
// Needs `npm run preview` on :4173, or BASE=https://agathon.pages.dev.
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';

const BASE = process.env.BASE ?? 'http://localhost:4173';
await mkdir('shots', { recursive: true });

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed++;
};

const demo = {
  app: 'agathon',
  kind: 'characters',
  version: 1,
  exportedAt: '2026-11-30',
  characters: [
    {
      name: 'Dice test',
      // long enough to wrap in its column, beside a short one
      concept: 'Hedge-wizard of the old quarter',
      affiliation: 'Traditions',
      traits: { Strength: 2, Dexterity: 3, Stamina: 2, Charisma: 2, Manipulation: 2, Appearance: 2, Perception: 3, Intelligence: 4, Wits: 3, Esoterica: 4, Occult: 2 },
      // Esoterica's counts (four dots); Forces' doesn't (three)
      specialties: { Esoterica: 'Hermetic sigils', Forces: 'Fire and lightning' },
      spheres: { Correspondence: 2, Entropy: 1, Forces: 3, Life: 1, Matter: 1, Mind: 3, Prime: 2, Spirit: 0, Time: 1 },
      arete: 4,
      willpower: 7,
      willpowerSpent: 2,
      quintessence: 6,
      paradox: 2,
      health: ['', '', '', '', '', '', ''],
      backgrounds: [{ name: 'Avatar', rating: 3 }],
      otherTraits: [{ name: 'Energy Weapons', rating: 2 }],
      pinned: ['conjure-fire-or-pulse-cannon-blast'],
    },
  ],
};
const link = `${BASE}/#import=1.${deflateRawSync(Buffer.from(JSON.stringify(demo))).toString('base64url')}`;

const browser = await chromium.launch({ channel: 'msedge', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
// loaded dice: window.__faces is a queue of faces (1-10) the next d10s show
await ctx.addInitScript(() => {
  window.__faces = [];
  const real = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = (a) => {
    if (a instanceof Uint32Array && a.length === 1 && window.__faces.length) {
      a[0] = window.__faces.shift() - 1;
      return a;
    }
    return real(a);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = '.update-toast { display: none !important; }';
    document.head.append(st);
  });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));

const load = (faces) => page.evaluate((f) => (window.__faces = f), faces);
const tray = () => page.locator('.dice-tray');
const trayText = async (sel) => ((await page.locator(`.dice-tray ${sel}`).first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const roll = async (faces) => {
  await load(faces);
  await page.click('.dice-tray .tray-roll');
  await page.waitForTimeout(100);
  return trayText('.roll-result');
};
// a trait under the tray: bring it to the top of the window first, as a player would scroll
const pickTrait = async (name) => {
  const el = page.locator(`.trait-pick:text-is("${name}")`);
  await el.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await el.click();
};
const tick = async (label, on = true) => {
  const box = page.locator(`.dice-tray .tray-tick:has-text("${label}") input`);
  if ((await box.isChecked()) !== on) await box.click();
};

await page.goto(link, { waitUntil: 'networkidle' });
await page.waitForSelector('.modal');
await page.click('.modal .btn-gold');
await page.waitForSelector('.sheet-name');
const id = decodeURIComponent(/#\/characters\/([^/]+)/.exec(page.url())[1]);
const goTab = async (tab) => {
  await page.goto(`${BASE}/#/characters/${encodeURIComponent(id)}/${tab}`);
  await page.waitForSelector('.tab-body');
};

// ---------- the sheet: an Attribute and an Ability ----------
await goTab('traits');
check('play mode: the hint says a name rolls it', (await page.textContent('.roll-hint').catch(() => '')).includes('Tap an Attribute'));
await pickTrait('Intelligence');
check('a tapped Attribute opens the tray', await tray().isVisible());
check('the tray shows the pool', (await trayText('.tray-pool')).includes('Intelligence 4'), await trayText('.tray-pool'));
check('the hint goes once a trait is tapped', (await page.$('.roll-hint')) === null);
await pickTrait('Esoterica');
check('an Ability joins it', (await trayText('.tray-title')) === 'Intelligence + Esoterica', await trayText('.tray-title'));
check('both rows show as picked', (await page.$$('.trait-row.picked')).length === 2);
check('8 dice to roll', (await trayText('.tray-roll')) === 'Roll 8 dice', await trayText('.tray-roll'));
check('the specialty is offered (Esoterica 4)', (await trayText('.tray-ticks')).includes('Esoterica: Hermetic sigils'));
check('no wounds tick when unhurt', !(await trayText('.tray-ticks')).includes('Wounds'));
await pickTrait('Wits');
check('a second Attribute takes the first one`s place', (await trayText('.tray-title')) === 'Wits + Esoterica', await trayText('.tray-title'));
await pickTrait('Intelligence');

// scoring: difficulty 6; 10 10 7 6 1 3 2 4 = 4 hits - 1 one = 3; a specialty adds the two 10s
let r = await roll([10, 10, 7, 6, 1, 3, 2, 4]);
check('successes count, a 1 takes one away', r === '3 successes', r);
await tick('Esoterica');
r = await roll([10, 10, 7, 6, 1, 3, 2, 4]);
check('a specialty makes each 10 count twice', r === '5 successes', r);
await tick('Esoterica', false);
check('the dice show as faces', (await page.$$('.dice-tray .tray-roll-view .die')).length === 8);
check(
  'a number sits in the middle of its circle',
  await page.$$eval('.dice-tray .tray-roll-view .die', (ds) =>
    ds.every((d) => {
      const r = d.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(d);
      const t = range.getBoundingClientRect();
      return Math.abs(t.x + t.width / 2 - (r.x + r.width / 2)) <= 1 && Math.abs(t.y + t.height / 2 - (r.y + r.height / 2)) <= 1.5;
    }),
  ),
);
check('a 10 shows gold, a 1 pink', (await page.$$('.dice-tray .die.ten')).length === 2 && (await page.$$('.dice-tray .die.one')).length === 1);
r = await roll([1, 2, 3, 4, 5, 2, 3, 4]);
check('no success and a 1: a botch', r === 'Botch', r);
r = await roll([2, 2, 3, 4, 5, 2, 3, 4]);
check('no success, no 1: a failure', r === 'Failure', r);
await page.click('.dice-tray .tray-step[aria-label="Difficulty"] button[aria-label="Difficulty up"]');
r = await roll([6, 6, 7, 2, 2, 2, 2, 2]);
check('the difficulty stepper counts (7: only the 7)', r === '1 success', r);
const wpBefore = await page.textContent('.vitals-bar');
await tick('Willpower');
r = await roll([1, 2, 3, 4, 5, 2, 3, 4]);
check('Willpower: one sure success, and no botch', r === '1 success', r);
check('Willpower shows as a die', (await page.$$('.dice-tray .die.wp')).length === 1);
check('it says what to mark', (await trayText('.roll-note')).includes('Spent 1 Willpower'), await trayText('.roll-note'));
check('nothing is spent for the player', (await page.textContent('.vitals-bar')) === wpBefore);
check('earlier rolls are kept', (await trayText('.tray-actions')).includes('earlier'));
await page.click('.dice-tray .tray-link:has-text("earlier")');
check('and listed', (await page.$$('.dice-tray .tray-earlier li')).length >= 5);
await page.click('.dice-tray .tray-link:has-text("Fewer")');
await page.screenshot({ path: 'shots/dice-traits.png' });

// the tray on a phone: inside the window, above the nav, nothing sideways
{
  const box = await tray().boundingBox();
  const nav = await page.locator('.app-nav').boundingBox();
  check('phone: the tray sits above the nav', box && nav && box.y + box.height <= nav.y + 1, JSON.stringify({ box, nav }));
  check('phone: no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

// minimized: one bar in the same place, the sheet free under it
await page.click('.dice-tray .tray-min');
{
  const box = await tray().boundingBox();
  const nav = await page.locator('.app-nav').boundingBox();
  check('minimized: one bar above the nav', (await tray().getAttribute('class')).includes('mini') && box.height < 70 && box.y + box.height <= nav.y + 1, JSON.stringify(box));
  check('minimized: it shows the last roll made here', (await trayText('.tray-mini-result')) === '1 success', await trayText('.tray-mini-result'));
  const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.app-main')).paddingBottom));
  check('minimized: the page keeps only a little room', pad < 200, `${pad}px`);
}
await pickTrait('Occult');
check('a new pool keeps it minimized', (await tray().getAttribute('class')).includes('mini') && (await trayText('.tray-title')) === 'Intelligence + Occult', await trayText('.tray-title'));
check('no roll of another pool in the bar', (await page.$('.dice-tray .tray-mini-result')) === null);
await load([8, 8, 8, 2, 2, 2]);
await page.click('.dice-tray .tray-roll-mini');
await page.waitForTimeout(100);
check('it rolls from the bar', (await trayText('.tray-mini-result')) === '3 successes', await trayText('.tray-mini-result'));
await page.screenshot({ path: 'shots/dice-mini.png' });
await page.setViewportSize({ width: 320, height: 700 });
check(
  '320px: the bar fits, its buttons whole and on one line',
  await page.$eval('.dice-tray.mini', (t) => {
    const box = t.getBoundingClientRect();
    const kids = [...t.querySelectorAll('button, .tray-mini-result')].map((k) => k.getBoundingClientRect());
    return box.right <= innerWidth && kids.every((k) => k.left >= box.left && k.right <= box.right + 0.5 && Math.abs(k.top + k.height / 2 - (box.top + box.height / 2)) < 3);
  }),
);
await page.screenshot({ path: 'shots/dice-mini-320.png' });
await page.setViewportSize({ width: 390, height: 844 });
await page.click('.dice-tray .tray-min');
check('shown again, with that roll', !(await tray().getAttribute('class')).includes('mini') && (await trayText('.roll-result')) === '3 successes', await trayText('.roll-result'));
await page.click('.dice-tray .tray-min');
await page.click('.dice-tray .tray-close');
await pickTrait('Intelligence');
check('after putting it away the next tray opens full', (await tray().isVisible()) && !(await tray().getAttribute('class')).includes('mini'));

// a secondary Ability rolls as one
await pickTrait('Energy Weapons');
check('a secondary Ability picks like an Ability', (await trayText('.tray-title')) === 'Intelligence + Energy Weapons', await trayText('.tray-title'));
// tapping a picked one again takes it out; the last one out puts the tray away
await pickTrait('Energy Weapons');
await pickTrait('Intelligence');
check('the last trait out puts the tray away', !(await tray().isVisible().catch(() => false)));

// wounds: Injured is -1
await page.evaluate(() => scrollTo(0, 0));
await page.locator('.vitals-bar').first().click();
await page.locator('.vitals-panel .health-box').nth(2).click();
// the sheet saves after a short pause
await page.waitForTimeout(1200);
const hurt = await page.evaluate(async (cid) => {
  const req = indexedDB.open('agathon');
  const db = await new Promise((ok) => (req.onsuccess = () => ok(req.result)));
  return new Promise((ok) => {
    const t = db.transaction('characters').objectStore('characters').get(cid);
    t.onsuccess = () => ok(t.result.health);
  });
}, id).catch(() => null);
if (hurt?.some(Boolean)) {
  await page.waitForTimeout(700);
  await pickTrait('Dexterity');
  await page.waitForTimeout(300);
  check('wounds take dice away', (await trayText('.tray-ticks')).includes('Wounds') && (await trayText('.tray-roll')) === 'Roll 2 dice', `${await trayText('.tray-ticks')} / ${await trayText('.tray-roll')}`);
  await page.click('.dice-tray .tray-close');
} else check('a health box can be marked for the wounds check', false, JSON.stringify(hurt));

// edit mode puts the dice away and the names are plain again
await pickTrait('Wits');
await page.click('.sheet-actions .btn:has-text("Edit")');
check('edit mode puts the tray away', !(await tray().isVisible().catch(() => false)));
check('no trait buttons while editing', (await page.$$('.trait-pick')).length === 0);
await page.click('.sheet-actions .btn:has-text("Done")');

// ---------- Willpower and Arete ----------
await page.click('.die-btn[aria-label="Roll Willpower"]');
check('Willpower rolls its rating', (await trayText('.tray-pool')).includes('Willpower 7'), await trayText('.tray-pool'));
await goTab('magick');
await page.click('.die-btn[aria-label="Roll Arete for a spell"]');
check('Arete opens a casting', (await trayText('.tray-pool')).includes('Arete 4') && (await page.$$('.dice-tray .tray-mode')).length === 3);
check('with the highest Sphere to set', (await trayText('.tray-controls')).includes('Highest Sphere'));
check('its difficulty: highest Sphere 3 +3 = 6', (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '6', await trayText('.tray-diff'));

// ---------- a favorite: Conjure a Fireball (Forces 3, Prime 2) ----------
await page.click('.die-btn[aria-label^="Cast Conjure"]');
check('a favorite opens its casting', (await trayText('.tray-title')).startsWith('Conjure'), await trayText('.tray-title'));
{
  // the steppers line up: every minus in one column, every plus in another
  const xs = await page.$$eval('.dice-tray .tray-step button', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().x)));
  const minus = new Set(xs.filter((_, i) => i % 2 === 0));
  const plus = new Set(xs.filter((_, i) => i % 2 === 1));
  check('the stepper buttons line up in columns', xs.length >= 6 && minus.size === 1 && plus.size === 1, xs.join(' '));
}
check('no highest Sphere to set for a known spell', !(await trayText('.tray-controls')).includes('Highest Sphere'));
check('coincidental: 3 + 3 = 6', (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '6', await trayText('.tray-diff'));
check('a Sphere at three dots: its specialty does not count', !(await trayText('.tray-ticks')).includes('Fire and lightning'));
await page.click('.dice-tray .tray-mode:has-text("Vulgar")');
check('vulgar: 3 + 4 = 7', (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '7', await trayText('.tray-diff'));
await page.click('.dice-tray .tray-mode:has-text("With witnesses")');
check('with witnesses: 3 + 5 = 8', (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '8');
const diffNow = () => trayText('.tray-step[aria-label="Difficulty"] .tray-num');
const up = (label) => page.click(`.dice-tray .tray-step[aria-label="${label}"] button[aria-label="${label} up"]`);
const down = (label) => page.click(`.dice-tray .tray-step[aria-label="${label}"] button[aria-label="${label} down"]`);
for (let i = 0; i < 3; i++) await up('Quintessence');
check('Quintessence lowers it one a point', (await diffNow()) === '5', await diffNow());
check('no more than 3 points of it', await page.locator('.dice-tray button[aria-label="Quintessence up"]').isDisabled());
await down('Difficulty');
check('the difficulty stays settable for magick (the Storyteller says)', (await diffNow()) === '4', `${await diffNow()} / ${await trayText('.tray-diff')}`);
check('and says why', (await trayText('.tray-diff')).includes('Storyteller -1'), await trayText('.tray-diff'));
for (let i = 0; i < 7; i++) await up('Difficulty');
check('past 10 it asks more successes', (await diffNow()) === '10+1' && (await trayText('.tray-diff')).includes('difficulty 10 and 1 more success'), `${await diffNow()} / ${await trayText('.tray-diff')}`);
for (let i = 0; i < 3; i++) await up('Quintessence');
check('more Quintessence may cancel a raise', (await diffNow()) === '8', await diffNow());
// back to the plain base
for (let i = 0; i < 6; i++) await down('Quintessence');
for (let i = 0; i < 6; i++) await down('Difficulty');
check('back at the base', (await diffNow()) === '8', await diffNow());
await page.click('.dice-tray .tray-mode:has-text("Vulgar")');
r = await roll([7, 8, 2, 3]);
check('a vulgar success', r === '2 successes', r);
check('brings 1 Paradox', (await trayText('.roll-note')).includes('Vulgar magick: 1 Paradox'), await trayText('.roll-note'));
r = await roll([1, 2, 3, 4]);
check('a vulgar botch', r === 'Botch', r);
check('brings 1 + highest Sphere Paradox', (await trayText('.roll-note')).includes('A vulgar botch: 4 Paradox'), await trayText('.roll-note'));
await page.click('.dice-tray .tray-mode:has-text("With witnesses")');
r = await roll([1, 2, 3, 4]);
check('a witnessed botch brings 2 + twice the Sphere, and a backlash may come', (await trayText('.roll-note')).includes('8 Paradox, and the Storyteller may roll for a backlash'), await trayText('.roll-note'));
await page.click('.dice-tray .tray-mode:has-text("Coincidental")');
r = await roll([7, 8, 2, 3]);
check('a coincidental success brings none', !(await trayText('.tray-roll-view')).includes('Paradox'), await trayText('.tray-roll-view'));
await page.screenshot({ path: 'shots/dice-magick.png' });

// ---------- the library: the difficulties roll, over the spell's detail ----------
await page.goto(`${BASE}/#/library/conjure-fire-or-pulse-cannon-blast`);
await page.waitForSelector('.detail');
const diffs = await page.$$('.detail .diff-roll');
check('the detail`s difficulties are buttons for the active character', diffs.length === 3);
await page.click('.detail .diff-roll:has-text("Vulgar")');
check('one opens the tray in that way', (await trayText('.tray-mode.on')) === 'Vulgar' && (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '7');
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/dice-detail.png' });
check('the tray sits over the detail', await page.evaluate(() => {
  const t = document.querySelector('.dice-tray').getBoundingClientRect();
  const el = document.elementFromPoint(t.left + t.width / 2, t.top + 10);
  return !!el?.closest('.dice-tray');
}));
await page.keyboard.press('Escape');
check('Escape puts the tray away first', !(await tray().isVisible().catch(() => false)) && (await page.$('.detail')) !== null);
await page.keyboard.press('Escape');
check('and then closes the detail', (await page.$('.detail')) === null);

// ---------- a spell idea's version rolls too ----------
await page.goto(`${BASE}/#/library/conjure-fire-or-pulse-cannon-blast`);
await page.waitForSelector('.detail');
await page.click('.start-spell');
await page.waitForSelector('.dossier');
await page.waitForTimeout(300);
check('a spell idea`s difficulties roll', (await page.$$('.dossier .diff-roll')).length === 3);
await page.click('.dossier .diff-roll:has-text("Coincidental")');
check('as that idea', (await trayText('.tray-pool')).includes('Arete 4') && (await trayText('.tray-step[aria-label="Difficulty"] .tray-num')) === '6', await trayText('.tray-diff'));
await page.click('.dice-tray .tray-close');

// ---------- wide: bottom right, beside the page ----------
await page.setViewportSize({ width: 1280, height: 800 });
await goTab('traits');
await pickTrait('Dexterity');
{
  const box = await tray().boundingBox();
  check('desktop: the tray bottom right, 340px wide', box && Math.abs(box.width - 340) < 2 && box.x + box.width > 1200 && box.y + box.height > 760, JSON.stringify(box));
}
await page.screenshot({ path: 'shots/dice-desktop.png' });
// 320px: still inside
await page.setViewportSize({ width: 320, height: 640 });
await page.waitForTimeout(200);
check('320px: no sideways scroll with the tray open', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
{
  const box = await tray().boundingBox();
  check('320px: the tray fits', box && box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box));
}
await page.screenshot({ path: 'shots/dice-320.png' });

// ---------- the sheet's look, on this same character ----------
await page.click('.dice-tray .tray-close');
await page.setViewportSize({ width: 1300, height: 900 });
await goTab('background');
const idTops = await page.$$eval('.block:has(.fold-btn:text-is("Identity")) .field-value', (vs) => vs.map((v) => Math.round(v.getBoundingClientRect().top)));
check('Identity: values start level when one wraps', idTops.length === 2 && idTops[0] === idTops[1], idTops.join());
const bgBlocks = await page.$$eval('.tab-body .fold-btn', (bs) => bs.map((b) => b.textContent.trim()).join());
check('playing: empty blocks left out', bgBlocks === 'Identity,Backgrounds', bgBlocks);
check('Backgrounds show their number before the dots', (await page.textContent('.trait-row:has-text("Avatar") .trait-num')).trim() === '3');
await page.screenshot({ path: 'shots/look-background.png' });
await goTab('traits');
const rowH = await page.$eval('.trait-row:has(.trait-pick:text-is("Wits"))', (r) => Math.round(r.getBoundingClientRect().height)).catch(() => page.locator('.trait-row:has-text("Wits")').first().evaluate((r) => Math.round(r.getBoundingClientRect().height)));
check('playing: rows of 36px', rowH === 36, `${rowH}px`);
const specGap = await page.$eval('.trait-row .trait-spec', (e) => Math.round(e.closest('.trait-row').getBoundingClientRect().bottom - e.getBoundingClientRect().bottom));
check('a specialty keeps off the line under it', specGap >= 4, `${specGap}px`);
await page.screenshot({ path: 'shots/look-traits.png' });
await goTab('magick');
const edge = await page.$eval('.pin-row', (e) => [getComputedStyle(e, '::before').width, getComputedStyle(e).getPropertyValue('--sp').trim(), /sph-/.test(e.className)].join());
check('a favorite wears its Sphere on the edge, like the library', edge === '3px,#ff7a45,true', edge);
await page.screenshot({ path: 'shots/look-magick.png', fullPage: true });
await page.click('.lock');
const areteTops = await page.$$eval('.arete-row .dot-btn', (ds) => new Set(ds.map((d) => Math.round(d.getBoundingClientRect().top))).size);
check('wide, editing: Arete on one row', areteTops === 1, `${areteTops} rows`);
await page.click('button:has-text("Add line")');
await page.click('button:has-text("Add your own spell")');
const lines = await page.$$eval('.line-edit .text-input', (is) => is.map((i) => Math.round(i.getBoundingClientRect().height)));
check('line fields as tall as the rated ones (38px)', lines.length === 2 && lines.every((h) => h === 38), lines.join());
await page.screenshot({ path: 'shots/look-edit.png', fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await goTab('background');
check('editing: every block is back', (await page.locator('.tab-body .fold-btn').count()) === 8);
for (const w of [390, 320]) {
  await page.setViewportSize({ width: w, height: 844 });
  await goTab('magick');
  const beside = await page.$eval('.wheel', (e) => {
    const s = e.querySelector('.wheel-svg').getBoundingClientRect();
    const b = [...e.querySelectorAll('.step')].map((x) => x.getBoundingClientRect());
    return { wheel: Math.round(s.width), ok: b.every((r) => r.left >= s.right && r.right <= e.getBoundingClientRect().right + 1 && r.top >= s.top - 10 && r.bottom <= s.bottom + 10 && r.width === 44) };
  });
  check(`${w}px: the buttons beside the wheel`, beside.ok, JSON.stringify(beside));
}
await page.locator('.wheel').screenshot({ path: 'shots/look-wheel-320.png' });
await page.setViewportSize({ width: 320, height: 640 });
for (const t of ['magick', 'background']) {
  await goTab(t);
  check(`320px, editing: ${t} fits`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

check('no errors', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall dice checks passed');
process.exit(failed ? 1 : 0);
