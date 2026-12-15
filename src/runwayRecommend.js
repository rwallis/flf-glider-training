/**
 * FLF field runway suggestion from METAR wind (informational only).
 * Runways 16 / 34 use magnetic headings 160° / 340°.
 * METAR wind is true; convert with east-positive magnetic declination:
 *   magnetic = (true - declinationEast + 360) % 360
 */

export const DEFAULT_RUNWAY_MAG_HEADINGS = Object.freeze([160, 340]);
export const DEFAULT_DECLINATION_DEG_EAST = 3;
export const DEFAULT_CALM_WIND_KT = 3;
export const DEFAULT_HIGH_CROSSWIND_KT = 10;

function normDeg(deg) {
  return ((Number(deg) % 360) + 360) % 360;
}

/**
 * True wind direction (from) → magnetic wind direction (from).
 * @param {number} trueFromDeg
 * @param {number} declinationDegEast east-positive (Briggs ~3°E)
 */
export function trueToMagneticFrom(trueFromDeg, declinationDegEast = DEFAULT_DECLINATION_DEG_EAST) {
  return normDeg(trueFromDeg - Number(declinationDegEast));
}

/**
 * Headwind (+) / tailwind (−) and crosswind (signed; + = from right) in knots.
 * @param {number} windFromMagDeg wind FROM, magnetic
 * @param {number} runwayMagHeading runway heading, magnetic
 * @param {number} speedKt
 */
export function windComponentsKt(windFromMagDeg, runwayMagHeading, speedKt) {
  const angleRad = ((normDeg(windFromMagDeg) - normDeg(runwayMagHeading)) * Math.PI) / 180;
  const s = Number(speedKt);
  return {
    headwind_kt: s * Math.cos(angleRad),
    crosswind_kt: s * Math.sin(angleRad)
  };
}

/**
 * Recommend runway 16 or 34 from METAR true wind.
 *
 * @param {{
 *   windTrueFromDeg?: number|null,
 *   windVariable?: boolean,
 *   speedKt?: number|null,
 *   gustKt?: number|null,
 *   declinationDegEast?: number,
 *   runwayMagHeadings?: number[],
 *   calmWindKt?: number,
 *   highCrosswindKt?: number
 * }} input
 */
export function recommendRunway(input = {}) {
  const declinationDegEast =
    input.declinationDegEast != null
      ? Number(input.declinationDegEast)
      : DEFAULT_DECLINATION_DEG_EAST;
  const headings = (input.runwayMagHeadings || DEFAULT_RUNWAY_MAG_HEADINGS).map((h) =>
    Math.round(normDeg(h))
  );
  const calmWindKt =
    input.calmWindKt != null ? Number(input.calmWindKt) : DEFAULT_CALM_WIND_KT;
  const highCrosswindKt =
    input.highCrosswindKt != null ? Number(input.highCrosswindKt) : DEFAULT_HIGH_CROSSWIND_KT;

  const speedKt = Number(input.speedKt);
  const gustKt =
    input.gustKt != null && Number.isFinite(Number(input.gustKt)) ? Number(input.gustKt) : null;
  const evalSpeedKt =
    gustKt != null && Number.isFinite(gustKt) && gustKt > (Number.isFinite(speedKt) ? speedKt : 0)
      ? gustKt
      : Number.isFinite(speedKt)
        ? speedKt
        : null;

  const variable = Boolean(input.windVariable);
  const trueFrom =
    input.windTrueFromDeg != null && Number.isFinite(Number(input.windTrueFromDeg))
      ? Number(input.windTrueFromDeg)
      : null;

  const base = {
    runways: headings.map((h) => Math.round(h / 10)),
    declination_deg_east: declinationDegEast,
    wind_true_from_deg: trueFrom,
    wind_magnetic_from_deg: trueFrom != null ? trueToMagneticFrom(trueFrom, declinationDegEast) : null,
    speed_used_kt: evalSpeedKt,
    used_gust: Boolean(gustKt != null && evalSpeedKt === gustKt),
    note: 'Informational only — not a clearance or substitute for pilot judgment.'
  };

  if (variable || trueFrom == null || evalSpeedKt == null || evalSpeedKt < calmWindKt) {
    return {
      ...base,
      recommendation: 'either',
      label: 'either (calm)',
      headwind_kt: null,
      crosswind_kt: null,
      crosswind_abs_kt: null,
      crosswind_high: false,
      reason: variable ? 'variable_wind' : 'light_or_calm'
    };
  }

  const magFrom = trueToMagneticFrom(trueFrom, declinationDegEast);
  let best = null;
  for (const hdg of headings) {
    const { headwind_kt, crosswind_kt } = windComponentsKt(magFrom, hdg, evalSpeedKt);
    const candidate = {
      runway: Math.round(hdg / 10),
      heading_mag: hdg,
      headwind_kt,
      crosswind_kt
    };
    if (
      !best ||
      candidate.headwind_kt > best.headwind_kt ||
      (candidate.headwind_kt === best.headwind_kt &&
        Math.abs(candidate.crosswind_kt) < Math.abs(best.crosswind_kt))
    ) {
      best = candidate;
    }
  }

  const xwAbs = Math.abs(best.crosswind_kt);
  const crosswindHigh = xwAbs > highCrosswindKt;

  return {
    ...base,
    recommendation: String(best.runway),
    label: `Rwy ${best.runway}`,
    runway: best.runway,
    heading_mag: best.heading_mag,
    headwind_kt: Math.round(best.headwind_kt * 10) / 10,
    crosswind_kt: Math.round(best.crosswind_kt * 10) / 10,
    crosswind_abs_kt: Math.round(xwAbs * 10) / 10,
    crosswind_high: crosswindHigh,
    reason: 'max_headwind'
  };
}
