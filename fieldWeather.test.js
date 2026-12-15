import assert from 'node:assert/strict';
import test from 'node:test';
import {
  densityAltitudeFt,
  fahrenheitToCelsius,
  pressureAltitudeFromAltimeter,
  vaporPressureHpa
} from './src/densityAltitude.js';
import {
  DEFAULT_FIELD_ELEVATION_FT,
  DEFAULT_METAR_STATION_ID,
  MAX_OBS_AGE_MS,
  clearFieldWeatherCache,
  formatMetarZulu,
  getFieldWeather,
  hpaToInHg,
  knotsToMph,
  mapMetarObservation,
  metersToFeet,
  metarObsTimeMs
} from './src/fieldWeather.js';

test('default METAR station is KGRK (Robert Gray AAF)', () => {
  assert.equal(DEFAULT_METAR_STATION_ID, 'KGRK');
});

test('default FLF field elevation is 1148 ft for density altitude', () => {
  assert.equal(DEFAULT_FIELD_ELEVATION_FT, 1148);
});

test('density altitude rises when temperature rises at fixed altimeter', () => {
  const cool = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 30.0,
    tempC: 10,
    dewpointC: 0
  });
  const hot = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 30.0,
    tempC: 35,
    dewpointC: 15
  });
  assert.ok(cool != null && hot != null);
  assert.ok(hot > cool);
});

test('density altitude rises when altimeter falls (higher pressure altitude)', () => {
  const highPress = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 30.2,
    tempC: 25,
    dewpointC: 10
  });
  const lowPress = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 29.6,
    tempC: 25,
    dewpointC: 10
  });
  assert.ok(lowPress > highPress);
});

test('pressure altitude formula matches 1000 ft per inHg rule of thumb', () => {
  const pa = pressureAltitudeFromAltimeter(1270, 29.92);
  assert.equal(Math.round(pa), 1270);
  const low = pressureAltitudeFromAltimeter(1270, 28.92);
  assert.equal(Math.round(low), 2270);
});

test('humidity increases density altitude vs dry at same temp', () => {
  const dry = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 29.92,
    tempC: 30,
    dewpointC: -10
  });
  const humid = densityAltitudeFt({
    elevationFt: 1270,
    altimeterInHg: 29.92,
    tempC: 30,
    dewpointC: 25
  });
  assert.ok(humid > dry);
  assert.ok(vaporPressureHpa(25) > vaporPressureHpa(-10));
});

test('densityAltitudeFt returns null without pressure or temp', () => {
  assert.equal(densityAltitudeFt({ elevationFt: 1270, tempC: 20 }), null);
  assert.equal(
    densityAltitudeFt({ elevationFt: 1270, altimeterInHg: 30, tempC: Number.NaN }),
    null
  );
});

test('unit helpers convert METAR fields', () => {
  assert.ok(Math.abs(hpaToInHg(1013.25) - 29.921) < 0.01);
  assert.equal(Math.round(metersToFeet(387)), 1270);
  assert.ok(Math.abs(knotsToMph(10) - 11.5) < 0.05);
  assert.equal(fahrenheitToCelsius(32), 0);
});

function sampleMetar(overrides = {}) {
  return {
    icaoId: 'KGRK',
    obsTime: Math.floor(Date.parse('2026-06-15T15:53:00Z') / 1000),
    reportTime: '2026-06-15T16:00:00.000Z',
    temp: 30,
    dewp: 18,
    wdir: 180,
    wspd: 8,
    wgst: 14,
    altim: 1015.9,
    elev: 311,
    name: 'Killeen-Ft Hood Rgnl, TX, US',
    rawOb: 'METAR KGRK 151553Z AUTO 18008G14KT 10SM CLR 30/18 A3000',
    ...overrides
  };
}

test('metarObsTimeMs and formatMetarZulu use observation time', () => {
  const obs = sampleMetar();
  const ms = metarObsTimeMs(obs);
  assert.equal(ms, Date.parse('2026-06-15T15:53:00Z'));
  assert.equal(formatMetarZulu(ms), '15:53Z');
});

test('mapMetarObservation computes wind, DA, and station label with Zulu time', () => {
  const nowMs = Date.parse('2026-06-15T16:00:00Z');
  const mapped = mapMetarObservation(sampleMetar(), { nowMs });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.station_id, 'KGRK');
  assert.equal(mapped.label, 'KGRK 15:53Z');
  assert.equal(mapped.elevation_source, 'field_config');
  assert.equal(mapped.elevation_ft, 1148);
  assert.equal(mapped.metar_station_elevation_ft, 1020);
  assert.equal(mapped.wind.cardinal, 'S');
  assert.equal(mapped.wind.speed_kt, 8);
  assert.equal(mapped.wind.gust_kt, 14);
  assert.equal(mapped.wind.gust_reported, true);
  assert.equal(mapped.wind.gust_label, 'G 14');
  assert.ok(Number.isFinite(mapped.density_altitude_ft));
  assert.match(mapped.disclaimer, /not an official weather briefing/i);
  assert.equal(mapped.source, 'aviationweather_metar');
  assert.equal(mapped.runway.recommendation, '16');
  assert.equal(mapped.runway.used_gust, true);
  assert.equal(mapped.runway.speed_used_kt, 14);
  assert.match(mapped.runway.note, /informational only/i);
});

test('mapMetarObservation DA uses FIELD_ELEVATION_FT not METAR station elev', () => {
  const nowMs = Date.parse('2026-06-15T16:00:00Z');
  const atField = mapMetarObservation(sampleMetar(), {
    nowMs,
    fieldElevationFt: 1148
  });
  const atStation = mapMetarObservation(sampleMetar(), {
    nowMs,
    fieldElevationFt: 1020
  });
  assert.equal(atField.elevation_source, 'field_config');
  assert.equal(atField.elevation_ft, 1148);
  assert.equal(atField.metar_station_elevation_ft, 1020);
  assert.equal(atStation.elevation_ft, 1020);
  assert.ok(atField.density_altitude_ft > atStation.density_altitude_ft);
});

test('mapMetarObservation always labels gusts even when none reported', () => {
  const mapped = mapMetarObservation(sampleMetar({ wgst: null }), {
    nowMs: Date.parse('2026-06-15T16:00:00Z')
  });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.wind.gust_reported, false);
  assert.equal(mapped.wind.gust_kt, null);
  assert.equal(mapped.wind.gust_label, 'G --');
  assert.equal(mapped.runway.used_gust, false);
});

test('mapMetarObservation marks stale observations unavailable', () => {
  const nowMs = Date.parse('2026-06-15T15:53:00Z') + MAX_OBS_AGE_MS + 60_000;
  const mapped = mapMetarObservation(sampleMetar(), { nowMs });
  assert.equal(mapped.ok, false);
  assert.equal(mapped.reason, 'stale');
  assert.equal(mapped.density_altitude_ft, undefined);
  assert.equal(mapped.label, 'KGRK 15:53Z');
});

test('mapMetarObservation tolerates missing wind and altimeter', () => {
  const mapped = mapMetarObservation(
    sampleMetar({ wdir: null, wspd: null, wgst: null, altim: null }),
    { nowMs: Date.parse('2026-06-15T16:00:00Z') }
  );
  assert.equal(mapped.ok, true);
  assert.equal(mapped.station_id, 'KGRK');
  assert.equal(mapped.wind.speed_kt, null);
  assert.equal(mapped.wind.gust_label, 'G --');
  assert.equal(mapped.altimeter_inhg, null);
  assert.equal(mapped.density_altitude_ft, null);
  assert.equal(mapped.runway.recommendation, 'either');
  assert.equal(mapped.runway.label, 'either (calm)');
});

test('mapMetarObservation handles VRB wind without cardinal', () => {
  const mapped = mapMetarObservation(sampleMetar({ wdir: 'VRB', wgst: null }), {
    nowMs: Date.parse('2026-06-15T16:00:00Z')
  });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.wind.variable, true);
  assert.equal(mapped.wind.direction_deg, null);
  assert.equal(mapped.wind.cardinal, null);
  assert.equal(mapped.wind.gust_label, 'G --');
  assert.equal(mapped.runway.recommendation, 'either');
  assert.equal(mapped.runway.label, 'either (calm)');
  assert.equal(mapped.runway.reason, 'variable_wind');
});

test('mapMetarObservation calm wind suggests either runway', () => {
  const mapped = mapMetarObservation(sampleMetar({ wdir: 340, wspd: 2, wgst: null }), {
    nowMs: Date.parse('2026-06-15T16:00:00Z')
  });
  assert.equal(mapped.runway.recommendation, 'either');
  assert.equal(mapped.runway.label, 'either (calm)');
});

test('getFieldWeather caches successful upstream responses', async () => {
  clearFieldWeatherCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      async json() {
        return [sampleMetar()];
      }
    };
  };
  const now = Date.parse('2026-06-15T16:00:00Z');
  const a = await getFieldWeather({
    stationId: 'KGRK',
    fetchImpl,
    nowMs: now,
    cacheTtlMs: 90_000
  });
  const b = await getFieldWeather({
    stationId: 'KGRK',
    fetchImpl,
    nowMs: now + 10_000,
    cacheTtlMs: 90_000
  });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(b.cached, true);
  assert.equal(calls, 1);
});

test('getFieldWeather surfaces upstream HTTP failures', async () => {
  clearFieldWeatherCache();
  const fetchImpl = async () => ({ ok: false, status: 503 });
  const payload = await getFieldWeather({
    stationId: 'KGRK',
    fetchImpl,
    nowMs: Date.now()
  });
  assert.equal(payload.ok, false);
  assert.equal(payload.reason, 'upstream_http');
  assert.equal(payload.status, 503);
});

test('getFieldWeather returns no_observation when list is empty', async () => {
  clearFieldWeatherCache();
  const fetchImpl = async () => ({
    ok: true,
    async json() {
      return [];
    }
  });
  const payload = await getFieldWeather({
    stationId: 'KGRK',
    fetchImpl,
    nowMs: Date.now()
  });
  assert.equal(payload.ok, false);
  assert.equal(payload.reason, 'no_observation');
});

test('getFieldWeather uses DEFAULT_METAR_STATION_ID when stationId omitted', async () => {
  clearFieldWeatherCache();
  let requestedIds = null;
  const fetchImpl = async (url) => {
    requestedIds = new URL(url).searchParams.get('ids');
    return {
      ok: true,
      async json() {
        return [sampleMetar()];
      }
    };
  };
  const payload = await getFieldWeather({
    fetchImpl,
    nowMs: Date.parse('2026-06-15T16:00:00Z'),
    cacheTtlMs: 90_000
  });
  assert.equal(requestedIds, 'KGRK');
  assert.equal(payload.ok, true);
  assert.equal(payload.station_id, 'KGRK');
});
