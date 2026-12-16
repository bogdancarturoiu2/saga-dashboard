// Real tax deadlines: Saga stores the 25th, ANAF moves it for weekends,
// public holidays and December.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orthodoxEaster, isWorkingDay, legalDueDate } from '../accounting/deadlines.js';

test('orthodox Easter matches the published dates', () => {
  assert.equal(orthodoxEaster(2025), '2025-04-20');
  assert.equal(orthodoxEaster(2026), '2026-04-12');
  assert.equal(orthodoxEaster(2027), '2027-05-02');
});

test('weekends and public holidays are not working days', () => {
  assert.equal(isWorkingDay('2026-12-16'), true);   // Wednesday
  assert.equal(isWorkingDay('2026-10-25'), false);  // Sunday
  assert.equal(isWorkingDay('2026-04-13'), false);  // Easter Monday
  assert.equal(isWorkingDay('2026-06-01'), false);  // Children's Day (and Pentecost Monday in 2026)
  assert.equal(isWorkingDay('2027-06-21'), false);  // Pentecost Monday 2027
});

test('a deadline on a weekend or holiday moves to the next working day', () => {
  assert.equal(legalDueDate('2026-11-25'), '2026-11-25'); // Wednesday: unchanged
  assert.equal(legalDueDate('2026-10-25'), '2026-10-26'); // Sunday -> Monday
  assert.equal(legalDueDate('2026-11-30'), '2026-12-02'); // 30 Nov and 1 Dec are holidays
});

test('the 25 December deadline is 21 December, earlier if the 21st is not a working day', () => {
  assert.equal(legalDueDate('2026-12-25'), '2026-12-21'); // Monday
  assert.equal(legalDueDate('2025-12-25'), '2025-12-19'); // the 21st was a Sunday: Friday before
});
