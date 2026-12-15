import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CALM_WIND_KT,
  DEFAULT_DECLINATION_DEG_EAST,
  DEFAULT_HIGH_CROSSWIND_KT,
  DEFAULT_RUNWAY_MAG_HEADINGS,
  recommendRunway,
  trueToMagneticFrom,
  windComponentsKt
} from './src/runwayRecommend.js';

test('defaults: 16/34 mag, ~3°E declination, calm 3 kt, high XW 10 kt', () => {
  assert.deepEqual([...DEFAULT_RUNWAY_MAG_HEADINGS], [160, 340]);
  assert.equal(DEFAULT_DECLINATION_DEG_EAST, 3);
  assert.equal(DEFAULT_CALM_WIND_KT, 3);
  assert.equal(DEFAULT_HIGH_CROSSWIND_KT, 10);
});

test('trueToMagneticFrom subtracts east declination', () => {
  assert.equal(trueToMagneticFrom(180, 3), 177);
  assert.equal(trueToMagneticFrom(2, 3), 359);
});

test('windComponentsKt: headwind on runway heading, crosswind at 90°', () => {
  const aligned = windComponentsKt(160, 160, 10);
  assert.ok(Math.abs(aligned.headwind_kt - 10) < 1e-9);
  assert.ok(Math.abs(aligned.crosswind_kt) < 1e-9);

  const rightXw = windComponentsKt(250, 160, 10);
  assert.ok(Math.abs(rightXw.headwind_kt) < 1e-9);
  assert.ok(Math.abs(rightXw.crosswind_kt - 10) < 1e-9);

  const leftXw = windComponentsKt(70, 160, 10);
  assert.ok(Math.abs(leftXw.headwind_kt) < 1e-9);
  assert.ok(Math.abs(leftXw.crosswind_kt + 10) < 1e-9);
});

test('recommendRunway picks 16 for south wind (true ~163 → mag ~160)', () => {
  const r = recommendRunway({
    windTrueFromDeg: 163,
    speedKt: 12,
    declinationDegEast: 3
  });
  assert.equal(r.recommendation, '16');
  assert.equal(r.label, 'Rwy 16');
  assert.equal(r.reason, 'max_headwind');
  assert.ok(r.headwind_kt > 10);
  assert.ok(r.crosswind_abs_kt < 1);
  assert.equal(r.crosswind_high, false);
  assert.match(r.note, /informational only/i);
});

test('recommendRunway picks 34 for north wind', () => {
  const r = recommendRunway({
    windTrueFromDeg: 343,
    speedKt: 10,
    declinationDegEast: 3
  });
  assert.equal(r.recommendation, '34');
  assert.equal(r.runway, 34);
  assert.ok(r.headwind_kt > 8);
});

test('recommendRunway uses gust speed when gusting for headwind choice', () => {
  // Sustained favors neither clearly; gust from ~250 true → mag ~247 favors 16 with large XW
  const withGust = recommendRunway({
    windTrueFromDeg: 250,
    speedKt: 8,
    gustKt: 22,
    declinationDegEast: 3
  });
  assert.equal(withGust.used_gust, true);
  assert.equal(withGust.speed_used_kt, 22);
  assert.equal(withGust.recommendation, '16');
  assert.ok(withGust.crosswind_abs_kt > 10);
  assert.equal(withGust.crosswind_high, true);

  const noGust = recommendRunway({
    windTrueFromDeg: 250,
    speedKt: 8,
    declinationDegEast: 3
  });
  assert.equal(noGust.used_gust, false);
  assert.equal(noGust.speed_used_kt, 8);
});

test('recommendRunway returns either (calm) for light wind under threshold', () => {
  const r = recommendRunway({
    windTrueFromDeg: 160,
    speedKt: 2,
    declinationDegEast: 3
  });
  assert.equal(r.recommendation, 'either');
  assert.equal(r.label, 'either (calm)');
  assert.equal(r.reason, 'light_or_calm');
  assert.equal(r.crosswind_kt, null);
  assert.equal(r.crosswind_high, false);
});

test('recommendRunway returns either (calm) for variable wind', () => {
  const r = recommendRunway({
    windVariable: true,
    speedKt: 8,
    gustKt: 12
  });
  assert.equal(r.recommendation, 'either');
  assert.equal(r.label, 'either (calm)');
  assert.equal(r.reason, 'variable_wind');
});

test('recommendRunway returns either (calm) when direction missing', () => {
  const r = recommendRunway({ speedKt: 10 });
  assert.equal(r.recommendation, 'either');
  assert.equal(r.reason, 'light_or_calm');
});

test('recommendRunway flags high crosswind over 10 kt as informational', () => {
  // Wind nearly perpendicular to 16/34
  const r = recommendRunway({
    windTrueFromDeg: 253,
    speedKt: 15,
    declinationDegEast: 3
  });
  assert.ok(['16', '34'].includes(r.recommendation));
  assert.ok(r.crosswind_abs_kt > 10);
  assert.equal(r.crosswind_high, true);
  assert.match(r.note, /not a clearance|pilot judgment/i);
});

test('crosswind math is consistent across reciprocal runways', () => {
  const a = recommendRunway({
    windTrueFromDeg: 163,
    speedKt: 20,
    declinationDegEast: 3
  });
  const mag = trueToMagneticFrom(163, 3);
  const for16 = windComponentsKt(mag, 160, 20);
  const for34 = windComponentsKt(mag, 340, 20);
  assert.ok(for16.headwind_kt > for34.headwind_kt);
  assert.equal(a.recommendation, '16');
  assert.ok(Math.abs(a.headwind_kt - Math.round(for16.headwind_kt * 10) / 10) < 0.05);
  assert.ok(Math.abs(a.crosswind_abs_kt - Math.abs(Math.round(for16.crosswind_kt * 10) / 10)) < 0.05);
});
