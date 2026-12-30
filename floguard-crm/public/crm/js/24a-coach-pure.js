/* ================= LEAD COACH: pure content (no DOM) =================
 * Classic script, loaded before js/24-lead-coach.js. Also loaded by tests/coach/*.test.mjs inside
 * a node:vm context, so nothing here may touch window/document at load time.
 * Exposes one global: COACH.
 *
 * Words come from "Sales Docs/" (Call Scripts, Playbook, Objection Encyclopedia, Pricing).
 * House rules, enforced by tests/coach/pure.test.mjs:
 *  - the only price is the $4,500 to $12,000 band, never per foot and never a firm price by phone;
 *  - nothing from the [CONFIRM WITH OWNER] list (warranty years, deposit %, financing, plan prices);
 *  - no promise that a house will be flood-proof or that insurance pays.
 */
var COACH = (function () {
  'use strict';

  var STEPS = ['call', 'visit', 'estimate', 'close', 'job'];
  var STEP = {
    call:     { label: 'Call',     title: 'The call',      goal: 'Get a day and time for the free yard visit.' },
    visit:    { label: 'Visit',    title: 'The visit',     goal: 'See where the water sits and where it can go.' },
    estimate: { label: 'Estimate', title: 'The estimate',  goal: 'Send a written price they can understand.' },
    close:    { label: 'Close',    title: 'The close',     goal: 'Get a yes, a no, or a date to talk again.' },
    job:      { label: 'Job',      title: 'The job',       goal: 'Do what you said and leave them happy.' },
    check:    { label: 'Check back', title: 'The check-in', goal: 'See if anything has changed.' }
  };

  /** Which step a lead is on. The stage decides; a finished visit moves "booked" on to the estimate. */
  function stepOf(stage, log) {
    var done = (log && log.done) || {};
    if (stage === 'assessment_booked') return done.visit ? 'estimate' : 'visit';
    if (stage === 'estimate_sent') return 'close';
    if (stage === 'won') return 'job';
    if (stage === 'lost' || stage === 'nurture') return 'check';
    return 'call';
  }

  /** Maintenance and property managers get their own questions; everything else is a wet yard. */
  function variantOf(cause) {
    return cause === 'Maintenance' ? 'service' : cause === 'PropertyMgmt' ? 'manager' : cause === 'SumpPump' ? 'pump' : 'yard';
  }

  /* ---- questions: id -> { short label for recaps, type, options } ---- */
  var Q = {
    stand:    { short: 'Water stands', type: 'one', options: ['A few hours', 'About a day', '2 days or more', 'Not sure'] },
    reached:  { short: 'It reaches', type: 'many', options: ['Yard only', 'The foundation', 'Lanai or patio', 'Garage', 'Crawlspace', 'Inside'] },
    tried:    { short: 'Already tried', type: 'many', options: ['Nothing yet', 'Gutters', 'New dirt or grading', 'A trench or drain', 'A pump'] },
    home:     { short: 'The home', type: 'one', options: ['Own it, staying', 'Own it, selling soon', 'Renting', 'Not the owner'] },
    musty:    { short: 'Musty smell', type: 'one', options: ['Yes, after rain', 'All the time', 'No'] },
    tested:   { short: 'Pump last tested', type: 'one', options: ['This year', 'Over a year ago', 'Never', 'Not sure'] },
    backup:   { short: 'Battery backup', type: 'one', options: ['Yes', 'No', 'Not sure'] },
    doors:    { short: 'Properties', type: 'one', options: ['1 to 5', '6 to 20', '21 to 50', 'More than 50'] },
    approver: { short: 'Who approves', type: 'one', options: ['They do', 'The owners', 'A board'] },
    others:   { short: 'Also deciding', type: 'one', options: ['Just them', 'Spouse or partner', 'Someone else'] },
    where:    { short: 'Water sits', type: 'many', options: ['Front yard', 'Back yard', 'Side yard', 'Against the house', 'Driveway', 'Patio or lanai', 'Pool deck', 'Crawlspace'] },
    outlet:   { short: 'Water can go to', type: 'many', options: ['Street', 'Swale or ditch', 'Pond or canal', 'Nowhere lower, needs a pump'] },
    length:   { short: 'Trench length', type: 'number', unit: 'ft', placeholder: 'Feet' },
    inway:    { short: 'In the way', type: 'many', options: ['Sprinklers', 'Fence or gate', 'Trees or roots', 'Patio or driveway', 'Buried lines', 'Nothing'] },
    matters:  { short: 'Matters most to them', type: 'text', placeholder: 'In their words, like "I just want the kids to use the yard"' },
    stopper:  { short: 'Holding them back', type: 'one', options: ['Nothing', 'The price', 'Spouse or partner', 'Another quote', 'Timing'] }
  };

  function has(ctx, id, value) {
    var v = ctx.a && ctx.a[id];
    return Array.isArray(v) ? v.indexOf(value) >= 0 : v === value;
  }
  function lower(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : ''; }
  /** The buttons are short; out loud they need to be whole phrases. */
  var SPOKEN = { 'Lanai or patio': 'the patio', 'Patio or lanai': 'the patio', 'Inside': 'inside the house', 'Against the house': 'the side of the house' };
  function list(v) {
    v = v.map(function (x) { return SPOKEN[x] || (/^the /i.test(x) ? lower(x) : 'the ' + lower(x)); });
    if (v.length < 2) return v.join('');
    return v.slice(0, -1).join(', ') + ' and ' + v[v.length - 1];
  }

  /** Their own answers, turned back into one sentence to open the close with. */
  function recap(ctx) {
    var a = ctx.a || {}, bits = [];
    if (a.stand && a.stand !== 'Not sure') bits.push('water stands for ' + lower(a.stand) + ' after a hard rain');
    var r = (Array.isArray(a.reached) ? a.reached : []).filter(function (x) { return x !== 'Yard only'; });
    if (r.length) bits.push((bits.length ? 'it' : 'the water') + ' reaches ' + list(r));
    if (!bits.length && Array.isArray(a.where) && a.where.length) bits.push('water sits around ' + list(a.where));
    if (!bits.length) return '';
    return 'You told me ' + bits.join(' and ') + '.';
  }

  function hello(ctx) {
    return 'Hi, is this ' + (ctx.first || 'the homeowner') + '? ' + (ctx.rep ? 'This is ' + ctx.rep + ' with FloGuard.' : 'I\'m calling from FloGuard.');
  }

  function callCards(ctx) {
    if (ctx.blocked) return [{ id: 'blocked', kind: 'do', title: 'Don\'t call this one', facts: true, body: 'The number is on a Do Not Call list. Send a letter or leave a door hanger instead.' }];
    var city = ctx.city || 'your area';
    var out = [{
      id: 'ready', kind: 'do', title: 'Before you dial', facts: true, acts: ['call', 'text'],
      body: ctx.inbound ? 'They reached out first. Read what they wrote so you don\'t ask it twice.' : 'Take a look, then call. This screen stays open while you talk.'
    }];
    var open = {
      yard: ctx.inbound ? ' You asked us about water in your yard. Is now an OK time?' : ' We fix standing water in yards around ' + city + '. Can I take 30 seconds to see if this is worth your time?',
      pump: ctx.inbound ? ' You asked us about keeping the house dry. Is now an OK time?' : ' We keep crawlspaces and yards dry around ' + city + '. Can I take 30 seconds to see if this is worth your time?',
      service: ' Quick question about the pump or drain at your house. Do you have a minute?',
      manager: ' We handle drainage for rental properties around ' + city + '. Do you have a minute?'
    }[ctx.variant];
    out.push({ id: 'open', kind: 'say', title: 'Open the call', say: hello(ctx) + open, body: 'Then stop and let them answer.', vm: true });

    if (ctx.variant === 'service') {
      out.push({ id: 'q1', kind: 'ask', title: 'The pump', say: 'When did anyone last test it?', ask: ['tested'] });
      out.push({ id: 'q2', kind: 'ask', title: 'When the power goes out', say: 'If the power goes out, does the pump have a battery?', ask: ['backup'] });
      out.push({ id: 'pitch', kind: 'say', title: 'Tell them why it matters', say: 'Pumps can fail quietly, and the first big storm is a bad time to find out. We test the pump, clean the basin and check the discharge line and battery.', body: 'If they ask the price of a service plan, say you\'ll confirm it in writing.' });
    } else if (ctx.variant === 'manager') {
      out.push({ id: 'q1', kind: 'ask', title: 'How many properties', say: 'How many properties do you look after?', ask: ['doors'] });
      out.push({ id: 'q2', kind: 'ask', title: 'Who says yes', say: 'Who approves repairs like this, you or the owners?', ask: ['approver'] });
      out.push({ id: 'pitch', kind: 'say', title: 'Offer the first step', say: 'Let us walk your worst property for free. You get a written plan you can send to the owner. Which one gives you the most trouble?' });
    } else {
      if (ctx.variant === 'pump') out.push({ id: 'q0', kind: 'ask', title: 'The smell', say: 'Does the crawlspace or garage ever smell musty after rain?', ask: ['musty'] });
      out.push({ id: 'q1', kind: 'ask', title: 'How long it stands', say: 'After a hard rain, how long does the water stand?', ask: ['stand'] });
      out.push({ id: 'q2', kind: 'ask', title: 'What it reaches', say: 'Has it reached the foundation, the lanai or inside?', ask: ['reached'] });
      out.push({ id: 'q3', kind: 'ask', title: 'What they tried', say: 'What have you tried already?', ask: ['tried'] });
      out.push({ id: 'q4', kind: 'ask', title: 'The home', say: 'How long have you owned the home? Any plans to sell?', ask: ['home'] });
      out.push({ id: 'pitch', kind: 'say', title: 'Tell them you can help', say: (recap(ctx) ? recap(ctx) + ' ' : '') + 'That\'s the kind of thing we fix. The visit is free, and it shows what your yard really needs.', body: 'If a simple regrade would fix it, tell them that. Being straight with people wins the job.' });
    }
    out.push({
      id: 'book', kind: 'ask', title: 'Set the visit',
      say: ctx.days ? 'I can come by ' + ctx.days + '. Is morning or afternoon better? It takes about 30 minutes.' : 'What day works for a 30 minute walk through? Is morning or afternoon better?',
      ask: ['others'], askTitle: 'Who else should be there?'
    });
    out.push({ id: 'end', kind: 'end', title: 'How did it end?' });
    return out;
  }

  function visitCards(ctx) {
    return [
      { id: 'go', kind: 'do', title: 'Before you go', facts: true, recap: true, acts: ['maps', 'call'], list: ['Tape measure or measuring wheel', 'Level', 'Phone charged for photos'] },
      { id: 'show', kind: 'ask', title: 'Let them show you', say: 'Show me where the water sits after a hard rain.', ask: ['where'], body: 'Walk it with them. Let them do the talking.' },
      { id: 'out', kind: 'ask', title: 'Find where it can go', body: 'Look for the lowest spot. Check the downspouts too.', ask: ['outlet'] },
      { id: 'size', kind: 'ask', title: 'Measure it', body: 'Walk the line you would dig.', ask: ['length', 'inway'] },
      { id: 'pics', kind: 'do', title: 'Take four photos', list: ['The whole problem area', 'A close up of the worst spot', 'Where the water will drain to', 'How you get a machine in'], body: 'Use your phone camera. You\'ll want these for the estimate.' },
      { id: 'care', kind: 'ask', title: 'What matters to them', say: 'If this were fixed, what would that change for you?', ask: ['matters', 'others'], askTitle: '' },
      { id: 'next', kind: 'say', title: 'Tell them what happens next', say: 'I\'ll write up what I found and send you a price in writing. Then I\'ll call you and we\'ll go through it together.', body: 'Don\'t give a price in the yard unless you\'re sure of it.' },
      { id: 'end', kind: 'end', title: 'How did it go?' }
    ];
  }

  function estimateCards(ctx) {
    return [
      { id: 'know', kind: 'do', title: 'What you know', recap: true, missing: ['where', 'outlet', 'length'], body: 'This is what you wrote down on the call and at the visit.' },
      { id: 'write', kind: 'do', title: 'Write the estimate', acts: ['estimates'], list: ['What you will do, in plain words', 'What is not included', 'The first step and its price', 'The full price', 'Your photos'], body: 'Read it once as if it were your house.' },
      { id: 'end', kind: 'end', title: 'Did you send it?' }
    ];
  }

  function closeCards(ctx) {
    var r = recap(ctx);
    return [
      { id: 'ready', kind: 'do', title: 'Before you call', facts: true, recap: true, acts: ['call', 'estimates'], body: 'Have the estimate open. Call when they can look at it with you.' },
      { id: 'open', kind: 'say', title: 'Start with the problem', say: hello(ctx) + ' Do you have a few minutes to go through the estimate?' + (r ? ' ' + r : ''), body: 'Say it the way they told you. It reminds them why they called.' },
      { id: 'walk', kind: 'say', title: 'Walk through the plan', say: 'Here\'s what we\'d do, where the water goes, and what it costs.', body: 'Say the price once. Then stop talking and let them think.', acts: ['estimates'] },
      { id: 'stop', kind: 'ask', title: 'Find what\'s in the way', say: 'What would you need to see to go ahead?', ask: ['stopper'], answers: true },
      { id: 'askit', kind: 'say', title: 'Ask for the job', say: 'Would you like me to put you on the schedule?', body: 'Ask it plainly, then wait for the answer.' },
      { id: 'end', kind: 'end', title: 'What did they say?' }
    ];
  }

  function jobCards(ctx) {
    return [
      { id: 'lock', kind: 'do', title: 'Lock it in', list: ['Signed agreement', 'Deposit, on the terms in the estimate', 'Install date they agreed to', 'Buried lines marked before digging (call 811)'], acts: ['call', 'estimates'] },
      { id: 'day', kind: 'do', title: 'On install day', list: ['Before photo', 'Sprinklers and gates checked', 'Water run through the finished drain', 'After photo', 'Yard cleaned up'] },
      { id: 'done', kind: 'say', title: 'Finish well', say: 'Let me show you how it works and what to watch for. Is there anything you\'d want us to fix before we go?' },
      { id: 'review', kind: 'say', title: 'Ask for a review', say: 'If you\'re happy with it, would you leave us a Google review? It helps neighbors find us.', body: 'Ask after a good rain, when they\'ve seen it work.' },
      { id: 'end', kind: 'end', title: 'Where does it stand?' }
    ];
  }

  function checkCards(ctx) {
    if (ctx.blocked) {
      return [
        { id: 'blocked', kind: 'do', title: 'Don\'t call this one', facts: true, body: 'This person asked not to be contacted, or the number is on a Do Not Call list. Leave them be.' }
      ];
    }
    var r = recap(ctx);
    return [
      { id: 'ready', kind: 'do', title: 'Before you call', facts: true, recap: true, acts: ['call', 'text'], body: 'Read why it stopped last time.' },
      { id: 'open', kind: 'say', title: 'Keep it light', say: hello(ctx) + ' We talked a while back about the water in your yard.' + (r ? ' ' + r : '') + ' How has it been since?', body: 'You\'re only checking in. No pressure.' },
      { id: 'end', kind: 'end', title: 'What did they say?' }
    ];
  }

  var BUILD = { call: callCards, visit: visitCards, estimate: estimateCards, close: closeCards, job: jobCards, check: checkCards };
  function cards(step, ctx) {
    ctx = ctx || {}; if (!ctx.variant) ctx.variant = 'yard';
    return (BUILD[step] || callCards)(ctx);
  }

  /* ---- endings: what happens when the step is over ----
   * stage: move the lead. next: the next action to set (days from today, hour). outcome: call outcome.
   * done: marks a step finished in the coach log. pick: show the day and time picker first. */
  var ENDS = {
    call: [
      { id: 'booked', label: 'They booked a visit', main: true, stage: 'assessment_booked', outcome: 'booked', next: { type: 'visit', days: 1, hour: 10, note: 'Free yard visit' }, pick: 'When is the visit?', undone: 'visit' },
      { id: 'later', label: 'They want a call later', stage: 'contacted', from: ['new'], outcome: 'talked', next: { type: 'call', days: 1, hour: 10, note: 'They asked for a call back' }, pick: 'When should you call?' },
      { id: 'no_answer', label: 'No answer', outcome: 'no_answer', next: { type: 'call', days: 1, hour: 16, note: 'Try again, no answer last time' }, pick: 'When will you try again?', text: true },
      { id: 'left_vm', label: 'Left a voicemail', outcome: 'left_vm', next: { type: 'call', days: 2, hour: 16, note: 'Call back after voicemail' }, pick: 'When will you try again?', text: true },
      { id: 'not_now', label: 'Not right now', stage: 'nurture', outcome: 'talked', next: { type: 'call', days: 60, hour: 10, note: 'Check back in' }, pick: 'When should you check back?' },
      { id: 'no', label: 'Not interested', stage: 'lost', outcome: 'talked', next: null },
      { id: 'dnc', label: 'Asked not to be called', dnc: true, outcome: 'dnc_request', next: null }
    ],
    visit: [
      { id: 'done', label: 'Visit done, write the estimate', main: true, done: 'visit', next: { type: 'other', days: 1, hour: 12, note: 'Write and send the estimate' }, pick: 'When will you send it?' },
      { id: 'moved', label: 'They moved the visit', next: { type: 'visit', days: 2, hour: 10, note: 'Free yard visit' }, pick: 'What\'s the new time?' },
      { id: 'noshow', label: 'Nobody was home', next: { type: 'call', days: 0, hour: 17, note: 'Nobody was home, set a new time' }, pick: 'When will you call them?' },
      { id: 'noneed', label: 'They don\'t need us', stage: 'lost', next: null }
    ],
    estimate: [
      { id: 'sent', label: 'I sent the estimate', main: true, stage: 'estimate_sent', next: { type: 'call', days: 2, hour: 10, note: 'Go through the estimate together' }, pick: 'When will you call them about it?' },
      { id: 'notyet', label: 'Not yet', next: { type: 'other', days: 1, hour: 9, note: 'Finish and send the estimate' }, pick: 'When will you finish it?' }
    ],
    close: [
      { id: 'yes', label: 'They said yes', main: true, stage: 'won', outcome: 'talked', next: { type: 'other', days: 1, hour: 9, note: 'Agreement, deposit and install date' } },
      { id: 'thinking', label: 'They\'re thinking about it', outcome: 'talked', next: { type: 'call', days: 2, hour: 10, note: 'Hear what they decided' }, pick: 'When will you talk again?' },
      { id: 'change', label: 'They want a change', outcome: 'talked', next: { type: 'other', days: 1, hour: 12, note: 'Change the estimate and send it again' }, pick: 'When will you send the new one?' },
      { id: 'no_answer', label: 'No answer', outcome: 'no_answer', next: { type: 'call', days: 1, hour: 16, note: 'Try again about the estimate' }, pick: 'When will you try again?', text: true },
      { id: 'not_now', label: 'Not right now', stage: 'nurture', outcome: 'talked', next: { type: 'call', days: 60, hour: 10, note: 'Check back in about the estimate' }, pick: 'When should you check back?' },
      { id: 'no', label: 'They said no', stage: 'lost', outcome: 'talked', next: null }
    ],
    job: [
      { id: 'dated', label: 'Install date is set', main: true, next: { type: 'visit', days: 7, hour: 8, note: 'Install day' }, pick: 'When is the install?' },
      { id: 'installed', label: 'The job is finished', done: 'job', next: { type: 'call', days: 14, hour: 10, note: 'Ask how it did in the rain, and for a review' }, pick: 'When will you check in with them?' },
      { id: 'closed', label: 'All done, nothing left', done: 'job', next: null, clear: true }
    ],
    check: [
      { id: 'back', label: 'They want to talk again', main: true, stage: 'contacted', outcome: 'talked', next: { type: 'call', days: 0, hour: 17, note: 'Set the free yard visit' }, pick: 'When will you call to set the visit?' },
      { id: 'later', label: 'Check again later', outcome: 'talked', next: { type: 'call', days: 90, hour: 10, note: 'Check back in' }, pick: 'When should you check back?' },
      { id: 'no_answer', label: 'No answer', outcome: 'no_answer', next: { type: 'call', days: 7, hour: 16, note: 'Try once more' }, pick: 'When will you try again?', text: true },
      { id: 'dnc', label: 'Asked not to be called', dnc: true, outcome: 'dnc_request', next: null }
    ]
  };
  function ends(step) { return ENDS[step] || []; }

  /* ---- "They push back": what to say back ---- */
  var PRICE = 'Most systems run between $4,500 and $12,000, depending on the yard. I need to see yours before I give you a number. The visit is free.';
  var PUSH = [
    { id: 'price', q: 'How much is it?', a: PRICE, steps: ['call', 'check'] },
    { id: 'high', q: 'That\'s a lot of money', a: 'I get it. Let\'s look at what the water is costing you now, like the sod, the smell and the foundation. If the whole plan is too much at once, I can show you which part to do first.', steps: ['close', 'visit'], stopper: 'The price' },
    { id: 'high_call', q: 'That sounds expensive', a: 'It might be less than you think. The visit is free, and you get the real number for your yard before you decide anything.', steps: ['call', 'check'] },
    { id: 'spouse', q: 'I need to ask my spouse', a: 'Of course. It\'s a decision for both of you. What time works for the two of you to go through it with me?', steps: ['call', 'visit', 'close'], stopper: 'Spouse or partner' },
    { id: 'quote', q: 'I\'m getting other quotes', a: 'Good idea. Ask each one where the water goes, what pipe and fabric they use, and who you call if it fails. I\'m happy to go line by line with you.', steps: ['close'], stopper: 'Another quote' },
    { id: 'landscaper', q: 'My landscaper can do it', a: 'They may dig a fine trench. Ask them about filter fabric, slope and where the water ends up. In our sand, a drain without fabric can clog fast.', steps: ['call', 'visit', 'close'] },
    { id: 'regrade', q: 'I\'ll just add dirt', a: 'Sometimes that\'s all it takes, and I\'ll tell you if it is. But if the ground itself is full of water, new dirt only moves the puddle.', steps: ['call', 'visit', 'close'] },
    { id: 'insurance', q: 'Won\'t insurance cover it?', a: 'Many home policies leave out slow seepage and groundwater, so check yours before you count on it. This is about keeping the water away in the first place.', steps: ['call', 'visit', 'close'] },
    { id: 'wait', q: 'I\'ll wait until later', a: 'That\'s fine. The wet season starts in May, and it\'s easier on the yard to dig when it\'s dry. Want me to call you before then?', steps: ['call', 'close', 'check'], stopper: 'Timing' },
    { id: 'selling', q: 'We\'re selling soon', a: 'Then it may matter more. Standing water on inspection day can cost you the sale or the price. A dry yard is easier to sell.', steps: ['call', 'close'] },
    { id: 'fine', q: 'It\'s been fine for years', a: 'It may be. If the water has started standing longer than it used to, something changed. The visit is free, and I\'ll tell you if you don\'t need us.', steps: ['call', 'check'] },
    { id: 'firm', q: 'Give me a price right now', a: 'I\'d be guessing, and that isn\'t fair to you. I\'ll write it up properly and send it to you.', steps: ['visit'] },
    { id: 'owners', q: 'The owners approve everything', a: 'That\'s why we start with one free visit. You get a written plan to send them, and it\'s their call.', steps: ['call', 'close'], variant: 'manager' },
    { id: 'stop', q: 'Take me off your list', a: 'I will, right now. Sorry to bother you.', steps: ['call', 'close', 'check'] }
  ];
  function pushback(step, variant) {
    return PUSH.filter(function (p) { return p.steps.indexOf(step) >= 0 && (!p.variant || p.variant === variant); });
  }
  function forStopper(value) { return PUSH.filter(function (p) { return p.stopper && p.stopper === value; })[0] || null; }

  var NEVER = ['A firm price before you\'ve seen the yard', '"Insurance will probably cover it"', '"This will flood-proof your house"'];

  /** Rows for the "what you know" recap: [{id, label, value}] in question order. */
  function known(a) {
    a = a || {};
    return Object.keys(Q).filter(function (id) { var v = a[id]; return Array.isArray(v) ? v.length : (v != null && v !== ''); })
      .map(function (id) { var v = a[id]; return { id: id, label: Q[id].short, value: (Array.isArray(v) ? v.join(', ') : String(v)) + (Q[id].unit ? ' ' + Q[id].unit : '') }; });
  }
  /** One line for the activity log: only the questions this step asks. */
  function summary(step, ctx) {
    var ids = {};
    cards(step, ctx).forEach(function (c) { (c.ask || []).forEach(function (id) { ids[id] = 1; }); });
    return known((ctx && ctx.a) || {}).filter(function (r) { return ids[r.id]; }).map(function (r) { return r.label + ': ' + r.value; }).join(' · ');
  }

  function voicemail(ctx) {
    return 'Hi ' + (ctx.first || 'there') + ', ' + (ctx.rep ? 'this is ' + ctx.rep + ' with FloGuard' : 'this is FloGuard') + ' in Port Orange. ' +
      (ctx.inbound ? 'You asked us about water in your yard.' : 'We fix standing water in yards around ' + (ctx.city || 'here') + '.') +
      ' I\'d love to take a look for free. Call me back at this number. Thanks!';
  }
  function textFor(step, ctx) {
    var hi = 'Hi ' + (ctx.first || 'there') + ', ' + (ctx.rep ? 'it\'s ' + ctx.rep + ' with FloGuard. ' : 'this is FloGuard. ');
    if (step === 'close') return hi + 'I just tried you about your drainage estimate. When is a good time to go through it?';
    if (step === 'check') return hi + 'Checking in about the water in your yard. Has it been any better? Reply STOP to opt out.';
    return hi + 'I just tried to call about the water in your yard. The visit is free and takes about 30 minutes. Is morning or afternoon better? Reply STOP to opt out.';
  }

  /** The button that moves on: quiet while Call is the main thing to press, and "Skip" when moving on means not calling. */
  function nextButton(card, o) {
    var callIsMain = !card.list && !!card.acts && card.acts[0] === 'call' && !!o.canCall && !o.dialed;
    return { label: callIsMain && o.first ? 'Skip' : 'Next', main: !callIsMain };
  }

  /** A copy of the saved coach log with unsaved edits on top. An edit set to undefined clears that answer. */
  function withEdits(saved, edits) {
    var out = { a: {}, t: {}, done: {} };
    ['a', 't', 'done'].forEach(function (part) {
      [saved, edits].forEach(function (src) {
        var from = (src && src[part]) || {};
        Object.keys(from).forEach(function (k) { if (from[k] === undefined) delete out[part][k]; else out[part][k] = from[k]; });
      });
    });
    return out;
  }

  return { withEdits: withEdits, nextButton: nextButton, STEPS: STEPS, STEP: STEP, Q: Q, NEVER: NEVER, PUSH: PUSH, stepOf: stepOf, variantOf: variantOf, cards: cards, ends: ends, pushback: pushback, forStopper: forStopper, known: known, summary: summary, recap: recap, has: has, voicemail: voicemail, textFor: textFor };
})();
