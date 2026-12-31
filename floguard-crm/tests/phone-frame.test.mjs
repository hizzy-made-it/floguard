/** The phone screen is locked to the screen's size, and to what is left of it above the keyboard. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../public/crm/${f}`, import.meta.url), 'utf8');
const JS = read('js/25-phone-frame.js');
const CSS = read('css/phone-frame.css');

/** Just enough of a browser: an 844px tall phone, a visual viewport, and one focused element. */
function phone({ matches = true } = {}) {
  const on = {};
  const listen = (el) => { el.addEventListener = (t, f) => { (on[t] ||= []).push(f); }; return el; };
  const vars = {}, classes = new Set(), calls = [];
  const root = {
    clientHeight: 844,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; }, getPropertyValue: (k) => vars[k] || '' },
  };
  const vv = listen({ height: 844, scale: 1, offsetTop: 0 });
  const field = { tagName: 'TEXTAREA', scrollIntoView: () => calls.push('into view') };
  const body = { tagName: 'BODY' };
  const document = listen({ documentElement: root, activeElement: body });
  const window = { visualViewport: vv, scrollY: 0, matchMedia: (q) => listen({ matches, media: q }) };
  window.scrollTo = (x, y) => { calls.push(`scroll ${x},${y}`); window.scrollY = y; vv.offsetTop = 0; };
  vm.runInNewContext(JS, { window, document, requestAnimationFrame: (f) => f() });
  const fire = (t) => (on[t] || []).forEach((f) => f());
  return { vv, window, document, field, body, vars, classes, calls, fire };
}

test('the frame shrinks to the space above the keyboard and comes back when it closes', () => {
  const p = phone();
  p.document.activeElement = p.field;
  Object.assign(p.vv, { height: 508.4, offsetTop: 210 });
  p.window.scrollY = 210; // iPhone Safari slides the page up under the keyboard
  p.fire('resize');
  assert.equal(p.vars['--app-h'], '508px');
  assert.ok(p.classes.has('kb-open'));
  assert.deepEqual(p.calls, ['into view', 'scroll 0,0']);

  Object.assign(p.vv, { height: 844 });
  p.fire('resize');
  assert.equal(p.vars['--app-h'], undefined);
  assert.ok(!p.classes.has('kb-open'));
  assert.equal(p.window.scrollY, 0);
});

test('Safari sliding the page again while typing is put back without moving the field again', () => {
  const p = phone();
  p.document.activeElement = p.field;
  p.vv.height = 508;
  p.fire('resize');
  p.calls.length = 0;
  p.vv.offsetTop = 40;
  p.fire('scroll');
  assert.deepEqual(p.calls, ['scroll 0,0']);
});

test('closing the keyboard while pinched in gives the screen back and leaves the view where it is', () => {
  const p = phone();
  p.document.activeElement = p.field;
  p.vv.height = 508;
  p.fire('resize');
  p.calls.length = 0;
  Object.assign(p.vv, { height: 254, scale: 2, offsetTop: 90 }); // zoomed, keyboard still open
  p.fire('resize');
  assert.equal(p.vars['--app-h'], '508px');
  p.vv.height = 422; // zoomed, keyboard gone
  p.fire('resize');
  assert.deepEqual([p.vars, p.classes.size, p.calls], [{}, 0, []]);
});

test('the browser bars, a pinch zoom and a desktop never change the frame', () => {
  const bars = phone();
  bars.document.activeElement = bars.field;
  bars.vv.height = 760;
  bars.fire('resize');
  assert.deepEqual(bars.vars, {});

  const pinched = phone();
  pinched.document.activeElement = pinched.field;
  Object.assign(pinched.vv, { height: 422, scale: 2, offsetTop: 100 });
  pinched.fire('resize');
  assert.deepEqual([pinched.vars, pinched.calls], [{}, []]);

  const desktop = phone({ matches: false });
  desktop.document.activeElement = desktop.field;
  desktop.vv.height = 400;
  desktop.fire('resize');
  assert.deepEqual([desktop.vars, desktop.calls], [{}, []]);
});

test('css and js agree on what a phone is, and pinch zoom stays allowed', () => {
  const query = JS.match(/matchMedia\('([^']+)'\)/)[1];
  assert.ok(CSS.includes(`@media ${query}{`));
  const viewport = read('index.html').match(/<meta name="viewport"[^>]*>/)[0];
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable/);
});

test('the phone frame loads after every other stylesheet', () => {
  const sheets = [...read('index.html').matchAll(/<link rel="stylesheet" href="css\/([\w-]+)\.css/g)].map((m) => m[1]);
  assert.equal(sheets.at(-1), 'phone-frame');
});
