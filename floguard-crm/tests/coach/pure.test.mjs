// The lead coach's words and step rules (public/crm/js/24a-coach-pure.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../public/crm/js/24a-coach-pure.js', import.meta.url), 'utf8');
const box = vm.createContext({});
vm.runInContext(src, box);
const C = box.COACH;
const plain = (o) => JSON.parse(JSON.stringify(o));
const STAGES = ['new', 'contacted', 'assessment_booked', 'estimate_sent', 'won', 'lost', 'nurture'];
const ALL = [...C.STEPS, 'check'];
const VARIANTS = ['yard', 'pump', 'service', 'manager'];
const ctx = (o = {}) => ({ first: 'Pat', rep: 'Sam', city: 'Port Orange', inbound: false, variant: 'yard', a: {}, days: 'Monday or Tuesday', ...o });

/** Every word a rep could read out or see, for all variants and both kinds of lead. */
function everyWord() {
  const out = [];
  for (const variant of VARIANTS) for (const inbound of [true, false]) for (const step of ALL) {
    const c = ctx({ variant, inbound });
    for (const card of C.cards(step, c)) out.push(card.title, card.say, card.body, ...(card.list || []));
    for (const e of C.ends(step)) out.push(e.label, e.pick, e.next && e.next.note);
    out.push(C.voicemail(c), C.textFor(step, c), C.STEP[step].goal);
  }
  for (const p of C.PUSH) out.push(p.q, p.a);
  return out.filter(Boolean);
}

test('every pipeline stage lands on a step that exists', () => {
  assert.deepEqual(STAGES.map((s) => C.stepOf(s, null)), ['call', 'call', 'visit', 'close', 'job', 'check', 'check']);
  assert.equal(C.stepOf('assessment_booked', { done: { visit: '2026-01-02T15:00:00Z' } }), 'estimate');
  assert.equal(C.stepOf(undefined, undefined), 'call');
});

test('each step starts with something to do and ends by asking how it went', () => {
  for (const variant of VARIANTS) for (const step of ALL) {
    const cards = plain(C.cards(step, ctx({ variant })));
    assert.ok(cards.length >= 3 && cards.length <= 10, `${step}/${variant} has ${cards.length} cards`);
    assert.equal(cards.at(-1).kind, 'end');
    assert.equal(new Set(cards.map((c) => c.id)).size, cards.length, 'card ids are unique');
    for (const c of cards) for (const id of c.ask || []) assert.ok(C.Q[id], `question ${id} exists`);
  }
});

test('endings only use real stages, task types and outcomes', () => {
  for (const step of ALL) {
    const ends = plain(C.ends(step));
    assert.equal(ends.filter((e) => e.main).length, 1, `${step} has one main ending`);
    for (const e of ends) {
      if (e.stage) assert.ok(STAGES.includes(e.stage), e.stage);
      if (e.next) assert.ok(['call', 'text', 'email', 'visit', 'other'].includes(e.next.type));
      if (e.outcome) assert.ok(['no_answer', 'left_vm', 'talked', 'booked', 'wrong_number', 'dnc_request'].includes(e.outcome));
      if (e.pick) assert.ok(e.next, `${step}/${e.id} asks for a time, so it needs a next action`);
    }
  }
});

test('the main endings walk a lead from the first call to the finished job', () => {
  let stage = 'new'; const log = { done: {} }; const path = [];
  for (let i = 0; i < 5; i++) {
    const step = C.stepOf(stage, log); path.push(step);
    const end = C.ends(step).find((e) => e.main);
    if (end.stage) stage = end.stage;
    if (end.done) log.done[end.done] = 'x';
  }
  assert.deepEqual(path, ['call', 'visit', 'estimate', 'close', 'job']);
});

test('price and promise rules hold in every word', () => {
  const words = everyWord();
  for (const w of words) {
    for (const m of w.match(/\$\d[\d,]*\d/g) || []) assert.ok(['$4,500', '$12,000'].includes(m), `unexpected price in: ${w}`);
    assert.doesNotMatch(w, /per foot|\/ft|flood[- ]proof|guarantee|warrant|financ|\d+\s?% ?(deposit|down)|\d+[- ]year/i, w);
    assert.doesNotMatch(w, /undefined|null|\[|\]|—/, w);
  }
  assert.ok(words.some((w) => w.includes('$4,500 and $12,000')));
});

test('a text to someone who has not booked says how to opt out', () => {
  for (const step of ['call', 'check']) assert.match(C.textFor(step, ctx()), /Reply STOP to opt out/);
});

test('missing names and cities still read as whole sentences', () => {
  const c = ctx({ first: '', rep: '', city: '', days: '' });
  const say = C.cards('call', c).map((x) => x.say).filter(Boolean).join(' ');
  assert.match(say, /^Hi, is this the homeowner\? I'm calling from FloGuard\./);
  assert.match(C.voicemail(c), /around here/);
});

test('their answers come back in the recap and the activity line', () => {
  const a = { stand: '2 days or more', reached: ['Yard only', 'The foundation', 'Garage'], length: 85, others: 'Just them' };
  assert.equal(C.recap({ a }), 'You told me water stands for 2 days or more after a hard rain and it reaches the foundation and the garage.');
  assert.equal(C.recap({ a: { reached: ['Garage'] } }), 'You told me the water reaches the garage.');
  assert.equal(C.recap({ a: { stand: 'Not sure' } }), '');
  assert.equal(C.summary('call', ctx({ a })), 'Water stands: 2 days or more · It reaches: Yard only, The foundation, Garage · Also deciding: Just them');
  assert.ok(C.known(a).some((r) => r.value === '85 ft'));
});

test('a do-not-call lead gets no script and no way to call', () => {
  for (const step of ['call', 'check']) {
    const cards = plain(C.cards(step, ctx({ blocked: true })));
    assert.equal(cards.length, 1);
    assert.ok(!cards[0].say && !cards[0].acts);
  }
});

test('every "what is in the way" answer except Nothing has words to say back', () => {
  for (const o of C.Q.stopper.options) if (o !== 'Nothing') assert.ok(C.forStopper(o), o);
  for (const step of ['call', 'visit', 'close', 'check']) assert.ok(C.pushback(step, 'yard').length >= 3, step);
  assert.ok(!C.pushback('call', 'yard').some((p) => p.id === 'owners'));
});

test('every card but the last has a button to move on', () => {
  for (const step of [...C.STEPS, 'check']) {
    plain(C.cards(step, ctx())).slice(0, -1).forEach((card, i) => {
      for (const canCall of [true, false]) for (const dialed of [true, false]) {
        const b = C.nextButton(card, { first: i === 0, canCall, dialed });
        assert.ok(b.label === 'Next' || b.label === 'Skip', step + '.' + card.id);
        if (b.label === 'Skip') assert.ok(i === 0 && canCall && !dialed && !card.list, step + '.' + card.id);
      }
    });
  }
  const job = plain(C.cards('job', ctx()))[0];
  assert.deepEqual({ ...C.nextButton(job, { first: true, canCall: true, dialed: false }) }, { label: 'Next', main: true });
});

test('answers given while a save is on its way survive the older copy that comes back', () => {
  const edits = { a: { where: ['By the house'], sod: undefined }, t: { 'visit.look': [0, 2] } };
  const fromServer = { a: { where: ['Side yard'], sod: 'Yes', run: 85 }, done: { visit: '2026-01-02' } };
  assert.deepEqual(plain(C.withEdits(fromServer, edits)), {
    a: { where: ['By the house'], run: 85 }, t: { 'visit.look': [0, 2] }, done: { visit: '2026-01-02' },
  });
  assert.equal(fromServer.a.sod, 'Yes', 'the saved copy is not changed in place');
  assert.deepEqual(plain(C.withEdits(null, null)), { a: {}, t: {}, done: {} });
});
