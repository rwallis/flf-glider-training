/**
 * Density altitude helpers for the FLF field PWS header.
 * Uses pressure altitude + ISA temperature deviation, with a virtual-temperature
 * humidity correction when dewpoint is available (NWS-style Magnus vapor pressure).
 */

/** PWS dashboard elevation for KTXBRIGG3 (Weather Underground page: Elev 1148 ft). */
export const KTXBRIGG3_PWS_ELEVATION_FT = 1148;

const STD_SL_PRESSURE_INHG = 29.92126;

/**
 * Magnus vapor pressure over water (hPa) from dewpoint °C.
 * @param {number} dewpointC
 */
export function vaporPressureHpa(dewpointC) {
  return 6.112 * Math.exp((17.67 * dewpointC) / (dewpointC + 243.5));
}

/**
 * Virtual temperature (°C) from dry-bulb (°C), dewpoint (°C), and station pressure (inHg).
 * @param {{ tempC: number, dewpointC: number, stationPressureInHg: number }} args
 */
export function virtualTempC({ tempC, dewpointC, stationPressureInHg }) {
  const e = vaporPressureHpa(dewpointC);
  const pHpa = stationPressureInHg * 33.8639;
  if (!(pHpa > 0)) return tempC;
  const tvK = (tempC + 273.15) / (1 - (0.378 * e) / pHpa);
  return tvK - 273.15;
}

/**
 * Estimate station pressure (inHg) from altimeter setting and field elevation (ft).
 * Standard atmosphere reduction used by aviation calculators.
 */
export function stationPressureFromAltimeter(altimeterInHg, elevationFt) {
  const ratio = (288.15 - 0.0019812 * elevationFt) / 288.15;
  return altimeterInHg * Math.pow(ratio, 5.25588);
}

/**
 * Pressure altitude (ft) from field elevation and altimeter setting (inHg).
 */
export function pressureAltitudeFromAltimeter(elevationFt, altimeterInHg) {
  return elevationFt + (29.92 - altimeterInHg) * 1000;
}

/**
 * Pressure altitude (ft) from absolute station pressure (inHg).
 */
export function pressureAltitudeFromStationPressure(stationPressureInHg) {
  return 145442.16 * (1 - Math.pow(stationPressureInHg / STD_SL_PRESSURE_INHG, 0.190263));
}

/**
 * Density altitude in feet.
 *
 * Prefer altimeter setting + elevation for pressure altitude (typical PWS “pressure”
 * near 28–31 inHg). When dewpoint is present, correct with virtual temperature.
 *
 * @param {{
 *   elevationFt: number,
 *   tempC: number,
 *   dewpointC?: number|null,
 *   altimeterInHg?: number|null,
 *   stationPressureInHg?: number|null
 * }} input
 * @returns {number|null} rounded DA ft, or null if inputs are insufficient
 */
export function densityAltitudeFt(input) {
  const elevationFt = Number(input?.elevationFt);
  const tempC = Number(input?.tempC);
  if (!Number.isFinite(elevationFt) || !Number.isFinite(tempC)) return null;

  const altimeterInHg =
    input?.altimeterInHg != null && Number.isFinite(Number(input.altimeterInHg))
      ? Number(input.altimeterInHg)
      : null;
  let stationPressureInHg =
    input?.stationPressureInHg != null && Number.isFinite(Number(input.stationPressureInHg))
      ? Number(input.stationPressureInHg)
      : null;

  let pressureAltitudeFt = null;
  if (altimeterInHg != null && altimeterInHg > 20 && altimeterInHg < 35) {
    pressureAltitudeFt = pressureAltitudeFromAltimeter(elevationFt, altimeterInHg);
    if (stationPressureInHg == null) {
      stationPressureInHg = stationPressureFromAltimeter(altimeterInHg, elevationFt);
    }
  } else if (stationPressureInHg != null && stationPressureInHg > 15 && stationPressureInHg < 35) {
    pressureAltitudeFt = pressureAltitudeFromStationPressure(stationPressureInHg);
  } else {
    return null;
  }

  const dewpointC =
    input?.dewpointC != null && Number.isFinite(Number(input.dewpointC))
      ? Number(input.dewpointC)
      : null;

  let tempForDaC = tempC;
  if (dewpointC != null && stationPressureInHg != null) {
    tempForDaC = virtualTempC({
      tempC,
      dewpointC,
      stationPressureInHg
    });
  }

  const isaC = 15 - (2 * pressureAltitudeFt) / 1000;
  const da = pressureAltitudeFt + 120 * (tempForDaC - isaC);
  if (!Number.isFinite(da)) return null;
  return Math.round(da);
}

/** °F → °C */
export function fahrenheitToCelsius(f) {
  return ((Number(f) - 32) * 5) / 9;
}
