import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  mergeProgressRows,
  loadPrivateBankRemaps,
  loadPrivateBankRetirements
} from './src/privateBankRemap.js';

test('mergeProgressRows prefers richer history and sums counters', () => {
  const dest = {
    user_key: 'u1',
    card_id: 'private_written_159',
    ease: 2.5,
    interval_days: 1,
    due_at: '2026-01-01T00:00:00.000Z',
    reps: 2,
    lapses: 0,
    last_result: 'good',
    last_studied_at: '2026-01-01T00:00:00.000Z',
    missed_count: 1,
    correct_count: 2,
    answers_total: 3,
    answers_correct: 2
  };
  const src = {
    user_key: 'u1',
    card_id: 'private_written_161',
    ease: 2.6,
    interval_days: 4,
    due_at: '2026-02-01T00:00:00.000Z',
    reps: 5,
    lapses: 1,
    last_result: 'easy',
    last_studied_at: '2026-01-15T00:00:00.000Z',
    missed_count: 2,
    correct_count: 4,
    answers_total: 6,
    answers_correct: 4
  };
  const merged = mergeProgressRows(dest, src);
  assert.equal(merged.reps, 5);
  assert.equal(merged.lapses, 1);
  assert.equal(merged.missed_count, 3);
  assert.equal(merged.correct_count, 6);
  assert.equal(merged.answers_total, 9);
  assert.equal(merged.answers_correct, 6);
  assert.equal(merged.due_at, '2026-02-01T00:00:00.000Z');
  assert.equal(merged.last_result, 'easy');
});

test('rescan-remaps.json loads with unique from→to pairs', async () => {
  const remaps = await loadPrivateBankRemaps();
  assert.ok(remaps.length >= 33);
  const fromIds = new Set(remaps.map((r) => r.fromId));
  assert.equal(fromIds.size, remaps.length, 'from_ids must be unique');
  for (const row of remaps) {
    assert.match(row.fromId, /^private_written_\d{3}$/);
    assert.match(row.toId, /^private_written_\d{3}$/);
    assert.notEqual(row.fromId, row.toId);
  }
  // Verified extras from page inspection
  assert.ok(remaps.some((r) => r.oldNum === 360 && r.newNum === 359));
  assert.ok(remaps.some((r) => r.oldNum === 174 && r.newNum === 173));
});

test('private-import includes restored only-in-new bank numbers', async () => {
  const raw = JSON.parse(
    await readFile(new URL('./content/private-import/private-import.json', import.meta.url), 'utf8')
  );
  const nums = new Set(
    raw.cards.map((c) => {
      const m = String(c.source || '').match(/#(\d+)/);
      return m ? Number(m[1]) : null;
    })
  );
  for (const n of [16, 211, 234, 263, 274, 359, 372, 462, 463, 99, 446, 449]) {
    assert.ok(nums.has(n), `missing #${n}`);
  }
  assert.equal(nums.has(290), false, '#290 must stay absent (scan gap, not remapped)');
  assert.equal(
    raw.cards.some((c) => c.id === 'private_written_290'),
    false
  );
  const c99 = raw.cards.find((c) => c.id === 'private_written_099');
  assert.ok(c99);
  assert.match(String(c99.choices[1]), /10 minutes/i);
  assert.match(String(c99.answer), /30 minutes/i);
  const c446 = raw.cards.find((c) => c.id === 'private_written_446');
  assert.match(String(c446.question), /Norfolk International/i);
  const c449 = raw.cards.find((c) => c.id === 'private_written_449');
  assert.match(String(c449.question), /taxiway directional sign/i);
});

test('rescan-retire.json lists absent #290 only', async () => {
  const retired = await loadPrivateBankRetirements();
  assert.ok(retired.some((r) => r.id === 'private_written_290'));
  assert.equal(retired.length, 1);
});

test('rescan apply-all updates key new-scan bodies', async () => {
  const raw = JSON.parse(
    await readFile(new URL('./content/private-import/private-import.json', import.meta.url), 'utf8')
  );
  const by = Object.fromEntries(raw.cards.map((c) => [c.id, c]));
  assert.match(String(by.private_written_015.choices[0]), /^1$/);
  assert.match(String(by.private_written_332.question), /generally stable/i);
  assert.match(String(by.private_written_334.answer), /closed runway/i);
  assert.match(String(by.private_written_360.question), /departing behind/i);
  assert.match(String(by.private_written_376.question), /Airspace/i);
  assert.match(String(by.private_written_382.question), /Figure 54/i);
  assert.match(String(by.private_written_408.question), /Impulsivity/i);
  assert.match(String(by.private_written_409.answer), /It could happen to me/i);
  assert.equal(by.private_written_410.choices[1], 'Taking chances is foolish');
  assert.equal(by.private_written_411.choices[2], 'I am not helpless');
  assert.match(String(by.private_written_422.question), /downwind landing/i);
  assert.equal(by.private_written_452.answer, '7500');
});

test('Ron-approved text sheet part 1 samples', async () => {
  const raw = JSON.parse(
    await readFile(new URL('./content/private-import/private-import.json', import.meta.url), 'utf8')
  );
  const by = Object.fromEntries(raw.cards.map((c) => [c.id, c]));
  assert.match(String(by.private_written_012.choices[0]), /VFR/i);
  assert.match(String(by.private_written_200.choices[0]), /29\.92" Hg/);
  assert.match(String(by.private_written_200.answer), /29\.92" Hg/);
  assert.match(String(by.private_written_178.choices[0]), /Earth/i);
  assert.match(String(by.private_written_254.question), /advection fog/i);
  assert.match(String(by.private_written_346.question), /Class C airspace/i);
  assert.match(String(by.private_written_405.choices[2]), /2,000 feet AGL/i);
});

test('Ron-approved text sheet part 2 samples', async () => {
  const raw = JSON.parse(
    await readFile(new URL('./content/private-import/private-import.json', import.meta.url), 'utf8')
  );
  const by = Object.fromEntries(raw.cards.map((c) => [c.id, c]));
  assert.match(String(by.private_written_386.question), /Figure 55/i);
  assert.match(String(by.private_written_386.question), /5 feet per second/i);
  assert.equal(by.private_written_386.choices[0], '75 MPH');
  assert.equal(by.private_written_386.answer, '82 MPH');
  assert.equal(by.private_written_454.choices[0], 'Class C');
  assert.equal(by.private_written_454.answer, 'Class E');
});
