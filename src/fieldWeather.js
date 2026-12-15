/**
 * Nearby METAR observations for the app header (aviationweather.gov, keyless).
 * Default station: KGRK (Robert Gray AAF / Killeen–Ft Hood).
 */
import { densityAltitudeFt } from './densityAltitude.js';
import {
  DEFAULT_CALM_WIND_KT,
  DEFAULT_DECLINATION_DEG_EAST,
  DEFAULT_HIGH_CROSSWIND_KT,
  DEFAULT_RUNWAY_MAG_HEADINGS,
  recommendRunway,
  trueToMagneticFrom
} from './runwayRecommend.js';

/** Default METAR station for the FLF header (override with METAR_STATION_ID). */
export const DEFAULT_METAR_STATION_ID = 'KGRK';
/** FLF / Briggs field elevation (ft MSL) used for header density altitude. */
export const DEFAULT_FIELD_ELEVATION_FT = 1148;
export const DEFAULT_CACHE_TTL_MS = 90_000;
/** Observations older than this are treated as stale / unavailable. */
export const MAX_OBS_AGE_MS = 90 * 60 * 1000;

const METAR_URL = 'https://aviationweather.gov/api/data/metar';

/** @type {{ expiresAt: number, payload: object, stationId: string } | null} */
let cache = null;

export function clearFieldWeatherCache() {
  cache = null;
}

/**
 * Magnetic wind FROM as two-digit tens-of-degrees (ATIS / runway-number style).
 * Rounding: nearest 10°, then ÷10; 0 → 36 (FAA: north is 36, not 00).
 * Examples: 160→16, 090→09, 360→36, 005→01, 004→36.
 * @param {number} magFromDeg
 * @returns {string|null} e.g. "16"
 */
export function magneticWindTens(magFromDeg) {
  if (!Number.isFinite(Number(magFromDeg))) return null;
  const deg = ((Number(magFromDeg) % 360) + 360) % 360;
  let n = Math.round(deg / 10);
  if (n === 0 || n === 36) n = 36;
  return String(n).padStart(2, '0');
}

/**
 * Header wind string: magnetic tens @ knots with gust, e.g. "16 @ 8 G 14 kt".
 * METAR wspd/wgst are knots; values are shown in kt with no mph conversion.
 * Calm → "calm"; variable → "VRB @ … kt".
 * @param {{
 *   variable?: boolean,
 *   directionMagDeg?: number|null,
 *   speedKt?: number|null,
 *   gustKt?: number|null
 * }} wind
 */
export function formatMagneticWindHeader(wind = {}) {
  const gustLabel =
    wind.gustKt != null && Number.isFinite(Number(wind.gustKt))
      ? `G ${Math.round(Number(wind.gustKt))}`
      : 'G --';

  if (wind.variable) {
    if (wind.speedKt == null || !Number.isFinite(Number(wind.speedKt))) {
      return `VRB ${gustLabel} kt`.trim();
    }
    return `VRB @ ${Math.round(Number(wind.speedKt))} ${gustLabel} kt`;
  }

  const spd = wind.speedKt != null && Number.isFinite(Number(wind.speedKt)) ? Math.round(Number(wind.speedKt)) : null;
  if (spd == null || spd === 0) {
    return 'calm';
  }

  const tens = magneticWindTens(wind.directionMagDeg);
  if (!tens) {
    return `${spd} ${gustLabel} kt`.trim();
  }
  return `${tens} @ ${spd} ${gustLabel} kt`;
}

/** hPa → inHg */
export function hpaToInHg(hpa) {
  return Number(hpa) / 33.8638866667;
}

/** meters → feet */
export function metersToFeet(m) {
  return Number(m) * 3.280839895;
}

/** knots → mph */
export function knotsToMph(kt) {
  return Number(kt) * 1.15077945;
}

/**
 * Parse aviationweather.gov METAR JSON obs time to epoch ms.
 * `obsTime` is unix seconds; `reportTime` is ISO.
 */
export function metarObsTimeMs(obs) {
  if (obs?.obsTime != null && Number.isFinite(Number(obs.obsTime))) {
    const n = Number(obs.obsTime);
    // Seconds vs ms heuristic
    return n > 1e12 ? n : n * 1000;
  }
  if (obs?.reportTime) {
    const t = Date.parse(obs.reportTime);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/** Format observation time as Zulu clock for the header, e.g. 15:53Z */
export function formatMetarZulu(obsTimeMs) {
  if (obsTimeMs == null || !Number.isFinite(obsTimeMs)) return null;
  const d = new Date(obsTimeMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}Z`;
}

/**
 * Map one aviationweather.gov METAR object into the header payload.
 * Density altitude uses FLF field elevation (FIELD_ELEVATION_FT), not the METAR
 * station elev. Nearby-station altimeter with field elev is a reasonable approximation.
 * @param {object} obs
 * @param {{
 *   nowMs?: number,
 *   fieldElevationFt?: number,
 *   declinationDegEast?: number,
 *   calmWindKt?: number,
 *   highCrosswindKt?: number,
 *   runwayMagHeadings?: number[]
 * }} [opts]
 */
export function mapMetarObservation(obs, opts = {}) {
  const nowMs = opts.nowMs != null ? opts.nowMs : Date.now();
  if (!obs || typeof obs !== 'object') {
    return { ok: false, reason: 'no_observation' };
  }

  const stationId = String(obs.icaoId || obs.icao || '').toUpperCase() || null;
  const observedAtMs = metarObsTimeMs(obs);
  const ageMs = observedAtMs != null ? Math.max(0, nowMs - observedAtMs) : null;
  const stale = ageMs == null || ageMs > MAX_OBS_AGE_MS;

  const tempC = obs.temp != null && Number.isFinite(Number(obs.temp)) ? Number(obs.temp) : null;
  const dewpointC = obs.dewp != null && Number.isFinite(Number(obs.dewp)) ? Number(obs.dewp) : null;
  const altimHpa = obs.altim != null && Number.isFinite(Number(obs.altim)) ? Number(obs.altim) : null;
  const altimeterInHg = altimHpa != null ? hpaToInHg(altimHpa) : null;
  const stationElevM = obs.elev != null && Number.isFinite(Number(obs.elev)) ? Number(obs.elev) : null;
  const stationElevFt = stationElevM != null ? Math.round(metersToFeet(stationElevM)) : null;
  const configuredFieldElev = Number(opts.fieldElevationFt);
  const fieldElevationFt = Number.isFinite(configuredFieldElev)
    ? Math.round(configuredFieldElev)
    : DEFAULT_FIELD_ELEVATION_FT;

  let windDirDeg = null;
  if (obs.wdir != null && obs.wdir !== 'VRB' && Number.isFinite(Number(obs.wdir))) {
    windDirDeg = Number(obs.wdir);
  }
  const windKt = obs.wspd != null && Number.isFinite(Number(obs.wspd)) ? Number(obs.wspd) : null;
  const gustKt = obs.wgst != null && Number.isFinite(Number(obs.wgst)) ? Number(obs.wgst) : null;
  const gustReported = gustKt != null;

  const zulu = formatMetarZulu(observedAtMs);
  const stationLabel = stationId && zulu ? `${stationId} ${zulu}` : stationId || 'METAR';

  const base = {
    station_id: stationId,
    station_name: obs.name || null,
    observed_at: observedAtMs ? new Date(observedAtMs).toISOString() : null,
    observed_zulu: zulu,
    age_ms: ageMs,
    /** FLF/Briggs field elevation used for DA (FIELD_ELEVATION_FT). */
    elevation_ft: fieldElevationFt,
    elevation_source: 'field_config',
    metar_station_elevation_ft: stationElevFt,
    label: stationLabel,
    source: 'aviationweather_metar',
    disclaimer: 'Informational only — not an official weather briefing.',
    source_url: stationId
      ? `https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(stationId)}`
      : 'https://aviationweather.gov/data/api/'
  };

  if (stale) {
    return { ok: false, reason: 'stale', ...base };
  }

  const daFt =
    tempC != null && altimeterInHg != null && fieldElevationFt != null
      ? densityAltitudeFt({
          elevationFt: fieldElevationFt,
          tempC,
          dewpointC,
          altimeterInHg
        })
      : null;

  const declinationDegEast = opts.declinationDegEast ?? DEFAULT_DECLINATION_DEG_EAST;
  const windVariable = obs.wdir === 'VRB';
  const directionMagDeg =
    windDirDeg != null ? trueToMagneticFrom(windDirDeg, declinationDegEast) : null;
  const directionTens = directionMagDeg != null ? magneticWindTens(directionMagDeg) : null;
  const speedKtRounded = windKt != null ? Math.round(windKt) : null;
  const gustKtRounded = gustReported ? Math.round(gustKt) : null;
  const headerLabel = formatMagneticWindHeader({
    variable: windVariable,
    directionMagDeg,
    speedKt: speedKtRounded,
    gustKt: gustKtRounded
  });

  const runway = recommendRunway({
    windTrueFromDeg: windDirDeg,
    windVariable,
    speedKt: windKt,
    gustKt,
    declinationDegEast,
    calmWindKt: opts.calmWindKt ?? DEFAULT_CALM_WIND_KT,
    highCrosswindKt: opts.highCrosswindKt ?? DEFAULT_HIGH_CROSSWIND_KT,
    runwayMagHeadings: opts.runwayMagHeadings || DEFAULT_RUNWAY_MAG_HEADINGS
  });

  return {
    ok: true,
    ...base,
    temp_c: tempC,
    dewpoint_c: dewpointC,
    altimeter_inhg: altimeterInHg != null ? Math.round(altimeterInHg * 100) / 100 : null,
    wind: {
      /** METAR true wind FROM (degrees). */
      direction_deg: windDirDeg,
      direction_true_deg: windDirDeg,
      /** Magnetic wind FROM after MAGNETIC_DECLINATION_DEG_E (matches rwy 16/34). */
      direction_magnetic_deg:
        directionMagDeg != null ? Math.round(directionMagDeg * 10) / 10 : null,
      direction_tens: directionTens,
      declination_deg_east: declinationDegEast,
      variable: windVariable,
      speed_mph: windKt != null ? Math.round(knotsToMph(windKt)) : null,
      speed_kt: speedKtRounded,
      gust_reported: gustReported,
      gust_mph: gustReported ? Math.round(knotsToMph(gustKt)) : null,
      gust_kt: gustKtRounded,
      /** Always-present gust label: "G 22" or "G --". */
      gust_label: gustReported ? `G ${gustKtRounded}` : 'G --',
      /** Combined header reading, e.g. "16 @ 8 G 14 kt" (magnetic, knots). */
      header_label: headerLabel,
      header_title:
        'Wind direction magnetic (tens of degrees, same numbering as rwy 16/34); speed and gust in knots (METAR kt, no mph conversion)'
    },
    density_altitude_ft: daFt,
    runway,
    raw_metar: obs.rawOb || null
  };
}

/**
 * @param {{
 *   stationId?: string,
 *   cacheTtlMs?: number,
 *   fetchImpl?: typeof fetch,
 *   nowMs?: number,
 *   fieldElevationFt?: number,
 *   declinationDegEast?: number,
 *   calmWindKt?: number,
 *   highCrosswindKt?: number,
 *   runwayMagHeadings?: number[]
 * }} opts
 */
export async function getFieldWeather(opts = {}) {
  const stationId =
    String(opts.stationId || DEFAULT_METAR_STATION_ID)
      .trim()
      .toUpperCase() || DEFAULT_METAR_STATION_ID;
  const cacheTtlMs = Number(opts.cacheTtlMs) > 0 ? Number(opts.cacheTtlMs) : DEFAULT_CACHE_TTL_MS;
  const fetchImpl = opts.fetchImpl || fetch;
  const nowMs = opts.nowMs != null ? opts.nowMs : Date.now();
  const runwayOpts = {
    fieldElevationFt: opts.fieldElevationFt,
    declinationDegEast: opts.declinationDegEast,
    calmWindKt: opts.calmWindKt,
    highCrosswindKt: opts.highCrosswindKt,
    runwayMagHeadings: opts.runwayMagHeadings
  };

  if (cache && cache.expiresAt > nowMs && cache.stationId === stationId) {
    return { ...cache.payload, cached: true };
  }

  const url = new URL(METAR_URL);
  url.searchParams.set('ids', stationId);
  url.searchParams.set('format', 'json');
  url.searchParams.set('hours', '2');

  let response;
  try {
    response = await fetchImpl(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'FLF-GliderStudy/1.0 (glider training; field METAR header)'
      },
      signal: AbortSignal.timeout(12_000)
    });
  } catch (err) {
    return {
      ok: false,
      reason: 'fetch_failed',
      station_id: stationId,
      label: stationId,
      disclaimer: 'Informational only — not an official weather briefing.',
      message: err?.message || 'METAR fetch failed'
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: 'upstream_http',
      status: response.status,
      station_id: stationId,
      label: stationId,
      disclaimer: 'Informational only — not an official weather briefing.',
      message: `aviationweather.gov returned HTTP ${response.status}`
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
      label: stationId,
      disclaimer: 'Informational only — not an official weather briefing.'
    };
  }

  const list = Array.isArray(body) ? body : [];
  // Newest observation for this station
  let obs = null;
  for (const row of list) {
    if (String(row?.icaoId || '').toUpperCase() !== stationId) continue;
    if (!obs || Number(row.obsTime || 0) > Number(obs.obsTime || 0)) obs = row;
  }
  if (!obs && list.length === 1) obs = list[0];

  const mapped = mapMetarObservation(obs, { nowMs, ...runwayOpts });
  cache = {
    expiresAt: nowMs + cacheTtlMs,
    stationId,
    payload: { ...mapped, cached: false }
  };
  return cache.payload;
}
