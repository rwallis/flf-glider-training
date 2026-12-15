import assert from 'node:assert/strict';
import test from 'node:test';
import {
  KTXBRIGG3_PWS_ELEVATION_FT,
  densityAltitudeFt,
  fahrenheitToCelsius,
  pressureAltitudeFromAltimeter,
  vaporPressureHpa
} from './src/densityAltitude.js';
import {
  DEFAULT_PWS_STATION_ID,
  MAX_OBS_AGE_MS,
  clearFieldWeatherCache,
  getFieldWeather,
  mapWuObservation
} from './src/fieldWeather.js';

test('KTXBRIGG3 fallback elevation is the WU dashboard 1148 ft', () => {
  assert.equal(KTXBRIGG3_PWS_ELEVATION_FT, 1148);
  assert.equal(DEFAULT_PWS_STATION_ID, 'KTXBRIGG3');
});

test('density altitude rises when temperature rises at fixed altimeter', () => {
  const cool = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 30.0,
    tempC: 10,
    dewpointC: 0
  });
  const hot = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 30.0,
    tempC: 35,
    dewpointC: 15
  });
  assert.ok(cool != null && hot != null);
  assert.ok(hot > cool);
});

test('density altitude rises when altimeter falls (higher pressure altitude)', () => {
  const highPress = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 30.2,
    tempC: 25,
    dewpointC: 10
  });
  const lowPress = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 29.6,
    tempC: 25,
    dewpointC: 10
  });
  assert.ok(lowPress > highPress);
});

test('pressure altitude formula matches 1000 ft per inHg rule of thumb', () => {
  const pa = pressureAltitudeFromAltimeter(1148, 29.92);
  assert.equal(Math.round(pa), 1148);
  const low = pressureAltitudeFromAltimeter(1148, 28.92);
  assert.equal(Math.round(low), 2148);
});

test('humidity increases density altitude vs dry at same temp', () => {
  const dry = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 29.92,
    tempC: 30,
    dewpointC: -10
  });
  const humid = densityAltitudeFt({
    elevationFt: 1148,
    altimeterInHg: 29.92,
    tempC: 30,
    dewpointC: 25
  });
  assert.ok(humid > dry);
  assert.ok(vaporPressureHpa(25) > vaporPressureHpa(-10));
});

test('densityAltitudeFt returns null without pressure or temp', () => {
  assert.equal(densityAltitudeFt({ elevationFt: 1148, tempC: 20 }), null);
  assert.equal(
    densityAltitudeFt({ elevationFt: 1148, altimeterInHg: 30, tempC: Number.NaN }),
    null
  );
});

test('fahrenheitToCelsius converts known points', () => {
  assert.equal(fahrenheitToCelsius(32), 0);
  assert.ok(Math.abs(fahrenheitToCelsius(86) - 30) < 1e-9);
});

function sampleWuObs(overrides = {}) {
  return {
    stationID: 'KTXBRIGG3',
    obsTimeUtc: '2026-06-15T18:00:00Z',
    elevation: 1148,
    winddir: 180,
    imperial: {
      temp: 86,
      dewpt: 68,
      windSpeed: 8,
      windGust: 14,
      pressure: 29.92
    },
    ...overrides
  };
}

test('mapWuObservation computes wind cardinal, DA, and elevation source', () => {
  const nowMs = Date.parse('2026-06-15T18:02:00Z');
  const mapped = mapWuObservation(sampleWuObs(), { nowMs });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.elevation_source, 'pws_reported');
  assert.equal(mapped.elevation_ft, 1148);
  assert.equal(mapped.wind.cardinal, 'S');
  assert.equal(mapped.wind.speed_mph, 8);
  assert.equal(mapped.wind.gust_mph, 14);
  assert.ok(Number.isFinite(mapped.density_altitude_ft));
  assert.match(mapped.disclaimer, /not an official weather source/i);
  assert.match(mapped.label, /FLF field PWS/);
});

test('mapWuObservation falls back to dashboard elevation when PWS omits it', () => {
  const obs = sampleWuObs();
  delete obs.elevation;
  const mapped = mapWuObservation(obs, { nowMs: Date.parse('2026-06-15T18:02:00Z') });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.elevation_ft, 1148);
  assert.equal(mapped.elevation_source, 'pws_dashboard_fallback_1148ft');
});

test('mapWuObservation marks stale observations unavailable', () => {
  const nowMs = Date.parse('2026-06-15T18:00:00Z') + MAX_OBS_AGE_MS + 60_000;
  const mapped = mapWuObservation(sampleWuObs(), { nowMs });
  assert.equal(mapped.ok, false);
  assert.equal(mapped.reason, 'stale');
  assert.equal(mapped.density_altitude_ft, undefined);
});

test('getFieldWeather returns wu_api_key_missing without a key', async () => {
  clearFieldWeatherCache();
  const payload = await getFieldWeather({ apiKey: '' });
  assert.equal(payload.ok, false);
  assert.equal(payload.reason, 'wu_api_key_missing');
});

test('getFieldWeather caches successful upstream responses', async () => {
  clearFieldWeatherCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      async json() {
        return { observations: [sampleWuObs()] };
      }
    };
  };
  const now = Date.parse('2026-06-15T18:02:00Z');
  const a = await getFieldWeather({
    apiKey: 'test-key',
    fetchImpl,
    nowMs: now,
    cacheTtlMs: 90_000
  });
  const b = await getFieldWeather({
    apiKey: 'test-key',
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
  const fetchImpl = async () => ({ ok: false, status: 401 });
  const payload = await getFieldWeather({
    apiKey: 'bad',
    fetchImpl,
    nowMs: Date.now()
  });
  assert.equal(payload.ok, false);
  assert.equal(payload.reason, 'upstream_http');
  assert.equal(payload.status, 401);
});
