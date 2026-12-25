// Run: node test/connector.test.js
const assert = require('assert');
const { tdcsDemo, seminarDemo } = require('./dummy-events');
const { makeEvent } = require('./gas-mock');
let n = 0;
function t(name, fn) { fn(); n++; console.log('  ✓ ' + name); }

console.log('Event A: tDCS demo (2 sessions, items, payment check, no key)');
const A = tdcsDemo();
t('config', () => {
  const r = A.get({ action: 'config' });
  assert.ok(r.ok); assert.deepStrictEqual(r.config.sessions, ['Day 1', 'Day 2']);
  assert.deepStrictEqual(r.config.items, ['Conference kit', 'Lunch coupon']);
  assert.strictEqual(r.config.tagColors['Lecture + Workshop'], '#e07b00');
  assert.strictEqual(r.config.keyRequired, false);
});
t('lookup is case/space-insensitive', () => {
  const r = A.get({ action: 'lookup', id: ' tdcs-0002 ', session: 'Day 1' });
  assert.ok(r.found); assert.strictEqual(r.person.name, 'Malee Srisuk');
  assert.strictEqual(r.person.tag, 'Lecture + Workshop'); assert.strictEqual(r.person.fields['Workshop room'], '4AB');
  assert.strictEqual(r.alreadyCheckedIn, false);
});
t('unknown id', () => { const r = A.get({ action: 'lookup', id: 'NOPE', session: 'Day 1' }); assert.ok(r.ok); assert.strictEqual(r.found, false); });
t('payment warning flag', () => {
  assert.strictEqual(A.get({ action: 'lookup', id: 'TDCS-0003' }).person.statusOk, false);
  assert.strictEqual(A.get({ action: 'lookup', id: 'TDCS-0004' }).person.statusOk, true);
});
t('search by name, partial phone digits, email', () => {
  assert.strictEqual(A.get({ action: 'search', q: 'malee' }).results[0].id, 'TDCS-0002');
  assert.strictEqual(A.get({ action: 'search', q: '3334444' }).results[0].id, 'TDCS-0003');
  assert.strictEqual(A.get({ action: 'search', q: 'pim@' }).results[0].id, 'TDCS-0004');
  assert.strictEqual(A.get({ action: 'search', q: 'x' }).ok, false);
});
t('check in Day 1 writes log row with items', () => {
  const r = A.post({ action: 'checkin', id: 'TDCS-0002', session: 'Day 1', items: ['Conference kit', 'Lunch coupon', 'Bogus'], staff: 'Sophida', device: 'dev-a', clientId: 'c1' });
  assert.ok(r.recorded); assert.strictEqual(r.duplicate, false);
  const log = A.ss.getSheetByName('Check-in log').values;
  assert.strictEqual(log.length, 2); assert.strictEqual(log[1][4], 'Conference kit, Lunch coupon'); assert.strictEqual(log[1][5], 'Sophida');
});
t('second scan same session is flagged duplicate', () => {
  assert.strictEqual(A.get({ action: 'lookup', id: 'TDCS-0002', session: 'Day 1' }).alreadyCheckedIn, true);
  const r = A.post({ action: 'checkin', id: 'TDCS-0002', session: 'Day 1', clientId: 'c2', staff: 'Weerapon' });
  assert.strictEqual(r.duplicate, true); assert.strictEqual(r.firstCheckin.staff, 'Sophida');
});
t('same person on Day 2 is not a duplicate', () => {
  assert.strictEqual(A.get({ action: 'lookup', id: 'TDCS-0002', session: 'Day 2' }).alreadyCheckedIn, false);
  assert.strictEqual(A.post({ action: 'checkin', id: 'TDCS-0002', session: 'Day 2', clientId: 'c3' }).duplicate, false);
});
t('offline replay with same clientId is not written twice', () => {
  const before = A.ss.getSheetByName('Check-in log').values.length;
  const r = A.post({ action: 'checkin', id: 'TDCS-0002', session: 'Day 2', clientId: 'c3', source: 'offline' });
  assert.strictEqual(r.replay, true); assert.strictEqual(A.ss.getSheetByName('Check-in log').values.length, before);
});
t('unknown session rejected', () => { assert.strictEqual(A.post({ action: 'checkin', id: 'TDCS-0001', session: 'Day 9' }).ok, false); });
t('stats per session ignore duplicates', () => {
  const s = A.get({ action: 'stats' });
  assert.strictEqual(s.total, 4);
  assert.deepStrictEqual(s.sessions, [{ session: 'Day 1', checkedIn: 1 }, { session: 'Day 2', checkedIn: 1 }]);
});
t('roster marks checked sessions', () => {
  const p = A.get({ action: 'roster' }).people.find(x => x.id === 'TDCS-0002');
  assert.deepStrictEqual(p.checkedSessions, ['Day 1', 'Day 2']);
});

console.log('Event B: seminar demo (different columns, no sessions, no items, access key)');
const B = seminarDemo();
const K = { key: 'demo-key-123' };
t('key required', () => {
  assert.strictEqual(B.get({ action: 'config' }).ok, false);
  assert.strictEqual(B.get({ action: 'config', key: 'wrong' }).ok, false);
  const r = B.get(Object.assign({ action: 'config' }, K));
  assert.ok(r.ok); assert.deepStrictEqual(r.config.sessions, []); assert.strictEqual(r.config.keyRequired, true);
});
t('lookup with custom id/name columns and numeric id', () => {
  const r = B.get(Object.assign({ action: 'lookup', id: 's-17' }, K));
  assert.strictEqual(r.person.name, 'Kanya Wong'); assert.strictEqual(r.person.tagColor, '#16a34a');
  assert.strictEqual(r.person.statusOk, undefined);
  assert.strictEqual(B.get(Object.assign({ action: 'lookup', id: '42' }, K)).person.name, 'Numeric Id Person');
});
t('check in with no session; key also accepted in body', () => {
  const r = B.post({ action: 'checkin', id: 'S-18', items: ['Conference kit'], key: 'demo-key-123', clientId: 'b1' });
  assert.ok(r.recorded); assert.strictEqual(r.duplicate, false);
  const log = B.ss.getSheetByName('Attendance').values;
  assert.strictEqual(log[1][2], 'S-18'); assert.strictEqual(log[1][4], '', 'items not in config are dropped');
  assert.strictEqual(B.post({ action: 'checkin', id: 'S-18', key: 'demo-key-123', clientId: 'b2' }).duplicate, true);
  assert.strictEqual(B.post({ action: 'checkin', id: 'S-18', clientId: 'b3' }).ok, false);
});
t('stats with single implicit session', () => {
  assert.deepStrictEqual(B.get(Object.assign({ action: 'stats' }, K)).sessions, [{ session: '', checkedIn: 1 }]);
});
t('events are isolated', () => { assert.strictEqual(A.get({ action: 'lookup', id: 'S-17' }).found, false); });

console.log('Fresh Sheet: setup() creates tabs');
t('setup on empty spreadsheet', () => {
  const E = makeEvent();
  E.ctx.setup();
  assert.strictEqual(E.ss.tz, 'Asia/Bangkok');
  assert.ok(E.ss.getSheetByName('Config')); assert.ok(E.ss.getSheetByName('Participants')); assert.ok(E.ss.getSheetByName('Check-in log'));
  assert.deepStrictEqual(E.ss.getSheetByName('Participants').values[0].slice(0, 2), ['RegID', 'Name']);
  assert.ok(E.get({ action: 'config' }).ok);
});

console.log('Sheet checker and ID filler');
t('checkSheet passes on demo A but warns about sequential IDs', () => {
  const r = A.ctx.checkSheet();
  assert.strictEqual(r.errors.length, 0, r.errors.join(';')); assert.strictEqual(r.people, 4);
  assert.ok(r.warnings.some(w => /look sequential/.test(w)));
  assert.ok(r.warnings.some(w => /time zone is America/.test(w)));
});
t('checkSheet catches missing columns, duplicate and blank IDs', () => {
  const E = tdcsDemo();
  const rows = E.ss.getSheetByName('Participants').values;
  rows.push(['TDCS-0001', 'Copy Person', 'X', 'Onsite lecture', '', '', '', 'Paid']);
  rows.push(['', 'No Id Yet', 'X', 'Mystery ticket', '', '', '', 'Paid']);
  let r = E.ctx.checkSheet();
  assert.ok(r.errors.some(e => /TDCS-0001 is used twice/.test(e)));
  assert.ok(r.errors.some(e => /name but no ID/.test(e)));
  rows[0][7] = 'Paid status';
  r = E.ctx.checkSheet();
  assert.ok(r.errors.some(e => /status_field: column "Payment"/.test(e)));
});
t('fillMissingIds makes unique random IDs with the prefix and leaves others alone', () => {
  const E = seminarDemo();
  const g = E.ss.getSheetByName('Guests').values;
  g.push(['', 'New Guest One', 'Physiology', 'Student', '0811']);
  g.push(['', 'New Guest Two', 'Physiology', 'Staff', '0812']);
  g.push(['', '', '', '', '']);
  E.ss.getSheetByName('Config').values.find(r => r[0] === 'id_prefix') || E.ss.getSheetByName('Config').values.push(['id_prefix', 'SEM', '']);
  assert.strictEqual(E.ctx.fillMissingIds(), 2);
  const a = g[4][0], b = g[5][0];
  assert.match(a, /^SEM-[2-9A-HJ-NP-Z]{5}$/); assert.notStrictEqual(a, b);
  assert.strictEqual(g[1][0], 'S-17'); assert.strictEqual(g[6][0], '');
  assert.strictEqual(E.get({ action: 'lookup', id: a, key: 'demo-key-123' }).person.name, 'New Guest One');
});

console.log('PIN column');
t('PIN: fill, look up, check in under the real ID, validate', () => {
  const E = tdcsDemo();
  const cfg = E.ss.getSheetByName('Config').values; cfg.push(['pin_column', 'PIN', '']);
  const rows = E.ss.getSheetByName('Participants').values;
  rows[0].push('PIN'); rows.slice(1).forEach(r => r.push(''));
  assert.ok(E.ctx.checkSheet().errors.some(e => /4 row\(s\) have no PIN/.test(e)));
  E.ctx.fillMissingIds();
  const pins = rows.slice(1).map(r => r[8]);
  pins.forEach(p => assert.match(p, /^\d{6}$/)); assert.strictEqual(new Set(pins).size, 4);
  assert.strictEqual(E.ctx.checkSheet().errors.length, 0);
  const r = E.get({ action: 'lookup', id: pins[1], session: 'Day 1' });
  assert.strictEqual(r.person.id, 'TDCS-0002');
  const c = E.post({ action: 'checkin', id: pins[1], session: 'Day 1', clientId: 'p1' });
  assert.ok(c.recorded); assert.strictEqual(E.ss.getSheetByName('Check-in log').values[1][2], 'TDCS-0002');
  assert.strictEqual(E.get({ action: 'lookup', id: 'TDCS-0002', session: 'Day 1' }).alreadyCheckedIn, true);
  assert.strictEqual(E.get({ action: 'roster' }).people[1].pin, pins[1]);
  rows[2][8] = pins[0];
  assert.ok(E.ctx.checkSheet().errors.some(e => /PIN .* is used twice/.test(e)));
});

t('tag_labels changes only the words staff see', () => {
  const F = tdcsDemo(), cfg = F.ss.getSheetByName('Config').values;
  cfg.push(['tag_labels', 'Lecture + Workshop=ROOM OK', '']);
  const p = F.get({ action: 'lookup', id: 'TDCS-0002', session: 'Day 1' }).person;
  assert.strictEqual(p.tag, 'ROOM OK'); assert.strictEqual(p.tagColor, '#e07b00'); assert.strictEqual(p.fields['Ticket type'], 'Lecture + Workshop');
  assert.strictEqual(F.get({ action: 'roster' }).people[1].tag, 'ROOM OK');
  assert.strictEqual(F.ctx.checkSheet().errors.length, 0);
});

console.log(`\n${n} checks passed`);
