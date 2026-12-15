/**
 * FLF field PWS (Weather Underground) observations for the app header.
 * Fetches server-side only; API key never leaves the server.
 */
import {
  KTXBRIGG3_PWS_ELEVATION_FT,
  densityAltitudeFt,
  fahrenheitToCelsius
} from './densityAltitude.js';

export const DEFAULT_PWS_STATION_ID = 'KTXBRIGG3';
export const DEFAULT_CACHE_TTL_MS = 90_000;
/** Observations older than this are treated as stale / unavailable for DA+wind display. */
export const MAX_OBS_AGE_MS = 30 * 60 * 1000;

const WU_CURRENT_URL = 'https://api.weather.com/v2/pws/observations/current';

/** @type {{ expiresAt: number, payload: object } | null} */
let cache = null;

export function clearFieldWeatherCache() {
  cache = null;
}

function windCardinal(deg) {
  if (!Number.isFinite(deg)) return null;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return dirs[i];
}

function parseObsTimeMs(obs) {
  const utc = obs?.obsTimeUtc || obs?.obsTimeUTC;
  if (utc) {
    const t = Date.parse(utc);
    if (Number.isFinite(t)) return t;
  }
  const local = obs?.obsTimeLocal;
  if (local) {
    const t = Date.parse(local);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/**
 * Map a WU PWS current-observation object into the header payload.
 * Elevation: prefer PWS-reported elevation; fall back to KTXBRIGG3 dashboard value (1148 ft).
 */
export function mapWuObservation(obs, { nowMs = Date.now(), fallbackElevationFt = KTXBRIGG3_PWS_ELEVATION_FT } = {}) {
  if (!obs || typeof obs !== 'object') {
    return { ok: false, reason: 'no_observation' };
  }

  const imperial = obs.imperial || {};
  const metric = obs.metric || {};

  const elevationReported =
    obs.elevation != null && Number.isFinite(Number(obs.elevation)) ? Number(obs.elevation) : null;
  const elevationFt = elevationReported != null ? elevationReported : fallbackElevationFt;
  const elevationSource =
    elevationReported != null ? 'pws_reported' : 'pws_dashboard_fallback_1148ft';

  let tempC =
    metric.temp != null && Number.isFinite(Number(metric.temp))
      ? Number(metric.temp)
      : imperial.temp != null
        ? fahrenheitToCelsius(imperial.temp)
        : null;
  let dewpointC =
    metric.dewpt != null && Number.isFinite(Number(metric.dewpt))
      ? Number(metric.dewpt)
      : imperial.dewpt != null
        ? fahrenheitToCelsius(imperial.dewpt)
        : null;

  // WU English units: pressure is typically altimeter / sea-level inHg (~28–31).
  const pressureInHg =
    imperial.pressure != null && Number.isFinite(Number(imperial.pressure))
      ? Number(imperial.pressure)
      : metric.pressure != null
        ? Number(metric.pressure) / 33.8639
        : null;

  const windDirDeg =
    obs.winddir != null && Number.isFinite(Number(obs.winddir)) ? Number(obs.winddir) : null;
  const windMph =
    imperial.windSpeed != null && Number.isFinite(Number(imperial.windSpeed))
      ? Number(imperial.windSpeed)
      : metric.windSpeed != null
        ? Number(metric.windSpeed) * 0.621371
        : null;
  const gustMph =
    imperial.windGust != null && Number.isFinite(Number(imperial.windGust))
      ? Number(imperial.windGust)
      : metric.windGust != null
        ? Number(metric.windGust) * 0.621371
        : null;

  const observedAtMs = parseObsTimeMs(obs);
  const ageMs = observedAtMs != null ? Math.max(0, nowMs - observedAtMs) : null;
  const stale = ageMs == null || ageMs > MAX_OBS_AGE_MS;

  const daFt =
    !stale && tempC != null && pressureInHg != null
      ? densityAltitudeFt({
          elevationFt,
          tempC,
          dewpointC,
          altimeterInHg: pressureInHg
        })
      : null;

  if (stale) {
    return {
      ok: false,
      reason: 'stale',
      station_id: obs.stationID || null,
      observed_at: observedAtMs ? new Date(observedAtMs).toISOString() : null,
      age_ms: ageMs,
      elevation_ft: elevationFt,
      elevation_source: elevationSource,
      label: 'FLF field PWS',
      disclaimer: 'Informational only — not an official weather source.'
    };
  }

  return {
    ok: true,
    station_id: obs.stationID || DEFAULT_PWS_STATION_ID,
    observed_at: observedAtMs ? new Date(observedAtMs).toISOString() : null,
    age_ms: ageMs,
    elevation_ft: elevationFt,
    elevation_source: elevationSource,
    temp_f: imperial.temp != null ? Number(imperial.temp) : null,
    dewpoint_f: imperial.dewpt != null ? Number(imperial.dewpt) : null,
    altimeter_inhg: pressureInHg,
    wind: {
      direction_deg: windDirDeg,
      cardinal: windCardinal(windDirDeg),
      speed_mph: windMph != null ? Math.round(windMph) : null,
      gust_mph: gustMph != null ? Math.round(gustMph) : null
    },
    density_altitude_ft: daFt,
    label: 'FLF field PWS',
    disclaimer: 'Informational only — not an official weather source.',
    source_url: `https://www.wunderground.com/dashboard/pws/${obs.stationID || DEFAULT_PWS_STATION_ID}`
  };
}

/**
 * @param {{ apiKey?: string, stationId?: string, cacheTtlMs?: number, fetchImpl?: typeof fetch, nowMs?: number }} opts
 */
export async function getFieldWeather(opts = {}) {
  const apiKey = String(opts.apiKey || '').trim();
  const stationId = String(opts.stationId || DEFAULT_PWS_STATION_ID).trim() || DEFAULT_PWS_STATION_ID;
  const cacheTtlMs = Number(opts.cacheTtlMs) > 0 ? Number(opts.cacheTtlMs) : DEFAULT_CACHE_TTL_MS;
  const fetchImpl = opts.fetchImpl || fetch;
  const nowMs = opts.nowMs != null ? opts.nowMs : Date.now();

  if (!apiKey) {
    return {
      ok: false,
      reason: 'wu_api_key_missing',
      station_id: stationId,
      label: 'FLF field PWS',
      disclaimer: 'Informational only — not an official weather source.',
      message: 'Set WU_API_KEY to enable live field weather.'
    };
  }

  if (cache && cache.expiresAt > nowMs && cache.payload?.station_id === stationId) {
    return { ...cache.payload, cached: true };
  }

  const url = new URL(WU_CURRENT_URL);
  url.searchParams.set('stationId', stationId);
  url.searchParams.set('format', 'json');
  url.searchParams.set('units', 'e');
  url.searchParams.set('apiKey', apiKey);

  let response;
  try {
    response = await fetchImpl(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000)
    });
  } catch (err) {
    return {
      ok: false,
      reason: 'fetch_failed',
      station_id: stationId,
      label: 'FLF field PWS',
      disclaimer: 'Informational only — not an official weather source.',
      message: err?.message || 'Weather fetch failed'
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: 'upstream_http',
      status: response.status,
      station_id: stationId,
      label: 'FLF field PWS',
      disclaimer: 'Informational only — not an official weather source.',
      message: `Weather Underground returned HTTP ${response.status}`
    };
  }

  let body;
  try {
    body = await response.json();
  } catch {
    return {
      ok: false,
      reason: 'bad_json',
      station_id: stationId,
      label: 'FLF field PWS',
      disclaimer: 'Informational only — not an official weather source.'
    };
  }

  const obs = Array.isArray(body?.observations) ? body.observations[0] : null;
  const mapped = mapWuObservation(obs, { nowMs });
  cache = { expiresAt: nowMs + cacheTtlMs, payload: { ...mapped, cached: false } };
  return cache.payload;
}
