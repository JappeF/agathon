// Drive the built app in headless Edge: shell, navigation, IndexedDB persistence,
// service worker, and a full offline reload. Needs `npm run preview` on :4173,
// or BASE=https://agathon.pages.dev to check the live site.
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';

const BASE = process.env.BASE ?? 'http://localhost:4173';
await mkdir('shots', { recursive: true });
// real scrollbars (Playwright hides them in headless mode), so layout shifts show up
const browser = await chromium.launch({ channel: 'msedge', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed++;
};

// small text comes in four sizes (--fs-xs to --fs-l), no loose ones
const loose = (readFileSync('src/styles.css', 'utf8').match(/font-size: 0\.\d+rem/g) ?? []).length;
check('small text only in the four sizes', loose === 0, `${loose} loose`);

// the guide's Markdown: odd lines (a "#" that is no heading) must not hang it, and nothing
// gets through unescaped; run apart with a time limit, since a hang would freeze this script
{
  const probe = "import('./src/help/markdown.ts').then(({ renderMarkdown }) => console.log(renderMarkdown(['# T', '#### x', '#tag', '<b>x</b> [a](javascript:x)'].join(String.fromCharCode(10))).html))";
  const run = spawnSync(process.execPath, ['-e', probe], { timeout: 5000, encoding: 'utf8' });
  check('guide Markdown: odd lines end, everything escaped', run.status === 0 && /<p>#### x<\/p>/.test(run.stdout) && !/<b>|href="javascript/.test(run.stdout), (run.stdout || run.error?.message || '').slice(0, 160));
}

await page.goto(BASE, { waitUntil: 'networkidle' });
check('logo', (await page.textContent('.logo'))?.trim() === 'Agathon');
check('portal behind the logo', (await page.$$('.portal .spark')).length > 20);
check(
  'logo font is Cinzel Decorative',
  await page.evaluate(() => document.fonts.check('700 40px "Cinzel Decorative"')),
);
await page.screenshot({ path: 'shots/01-mobile-library.png' });

// a stray % in a link (hand-typed, or cut off) must not blank the app
await page.goto(`${BASE}/#/library/100%`);
await page.waitForSelector('.logo', { timeout: 5000 }).catch(() => {});
check('a broken link still shows the app', (await page.textContent('.logo').catch(() => null))?.trim() === 'Agathon');
await page.goto(BASE, { waitUntil: 'networkidle' });

// the animations run on the compositor: an idle page leaves the main thread nearly free
// (it was 8-13% of a core when sparks, the logo light and the portrait glow repainted)
{
  await page.waitForTimeout(1500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value;
  const t0 = await busy();
  await page.waitForTimeout(5000);
  const pct = ((await busy()) - t0) * 20;
  check('idle animations stay off the main thread', pct < 4, `${pct.toFixed(1)}% of a core`);
  await cdp.detach();
}

// navigation via the bottom bar
await page.click('.nav-item:has-text("Characters")');
check('hash route', new URL(page.url()).hash === '#/characters', new URL(page.url()).hash);
check(
  'characters view (no characters yet: the welcome)',
  await page
    .waitForSelector('.welcome .view-title:has-text("Characters")', { timeout: 5000 })
    .then(() => true, () => false),
);

// add a character: it opens its sheet and must survive a reload (IndexedDB)
const name = `Test Adept ${Date.now() % 10000}`;
await page.fill('.add-row .text-input', name);
await page.click('button:has-text("Add")');
await page.waitForSelector(`.sheet-name:has-text("${name}")`);
await page.reload({ waitUntil: 'networkidle' });
check('character persists after reload', (await page.$(`.sheet-name:has-text("${name}")`)) !== null);
check('a new character is Healthy', (await page.textContent('.sheet-title .chip.hp')).trim() === 'Healthy', await page.textContent('.sheet-title .chip.hp'));
await page.screenshot({ path: 'shots/02-mobile-sheet.png' });

// Backgrounds, Merits and Flaws: pick from the M20 lists, or type your own
await page.click('.tab:has-text("Background")');
await page.click('.lock');
await page.click('button:has-text("Add background")');
await page.fill('.picker-search', 'sanc');
check('picker filters', (await page.locator('.trait-pick:not(.own)').count()) === 1);
await page.click('.trait-pick:has-text("Sanctum")');
await page.click('button:has-text("Add merit")');
await page.fill('.picker-search', 'lang');
await page.click('.trait-pick:has-text("Language")');
await page.click('button:has-text("Add flaw")');
await page.fill('.picker-search', 'Nightmares');
await page.click('.trait-pick.own');
const ratedRows = await page.$$eval('.rated-list .row-input', (is) => is.map((i) => i.value).join());
check('picked and own rows', ratedRows === 'Sanctum,Language,Nightmares', ratedRows);
check('a Merit starts at its cost', (await page.inputValue('.rated-list .cost-input >> nth=0')) === '1');
// Other traits: M20's secondary Abilities, by name or group, or your own
await page.click('.tab:has-text("Traits")');
await page.click('button:has-text("Add trait")');
check('secondary Abilities offered', (await page.locator('.trait-pick:has-text("Animal Kinship")').count()) === 1);
await page.fill('.picker-search', 'knowledge');
check('found by their group', (await page.locator('.trait-pick:has-text("Cryptography")').count()) === 1);
await page.fill('.picker-search', 'lore');
await page.click('.trait-pick:has-text("Lore")');
await page.click('button:has-text("Add trait")');
await page.fill('.picker-search', 'Gaming');
await page.click('.trait-pick.own');
// Enter on a match by its hint alone keeps the typed name ("cooking" is no Professional Skill)
await page.click('button:has-text("Add trait")');
await page.fill('.picker-search', 'cooking');
await page.keyboard.press('Enter');
const otherRows = await page.$$eval('.rated-list .row-input', (is) => is.map((i) => i.value).join());
check('picked and own other traits', otherRows === 'Lore,Gaming,cooking', otherRows);
for (let i = 0; i < 3; i++) await page.click('.rated-list .btn-icon[aria-label^="Remove"] >> nth=0');
// trait groups fold away (all open at first), and stay folded on this device
const talents = page.locator('.block:has(.fold-btn:has-text("Talents"))');
check('trait groups open at first', (await page.locator('.fold-btn[aria-expanded="false"]').count()) === 0 && (await talents.locator('.trait-row').count()) > 0);
await talents.locator('.fold-btn').click();
check('a folded group hides its traits', (await talents.locator('.trait-row').count()) === 0 && (await talents.locator('.fold-btn').getAttribute('aria-expanded')) === 'false');
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.fold-btn');
check('a folded group stays folded', (await talents.locator('.fold-btn').getAttribute('aria-expanded')) === 'false' && (await talents.locator('.empty-small').count()) === 0 && (await page.locator('.block:has(.fold-btn:has-text("Skills")) .fold-btn').getAttribute('aria-expanded')) === 'true');
await talents.locator('.fold-btn').click();
check('and opens again', (await talents.locator('.fold-btn').getAttribute('aria-expanded')) === 'true');
await page.click('.lock');
// the Magick and Background tabs fold the same way
await page.click('.tab:has-text("Magick")');
const spheres = page.locator('.block:has(.fold-btn:has-text("Spheres"))');
check('Spheres open at first', (await spheres.locator('.sphere-row').count()) === 9);
await spheres.locator('.fold-btn').click();
check('Spheres fold away', (await spheres.locator('.sphere-row').count()) === 0);
await spheres.locator('.fold-btn').click();
await page.click('.tab:has-text("Background")');
const merits = page.locator('.block:has(.fold-btn:has-text("Merits"))');
await merits.locator('.fold-btn').click();
check('Merits fold away', (await merits.locator('button:has-text("Add merit")').count()) === 0 && (await page.locator('button:has-text("Add flaw")').count()) === 1);
await merits.locator('.fold-btn').click();
const bgTitles = await page.$$eval('.tab-body .fold-btn', (bs) => bs.map((b) => b.textContent.trim()).join());
check('Background tab groups', bgTitles === 'Identity,Backgrounds,Merits,Flaws,Appearance,Story,Gear,Weapons', bgTitles);
const story = page.locator('.block:has(.fold-btn:has-text("Story"))');
await story.locator('.fold-btn').click();
check('Story folds away, Description stays with Appearance', (await page.locator('textarea[aria-label="History"]').count()) === 0 && (await page.locator('.block:has(.fold-btn:has-text("Appearance")) textarea[aria-label="Description"]').count()) === 1);
await story.locator('.fold-btn').click();
// Sect from M20's list: picking one with no Affiliation yet fills that in too
await page.click('button[aria-label="Choose Sect"]');
await page.fill('.picker-search', 'virtual');
await page.click('.trait-pick:has-text("Virtual Adepts")');
check('Sect picked', (await page.inputValue('.field:has-text("Sect") input')) === 'Virtual Adepts');
check('Affiliation follows the Sect', (await page.inputValue('.field:has-text("Affiliation") input')) === 'Traditions');
await page.fill('.field:has-text("Affiliation") input', 'Technocracy');
await page.click('button[aria-label="Choose Sect"]');
check('Sect list follows the Affiliation', (await page.locator('.trait-pick:not(.own)').count()) === 5);
await page.keyboard.press('Escape');
// Concept, Essence, Nature and Demeanor from M20's lists (search covers examples and other names)
await page.click('button[aria-label="Choose Nature"]');
await page.fill('.picker-search', 'mad');
await page.click('.trait-pick:has-text("Mad Scientist")');
check('Nature picked', (await page.inputValue('.field:has-text("Nature") input')) === 'Mad Scientist');
await page.click('button[aria-label="Choose Concept"]');
await page.fill('.picker-search', 'geek');
check('Concept found by its examples', (await page.textContent('.trait-pick:not(.own) .trait-pick-name')).trim() === 'Technician');
await page.keyboard.press('Escape');
await page.click('button[aria-label="Choose Essence"]');
await page.fill('.picker-search', 'static');
await page.click('.trait-pick:has-text("Pattern")');
check('Essence found by its other name', (await page.inputValue('.field:has-text("Essence") input')) === 'Pattern');
// specialties suggest M20's examples plus ours
await page.click('.tab:has-text("Traits")');
check('specialty suggestions', (await page.getAttribute('.trait-row:has-text("Esoterica") .spec-input', 'list')) === 'spec-Esoterica' && (await page.locator('#spec-Esoterica option[value="Kabbalah"]').count()) === 1);
await page.click('.tab:has-text("Background")');

// a Technocrat gets the Union's names
await page.fill('.field:has-text("Affiliation") input', 'Iteration X');
await page.click('button:has-text("Add background")');
await page.fill('.picker-search', 'sanc');
check('Technocratic names', (await page.textContent('.trait-pick-name')).startsWith('Laboratory'));
await page.keyboard.press('Escape');
// Focus: M20's paradigms, practices and instruments fill tidy lines, free text stays possible
await page.click('.tab:has-text("Magick")');
const focusBlock = '.block:has(.fold-btn:text-is("Focus"))';
const pickIn = async (part, name) => {
  await page.click(`${focusBlock} button:has-text("${part}")`);
  await page.click(`.trait-pick:has(.trait-pick-name:text-is("${name}"))`);
};
await pickIn('Paradigm', 'Everything is Data');
await pickIn('Practice', 'Reality Hacking');
await pickIn('Paradigm', 'Tech Holds All Answers');
await page.click(`${focusBlock} button:has-text("Instruments")`);
for (const n of ['Computers and IT Gear', 'Thought Forms', 'Computers and IT Gear']) await page.click(`.trait-pick:has(.trait-pick-name:text-is("${n}"))`);
await page.fill('.picker-search', 'Lucky socks');
await page.click('.trait-pick.own');
await page.keyboard.press('Escape');
const focusLines = await page.$$eval(`${focusBlock} input`, (is) => is.map((i) => i.value));
check(
  'Focus picks fill and update lines',
  focusLines.join(' | ') === 'Paradigm: Tech Holds All Answers | Practice: Reality Hacking | Instruments: Thought Forms; Lucky socks',
  focusLines.join(' | '),
);
// a narrow phone (320px) in edit mode: nothing may push the page wider than the screen
await page.setViewportSize({ width: 320, height: 760 });
for (const tab of ['Magick', 'Traits', 'Background', 'Notes']) {
  await page.click(`.tab:has-text("${tab}")`);
  await page.waitForTimeout(150);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`320px edit mode fits: ${tab}`, wide <= 0, `${wide}px too wide`);
}
// a Sphere's specialty and affinity sit on their own line under the dots, not squeezed beside them
await page.click('.tab:has-text("Magick")');
check('320px: Sphere edit line under the dots', await page.$eval('.sphere-row', (r) => r.querySelector('.sphere-edit').getBoundingClientRect().top >= r.querySelector('.dots').getBoundingClientRect().bottom - 2));
// no Sphere name runs into its number and dots (Correspondence shortens to Corresp. here)
const nameClash = await page.$$eval('.sphere-row', (rs) =>
  rs.filter((r) => r.querySelector('.trait-name').getBoundingClientRect().right > r.querySelector('.trait-num').getBoundingClientRect().left + 1).map((r) => r.querySelector('.trait-name').textContent.trim()),
);
check('320px edit mode: Sphere names clear of the dots', nameClash.length === 0, nameClash.join());
// the affinity Sphere: one at most, and it can be taken away again
const affinityBox = (s) => `.sphere-row:has-text("${s}") .sphere-edit input[type=checkbox]`;
const affinities = () => page.$$eval('.sphere-row .sphere-edit input[type=checkbox]', (is) => is.filter((i) => i.checked).length);
await page.check(affinityBox('Forces'));
await page.check(affinityBox('Prime'));
check('one affinity Sphere at most', (await affinities()) === 1 && (await page.isChecked(affinityBox('Prime'))));
await page.uncheck(affinityBox('Prime'));
check('affinity can be cleared', (await affinities()) === 0);
// an empty Notes notebook fills the window exactly: a page a few px taller than the window
// gave a scrollbar with nothing to scroll that wobbled (desktop app, 1795x960)
await page.click('.lock');
await page.setViewportSize({ width: 1300, height: 960 });
await page.click('.tab:has-text("Notes")');
await page.waitForTimeout(200);
const notesOver = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
check('Notes notebook fits the window, no stray scrollbar', notesOver === 0, `${notesOver}px over`);
// wide Background tab: folding a block leaves the others in their column (CSS columns rebalanced them)
// (editing: in play mode this new character's empty blocks are left out)
await page.click('.tab:has-text("Background")');
await page.click('.lock');
const bgCols = () =>
  page.$$eval('.tab-body .fold-btn', (bs) => bs.map((b) => `${b.textContent.trim()}@${Math.round(b.getBoundingClientRect().left)}`).join());
const bgBefore = await bgCols();
const colTops = await page.$$eval('.tab-body .spread-col > .block:first-child .fold-btn', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
check('wide Background: the columns start level', colTops.length === 2 && colTops[0] === colTops[1], JSON.stringify(colTops));
await page.click('.fold-btn:has-text("Identity")');
await page.click('.fold-btn:has-text("Appearance")');
const bgAfter = await bgCols();
check('wide Background: two columns that stay put when folding', bgBefore === bgAfter && new Set(bgBefore.split(',').map((x) => x.split('@')[1])).size === 2, `${bgBefore} | ${bgAfter}`);
await page.click('.fold-btn:has-text("Identity")');
await page.click('.fold-btn:has-text("Appearance")');
await page.click('.lock');
await page.click('.tab:has-text("Magick")');
await page.click('.lock');
await page.setViewportSize({ width: 390, height: 844 });
await page.click('.lock');

// a Galaxy Z Flip (344px): the scrolled-away mini bar keeps its pills and chevron on one line,
// even with the longest health status
await page.setViewportSize({ width: 344, height: 760 });
await page.click('.sheet-title .vitals-bar');
const levels = ['Bruised', 'Hurt', 'Injured', 'Wounded', 'Mauled', 'Crippled', 'Incapacitated'];
for (const l of levels) await page.click(`.vitals-panel [aria-label^="${l}"]`);
await page.click('.sheet-title .vitals-bar');
await page.mouse.wheel(0, 1200);
await page.waitForSelector('.vitals-fixed');
await page.waitForTimeout(300);
const mini = await page.$eval('.vitals-fixed .vitals-bar', (bar) => {
  const mid = (el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
  return { spread: Math.abs(mid(bar.querySelector('.vitals-toggle')) - mid(bar.querySelector('.chip'))), right: bar.getBoundingClientRect().right };
});
check('344px: mini bar on one line', mini.spread < 4 && mini.right <= 344, JSON.stringify(mini));
await page.evaluate(() => scrollTo(0, 0));
await page.click('.sheet-title .vitals-bar');
for (const l of levels) for (let i = 0; i < 3; i++) await page.click(`.vitals-panel [aria-label^="${l}"]`);
// Health and Willpower: the counts end where the boxes end, each Willpower dot sits over its
// box, and side by side both rows of boxes share a bottom line; in play and in edit mode
for (const [w, edit] of [[1300, false], [430, false], [320, false], [320, true], [1300, true]]) {
  if (edit !== !!(await page.$('.vitals-panel .wp-dots .dot-btn'))) await page.click('.lock');
  await page.setViewportSize({ width: w, height: 900 });
  await page.waitForTimeout(150);
  const t = await page.evaluate(() => {
    const panel = document.querySelector('.vitals-panel');
    const all = (sel) => [...panel.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
    const [hp, wp] = panel.querySelectorAll('.track');
    const end = (track, sel) => Math.round(track.querySelector('.track-status').getBoundingClientRect().right - [...track.querySelectorAll(sel)].at(-1).getBoundingClientRect().right);
    const dots = all('.wp-dots .dot').map((r) => r.left + r.width / 2);
    const boxes = all('.wp-boxes .wp-box').map((r) => r.left + r.width / 2);
    return {
      hpEnd: end(hp, '.health-box'),
      wpEnd: end(wp, '.wp-box'),
      dotsOff: Math.round(Math.max(...dots.map((d, i) => Math.abs(d - boxes[i])))),
      boxes: boxes.length,
      bottoms: Math.round(Math.abs(all('.health-box').at(-1).bottom - all('.wp-box').at(-1).bottom)),
      sideBySide: hp.getBoundingClientRect().top === wp.getBoundingClientRect().top,
      statusEnds: Math.round(hp.querySelector('.track-status').getBoundingClientRect().right - wp.querySelector('.track-status').getBoundingClientRect().right),
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  check(
    `${w}px${edit ? ', edit mode' : ''}: Health and Willpower line up`,
    t.hpEnd === 0 && t.wpEnd === 0 && t.dotsOff <= 1 && t.boxes === 10 && (t.sideBySide ? t.bottoms <= 1 : t.statusEnds === 0) && t.wide <= 0,
    JSON.stringify(t),
  );
}
check(
  'Health, Willpower and the wheel are circles',
  await page.evaluate(
    () =>
      [...document.querySelectorAll('.vitals-panel .health-box, .vitals-panel .wp-box')].every((b) => getComputedStyle(b).borderRadius === '50%') &&
      document.querySelectorAll('.wheel-svg circle.wheel-box').length === 20,
  ),
);
// the wheel's steppers: minus and plus drawn alike; on phones the wheel and steppers centred
// the start dot sits just outside the boxes, as on the paper sheet
check('wheel start dot just outside the ring', await page.$eval('.wheel-svg', (svg) => {
  const dot = svg.querySelector('circle.wheel-dot');
  const ring = svg.querySelector('circle.wheel-ring');
  if (!dot || !ring) return false;
  const gap = +ring.getAttribute('cx') - +ring.getAttribute('r') - +dot.getAttribute('cx');
  const d = dot.getBoundingClientRect();
  const clear = [...svg.querySelectorAll('.wheel-box')].every((b) => { const r = b.getBoundingClientRect(); return r.bottom <= d.top || r.top >= d.bottom || r.right <= d.left || r.left >= d.right; });
  return gap >= 10 && gap <= 14 && clear;
}));
check('wheel steppers drawn alike', await page.$$eval('.wheel .step svg', (s) => s.length === 4 && s.every((x) => x.getBoundingClientRect().width === s[0].getBoundingClientRect().width)));
{
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const wheelMid = await page.$eval('.wheel', (wh) => {
    const r = wh.getBoundingClientRect(), s = wh.querySelector('.wheel-svg').getBoundingClientRect(), k = wh.querySelector('.wheel-controls').getBoundingClientRect();
    return Math.round(Math.abs((s.left + k.right) / 2 - (r.left + r.width / 2)));
  });
  check('phones: the wheel and its buttons sit in the middle', wheelMid <= 2, String(wheelMid));
}
await page.click('.lock');
await page.click('.sheet-title .vitals-bar');
await page.setViewportSize({ width: 390, height: 844 });

// phones: a caret beside the portrait in the bottom nav opens the switcher
const navCaret = await page.evaluate(() => {
  const pp = document.querySelector('.nav-char .pp').getBoundingClientRect();
  const c = document.querySelector('.nav-char .nav-caret').getBoundingClientRect();
  return { mid: Math.round(Math.abs(pp.top + pp.height / 2 - (c.top + c.height / 2))), gap: Math.round(c.left - pp.right) };
});
check('390px: caret beside the nav portrait', navCaret.mid <= 1 && navCaret.gap >= -1 && navCaret.gap <= 4, JSON.stringify(navCaret));
await page.click('.nav-char .nav-caret');
check('nav caret opens the switcher', await page.isVisible('.switch-menu'));
await page.keyboard.press('Escape');
await page.waitForSelector('.switch-menu', { state: 'hidden' });
// the switcher lives in the nav only (its caret); the sheet head keeps Edit and the menu, on the right
const head = await page.$eval('.sheet-head', (h) => ({ switch: !!h.querySelector('.nav-char .nav-caret'), right: Math.round(h.getBoundingClientRect().right - h.querySelector('.sheet-actions').getBoundingClientRect().right) }));
check('no second Characters button on the sheet; Edit and the menu on the right', !head.switch && head.right === 0, JSON.stringify(head));
// Edit and the menu are as tall as the pills, with a tap area of 44px
const heads = await page.evaluate(() => {
  const chip = document.querySelector('.sheet-title .chip').getBoundingClientRect().height;
  return [...document.querySelectorAll('.sheet-head .btn-small')].map((b) => {
    const tap = b.getBoundingClientRect();
    const mid = document.elementFromPoint(tap.left + tap.width / 2, tap.top - 6);
    return { off: Math.round(Math.abs(tap.height - chip)), tapAbove: b.contains(mid) };
  });
});
check('head buttons as tall as the pills, 44px to tap', heads.length === 2 && heads.every((h) => h.off <= 1 && h.tapAbove), JSON.stringify(heads));
// and so are the Add and pick pills in edit mode, on every tab
await page.click('.lock');
for (const tab of ['Magick', 'Traits', 'Background', 'Notes']) {
  await page.click(`.tab:has-text("${tab}")`);
  const tall = await page.$$eval('.sheet .tab-body .btn-small:not(.pick-open)', (bs) => bs.filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height)));
  check(`edit mode ${tab}: pill buttons as tall as the pills`, tall.every((h) => h === 30), tall.join());
}
await page.click('.tab:has-text("Magick")');
await page.click('.lock');
// edit mode opens Health and Willpower; Done folds them away again
const vitalsShown = () => page.isVisible('.sheet-hero + .vitals-panel');
const shownBefore = await vitalsShown();
await page.click('.lock');
check('edit mode opens Health and Willpower', await vitalsShown());
await page.click('.lock');
check('Done puts the panel back as it was', (await vitalsShown()) === shownBefore);

// on the live site, /blank-sheet (a Pages Function) hands over Mr. Gone's blank sheet
if (!/localhost|127\.0\.0\.1/.test(BASE)) {
  const r = await page.evaluate(async () => {
    const res = await fetch('/blank-sheet');
    const buf = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, type: res.headers.get('content-type'), size: buf.length, head: String.fromCharCode(...buf.slice(0, 5)) };
  });
  check('blank sheet function serves the PDF', r.status === 200 && /pdf/.test(r.type) && r.head === '%PDF-' && r.size > 1_000_000, JSON.stringify(r));
}

// on the live site, /s/<spell id> is a link with a preview card for other apps
if (!/localhost|127\.0\.0\.1/.test(BASE)) {
  const html = await page.evaluate(async () => (await fetch('/s/forces-3')).text());
  check('spell link preview card', /og:title" content="Forces 3:/.test(html) && /url=\/#\/library\/forces-3/.test(html));
}

// the guide (#/help): contents, deep links to a section, and the ways in
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
await page.waitForSelector('.sheet-name');
await page.click('.nav-char .nav-caret');
await page.click('.switch-menu a:has-text("Read the guide")');
await page.waitForSelector('.help');
check('guide from the character menu (phones)', new URL(page.url()).hash === '#/help' && !(await page.isVisible('.switch-menu')));
check('guide has its contents', (await page.locator('.help-contents a').count()) >= 10 && (await page.textContent('.help-text h2')) === 'Help');
check('search operators look like something to type', (await page.locator('#help-searching ~ .help-table code').count()) >= 12);
// phones: Help is a narrow fourth item of the bottom nav, selected like the others
const navRow = async () =>
  page.$$eval('.app-nav > .nav-item, .app-nav > .nav-char', (els) =>
    els.map((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) }; }),
  );
let row = await navRow();
check('phones: Help last in the bottom nav, the character slot widest', row.length === 4 && new Set(row.map((r) => r.top)).size === 1 && row[2].w === Math.max(...row.map((r) => r.w)), JSON.stringify(row));
const ring = await page.evaluate(() => {
  const r = (sel) => document.querySelector(sel).getBoundingClientRect();
  const pp = r('.nav-char .pp'), hs = r('.nav-help svg'), ln = r('.nav-char-name'), lh = r('.nav-help span');
  // the visible rings: the portrait's gold ring, and the help circle with its stroke
  const ringP = r('.nav-char .pp-ring').width;
  const c = document.querySelector('.nav-help svg circle');
  const ringH = c.getBoundingClientRect().width + (parseFloat(c.parentElement.getAttribute('stroke-width')) * hs.width) / 24;
  return { size: Math.round(Math.abs(ringH - ringP)), mid: Math.round(Math.abs(pp.top + pp.height / 2 - (hs.top + hs.height / 2))), label: Math.round(Math.abs(ln.top - lh.top)) };
});
check('Help ring as big as the portrait, level with it and its label', ring.size === 0 && ring.mid === 0 && ring.label === 0, JSON.stringify(ring));
check('Help looks selected on the guide, like the other items', await page.$eval('.nav-help', (a) => a.classList.contains('on') && getComputedStyle(a).color === getComputedStyle(document.querySelector('.nav-item.on')).color ));
await page.setViewportSize({ width: 320, height: 760 });
row = await navRow();
check('320px: the bottom nav still fits', row.at(-1).right <= 320 && row.every((r) => r.w >= 50), JSON.stringify(row));
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
await page.waitForSelector('.sheet-name');
await page.click('.lock');
check('no "?" beside XP, in play or edit mode', (await page.locator('.sheet a[href^="#/help"]').count()) === 0);
await page.click('.lock');
// a deep link opens the guide at its section, just under the top
await page.goto(`${BASE}/#/help/experience`, { waitUntil: 'networkidle' });
await page.waitForSelector('#help-experience');
await page.waitForTimeout(300);
const xpHelp = await page.evaluate(() => ({ top: Math.round(document.getElementById('help-experience').getBoundingClientRect().top), table: document.querySelector('#help-experience ~ .help-table')?.textContent ?? '' }));
check('#/help/experience opens the experience costs', xpHelp.top >= 0 && xpHelp.top < 40 && /affinity Sphere\s*current x 7/.test(xpHelp.table), JSON.stringify({ top: xpHelp.top }));
// keyboard users: focus scrolls clear of the fixed bottom nav, and links get the gold ring
check('phones: focus scrolls clear of the bottom nav', await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) >= 64));
await page.goto(`${BASE}/#/library`, { waitUntil: 'networkidle' });
await page.waitForSelector('.effect-card');
await page.focus('.search-input');
for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement?.classList.contains('search-tips'))); i++) await page.keyboard.press('Tab');
check('links get the gold focus ring', await page.evaluate(() => { const a = document.activeElement; const st = getComputedStyle(a); return a.classList.contains('search-tips') && st.outlineStyle === 'solid' && st.outlineColor !== 'rgb(16, 16, 16)'; }));
// Windows high contrast: the system's own checkboxes, so on and off stay visible
await page.emulateMedia({ forcedColors: 'active' });
check('high contrast: system checkboxes', await page.$eval('input[type=checkbox]', (i) => getComputedStyle(i).appearance === 'auto'));
await page.emulateMedia({ forcedColors: 'none' });
await page.goto(`${BASE}/#/help`, { waitUntil: 'networkidle' });
// phones: the guide's tables stack each row, nothing runs off the side
check('guide tables fit a phone', await page.$$eval('.help-table', (ts) => ts.length >= 2 && ts.every((t) => t.scrollWidth <= t.clientWidth && getComputedStyle(t.querySelector('tr')).display === 'block')));
await page.setViewportSize({ width: 1300, height: 900 });
await page.goto(`${BASE}/#/library`, { waitUntil: 'networkidle' });
await page.waitForSelector('.effect-card');
await page.waitForTimeout(400); // the nav colours fade (0.2s) after leaving the guide
check('Help in the bar looks like the other items', await page.$eval('.nav-help', (h) => {
  const lib = document.querySelector('.app-nav > .nav-item:not(.on)');
  const look = (e) => { const st = getComputedStyle(e); return [st.borderTopColor, st.backgroundColor, st.color, st.borderRadius, st.height].join(); };
  return h.textContent.trim() === 'Help' && look(h) === look(lib);
}));
await page.click('.search-tips');
await page.waitForSelector('#help-searching');
await page.waitForTimeout(300);
const searchTop = await page.$eval('#help-searching', (h) => Math.round(h.getBoundingClientRect().top));
check('Search tips open the search section, below the bar', searchTop >= 72 && searchTop < 100, String(searchTop));
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
await page.waitForSelector('.sheet-name');

// service worker + manifest
const swReady = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker?.ready;
  return !!reg?.active;
});
check('service worker active', swReady);
const manifest = await page.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.status));
check('manifest served', manifest === 200);

// offline: the controlled page must reload without any network
if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
  await page.reload({ waitUntil: 'networkidle' });
}
await ctx.setOffline(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.logo', { timeout: 10000 }).catch(() => {});
check('loads offline', (await page.textContent('.logo').catch(() => null))?.trim() === 'Agathon');
check('character still there offline', (await page.$(`.sheet-name:has-text("${name}")`)) !== null);
await page.evaluate(() => (location.hash = '#/help/experience'));
check('guide works offline', await page.waitForSelector('#help-experience', { timeout: 5000 }).then(() => true, () => false));
// shared links (/c/, /i/, /s/) reach the installed app without their preview page: the
// service worker answers them with the app, which reads the path (src/linkPath.ts). The
// same happens online when Pages has no Functions left for the day.
const linkData = (o) => `1.${deflateRawSync(Buffer.from(JSON.stringify(o))).toString('base64url')}`;
await page.goto(`${BASE}/c/${linkData({ app: 'agathon', kind: 'characters', version: 1, characters: [{ name: 'Offline Link' }] })}`).catch(() => {});
await page.waitForSelector('.modal', { timeout: 10000 }).catch(() => {});
check('character link opens offline', (await page.textContent('.modal-title').catch(() => '')) === 'Add Offline Link?', page.url().slice(0, 60));
check('the path is gone from the URL', new URL(page.url()).pathname === '/', page.url().slice(0, 60));
await page.click('.modal button:has-text("Cancel")');
await page.goto(`${BASE}/i/${linkData({ app: 'agathon', kind: 'spell', version: 1, spell: { title: 'Offline idea' } })}`).catch(() => {});
await page.waitForSelector('.modal', { timeout: 10000 }).catch(() => {});
check('spell idea link opens offline', /Offline idea/.test((await page.textContent('.modal').catch(() => '')) ?? ''));
await page.keyboard.press('Escape');
await page.goto(`${BASE}/s/forces-3`).catch(() => {});
await page.waitForSelector('.detail-name', { timeout: 10000 }).catch(() => {});
check('spell link opens offline', /^Forces 3/.test((await page.textContent('.detail-name').catch(() => '')) ?? ''), page.url());
await page.goto(`${BASE}/c/x%3Cscript%3E`).catch(() => {});
await page.waitForTimeout(500);
check('an odd link path carries nothing in', (await page.$('.modal')) === null && new URL(page.url()).pathname === '/' && new URL(page.url()).hash.startsWith('#/characters'), page.url());
await ctx.setOffline(false);
await page.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
await page.waitForSelector('.sheet-name');

// the nav shows the character in play; a second one is one switch away
check('nav shows the character in play', (await page.textContent('.nav-char-name')) === name);
const second = `${name} B`;
await page.click('.nav-char .nav-caret');
await page.waitForSelector('.switch-menu:not([hidden])');
await page.fill('.switch-menu .add-row .text-input', second);
await page.click('.switch-menu button:has-text("Add")');
await page.waitForSelector(`.sheet-name:has-text("${second}")`);
check('adding from the menu switches to it', (await page.textContent('.nav-char-name')) === second);
await page.click('.nav-char .nav-caret');
check('the menu button says it is open', (await page.getAttribute('.nav-char .nav-caret', 'aria-expanded')) === 'true');
const rows = await page.$$eval('.switch-row .char-name', (ns) => ns.map((n) => n.textContent));
check('menu lists the one in play first', rows.length === 2 && rows[0] === second, rows.join(' | '));
await page.click(`.switch-row:has(.char-name:text-is("${name}"))`);
await page.waitForSelector(`.sheet-name:text-is("${name}")`);
check('switching opens that sheet and closes the menu', (await page.$('.switch-menu[hidden]')) !== null);
check('nav follows the switch', (await page.textContent('.nav-char-name')) === name);
await page.click('.nav-item:has-text("Library")');
await page.click('.nav-char .nav-item');
check('nav goes straight to the sheet in play', (await page.textContent('.sheet-name')) === name);

// clean up both test characters: deleting one hands over to the other, then the welcome
for (const n of [name, second]) {
  await page.waitForSelector(`.sheet-name:text-is("${n}")`);
  await page.click('.menu summary');
  await page.click('button:has-text("Delete character")');
  await page.click('.modal .btn-danger');
}
await page.waitForSelector('.welcome');
check('deleting the last one shows the welcome', (await page.$('.nav-char .pp')) === null);

// the build cost: a long press on the word XP (in no guide) counts what the character
// would cost from scratch and beyond a new mage. By hand for this one: from scratch 12 + 8 +
// 41 + 80 + 5 + 6 = 152; creation covers Strength, Alertness, Cooking, Avatar and all four
// Sphere dots, 14 freebies (15 + 2 for Flaws - 3 for Merits) buy Willpower 6 and Arete 2 and 3,
// so Arete 4 and 5 are left: 24 + 32 = 56
{
  const tc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tp = await tc.newPage();
  tp.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const npc = {
    app: 'agathon', kind: 'characters', version: 1,
    characters: [{
      name: 'Tally NPC', traits: { Strength: 3, Alertness: 2 }, spheres: { Forces: 3, Mind: 1 }, affinitySphere: 'Forces',
      arete: 5, willpower: 6, backgrounds: [{ name: 'Avatar', rating: 2 }], otherTraits: [{ name: 'Cooking', rating: 1 }],
      merits: [{ name: 'Lucky', rating: 3 }], flaws: [{ name: 'Nightmares', rating: 2 }],
    }],
  };
  await tp.goto(`${BASE}/#import=0.${Buffer.from(JSON.stringify(npc)).toString('base64url')}`, { waitUntil: 'networkidle' });
  await tp.click('.modal button:has-text("Add character")');
  await tp.waitForSelector('.sheet-name:text-is("Tally NPC")');
  await tp.click('.xp-word');
  check('a short tap on XP opens nothing', (await tp.locator('.modal').count()) === 0);
  // a press of a second is not enough; two seconds is
  await tp.hover('.xp-word');
  await tp.mouse.down();
  await tp.waitForTimeout(1000);
  await tp.mouse.up();
  await tp.waitForTimeout(300);
  check('a one-second press opens nothing', (await tp.locator('.modal').count()) === 0);
  await tp.mouse.down();
  await tp.waitForTimeout(2200);
  await tp.mouse.up();
  await tp.waitForSelector('.modal .build-cost', { timeout: 3000 }).catch(() => {});
  const tally = await tp.textContent('.modal').catch(() => '');
  check('a long press on XP shows the build cost', /From scratch\s*152 XP/.test(tally) && /Beyond a new mage, about\s*56 XP/.test(tally) && /14 to 19 sessions at 3 to 4 XP/.test(tally), tally.replace(/\s+/g, ' ').slice(0, 160));
  check('and does not pop up the keyboard', await tp.evaluate(() => document.activeElement?.tagName !== 'INPUT'));
  await tc.close();
}

// Android: a tap on Import opens the system picker (a label around a real input, not a
// script click on a hidden one), with no type filter that would grey out .json files
const droid = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-F731B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
});
const ap = await droid.newPage();
await ap.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
const [chooser] = await Promise.all([ap.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), ap.tap('.welcome .file-pick:has-text("Import")')]);
check('Android: a tap on Import opens the file picker', chooser !== null);
check('Android: no type filter on the picker', (await ap.getAttribute('.welcome .file-pick input', 'accept')) === null);
// but photos keep image/*: without it Android offers camera and files instead of the gallery
await ap.fill('.welcome .add-row .text-input', 'Droid test');
await ap.click('.welcome button:has-text("Add")');
await ap.waitForSelector('.sheet-name');
await ap.click('.lock');
check('Android: the portrait picker opens the gallery (image/*)', (await ap.getAttribute('.portrait-btn input', 'accept')) === 'image/*');
await ap.click('.lock');
await ap.click('.nav-item:has-text("Spell ideas")');
check('Android: the rulebook picker keeps its PDF filter', /pdf/.test((await ap.getAttribute('.books-panel .file-pick:has-text("Add a PDF") input', 'accept')) ?? ''));
// touch: tick-box rows are 44px to tap, and the caret beside the portrait has a 44px area
await ap.click('.nav-item:has-text("Library")');
await ap.waitForSelector('.lib-toggles .check');
const checkRows = await ap.$$eval('.lib-toggles .check', (ls) => ls.map((l) => Math.round(l.getBoundingClientRect().height)));
check('touch: tick-box rows 44px', checkRows.length > 0 && checkRows.every((h) => h >= 44), checkRows.join());
const caretHit = await ap.$eval('.nav-char .nav-caret', (c) => {
  const r = c.getBoundingClientRect();
  const at = (x, y) => c.contains(document.elementFromPoint(x, y));
  return at(r.right + 10, r.top + r.height / 2) && at(r.left + r.width / 2, r.top - 5) && at(r.left + r.width / 2, r.bottom + 5);
});
check('touch: the caret is easy to hit', caretHit);
await droid.close();

// desktop layout
const desk = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await desk.goto(BASE, { waitUntil: 'networkidle' });
const barPos = await desk.$eval('.app-header', (n) => getComputedStyle(n).position);
const navInBar = await desk.$eval('.app-nav', (n) => n.closest('.app-header') !== null && getComputedStyle(n).position === 'static');
check('desktop: compact sticky bar with the nav inside it', barPos === 'sticky' && navInBar, barPos);
await desk.evaluate(() => scrollTo(0, 600));
check('desktop bar stays on top while scrolling', (await desk.$eval('.app-header', (n) => Math.round(n.getBoundingClientRect().top))) === 0);
await desk.evaluate(() => scrollTo(0, 0));
check('desktop bar is compact', (await desk.$eval('.app-header', (n) => n.getBoundingClientRect().height)) <= 80);
await desk.screenshot({ path: 'shots/03-desktop.png' });

// the nav must not jump between a short page (no scrollbar) and a long one
const libraryX = async () => (await desk.locator('.nav-item:has-text("Library")').boundingBox())?.x;
await desk.goto(`${BASE}/#/characters`, { waitUntil: 'networkidle' });
const shortX = await libraryX();
await desk.goto(`${BASE}/#/library`, { waitUntil: 'networkidle' });
await desk.waitForSelector('.effect-card');
const longX = await libraryX();
check('nav stays put with or without a scrollbar', shortX === longX, `${shortX} vs ${longX}`);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
