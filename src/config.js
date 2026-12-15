import 'dotenv/config';

function readBoolean(name, defaultValue = false) {
  const value = process.env[name];
  if (value == null || value.trim() === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

/** Trim and strip accidental surrounding quotes from Railway / pasted secrets. */
function readEnv(...names) {
  for (const name of names) {
    const raw = process.env[name];
    if (raw == null) continue;
    let value = String(raw).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    if (value) return value;
  }
  return '';
}

function shouldUseDatabaseSsl(databaseUrl) {
  if (readBoolean('DATABASE_SSL', false) || process.env.PGSSLMODE?.toLowerCase() === 'require') {
    return true;
  }
  return /sslmode=require/i.test(databaseUrl);
}

function loadAuthConfig() {
  const enabled = readBoolean('AUTH_ENABLED', false);
  const clientId = readEnv('GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = readEnv('GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET');
  const sessionSecret = readEnv('SESSION_SECRET');
  const appBaseUrl = readEnv('APP_BASE_URL').replace(/\/$/, '');
  const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);

  if (enabled) {
    const missing = [];
    if (!clientId) missing.push('GOOGLE_CLIENT_ID');
    if (!clientSecret) missing.push('GOOGLE_CLIENT_SECRET');
    if (!sessionSecret) missing.push('SESSION_SECRET');
    if (!appBaseUrl) missing.push('APP_BASE_URL');
    if (missing.length) {
      throw new Error(
        `AUTH_ENABLED=true but missing/empty on this service: ${missing.join(', ')}. ` +
          'In Railway open flf-glider-training → Variables (not hotspots/Postgres), ' +
          'set those exact names, then Redeploy.'
      );
    }
  }

  return {
    enabled,
    clientId,
    clientSecret,
    sessionSecret: sessionSecret || 'dev-only-session-secret',
    appBaseUrl,
    isProduction,
    sessionMaxAgeMs: Number(process.env.SESSION_MAX_AGE_MS ?? 30 * 24 * 60 * 60 * 1000),
    allowTestSessionHeader: readBoolean('ALLOW_TEST_AUTH_HEADER', false)
  };
}

export function loadGliderTrainingConfig() {
  const databaseUrl = process.env.DATABASE_URL?.trim() || '';

  return {
    port: Number(process.env.PORT ?? 3400),
    database: {
      url: databaseUrl,
      ssl: shouldUseDatabaseSsl(databaseUrl),
      maxPoolSize: Number(process.env.DATABASE_POOL_SIZE ?? 3)
    },
    /** Gate for Admin import API. When set, password required; when empty, admin user required. */
    importPassword: process.env.GLIDER_IMPORT_PASSWORD?.trim()
      || process.env.ADMIN_CONSOLE_PASSWORD?.trim()
      || '',
    defaultUserKey: process.env.GLIDER_DEFAULT_USER?.trim() || 'ron',
    /** Comma-separated emails that always get (and initially exclusively hold) admin. */
    adminBootstrapEmails: (process.env.ADMIN_BOOTSTRAP_EMAILS || 'ron.wallis@gmail.com')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    /**
     * Who can see Classes / Classes Admin tabs and APIs.
     * Default: Ron only. Override with CLASSES_VISIBLE_EMAILS.
     */
    classesVisibleEmails: (process.env.CLASSES_VISIBLE_EMAILS || 'ron.wallis@gmail.com')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    auth: loadAuthConfig(),
    /**
     * Nearby METAR for the header (aviationweather.gov, keyless).
     * Default KGRK = Robert Gray AAF (Killeen–Ft Hood).
     * Declination east-positive (~3°E at Briggs) converts METAR true wind → magnetic
     * for runway 16/34 (160°/340° mag) suggestion.
     */
    fieldMetar: {
      stationId: (readEnv('METAR_STATION_ID', 'FIELD_METAR_STATION_ID') || 'KGRK')
        .trim()
        .toUpperCase(),
      cacheTtlMs: Number(process.env.METAR_CACHE_TTL_MS ?? 90_000),
      /** FLF / Briggs field elevation (ft MSL) for header density altitude. */
      fieldElevationFt: Number(process.env.FIELD_ELEVATION_FT ?? 1148),
      declinationDegEast: Number(process.env.MAGNETIC_DECLINATION_DEG_E ?? 3),
      calmWindKt: Number(process.env.RUNWAY_CALM_WIND_KT ?? 3),
      highCrosswindKt: Number(process.env.RUNWAY_HIGH_CROSSWIND_KT ?? 10)
    }
  };
}
