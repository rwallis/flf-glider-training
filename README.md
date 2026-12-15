# FLF Glider Training

Phone-first study app for Fault Line Flyers:

- **Ready now:** Common knowledge, Commercial glider, Schweizer **2-33**, Private ground **Weather for Soaring** live session
- **Also:** FOI / CFI-G / Private written banks (seeded or imported)

## Local

```bash
npm install
npm start
```

Open http://localhost:3400

Deep links use path URLs, for example `/study/private?filter=missed&order=number`, `/cards/private_written_444`, `/cards/private_written_444/figure`, `/lessons/vii-assembly#objective`, and `/vocab/common/term/angle-of-attack`. Refresh and Back keep that place. Card detail and lesson views have a Copy link button.

Each lesson has a quiz in the **Lessons** course. Open one from the Quiz button on a lesson (`/lessons/<id>/quiz`) or from the Lessons pill in Study (`/study/lessons?lesson=<id>`). Quiz progress stays on the Lessons course and does not change other course stats.

Without `DATABASE_URL`, uses in-memory seed (progress resets on restart).  
Without `AUTH_ENABLED`, local mock user (`GLIDER_DEFAULT_USER`, default `ron`) can open/join live class sessions.

### Ground school classes (Weather for Soaring)

1. **Classes Admin** (instructors): course → session (Private Pilot Glider weeks 1–8), set start time + student limit → **Schedule class**.
2. **Classes** tab: schedule of upcoming sessions. Students **Enroll** (no join code). Shows enrolled count or **Full**.
3. Instructor opens the class → **Start / enter live**; enrolled students **Enter class**.
4. Phases: Open → Warm-up → Teach → Check → Debrief → Close/homework.
5. Homework cards also under Study → **Ground** (`private_ground`).

```bash
cp .env.example .env
# set DATABASE_URL
npm start
```

```bash
npm test
```

## Google sign-in

Any Google account can sign in (no email allowlist). Progress is keyed by Google `sub` (`g:…` in `glider_progress.user_key`).

Local without OAuth: leave `AUTH_ENABLED` unset/false — app uses `GLIDER_DEFAULT_USER`.

### Railway variables

| Variable | Value |
|----------|--------|
| `AUTH_ENABLED` | `true` |
| `GOOGLE_CLIENT_ID` | from Google Cloud Console OAuth client |
| `GOOGLE_CLIENT_SECRET` | same |
| `SESSION_SECRET` | long random string |
| `APP_BASE_URL` | `https://flf-glider-training-production.up.railway.app` (no trailing slash) |
| `METAR_STATION_ID` | optional; default `KGRK` (Robert Gray AAF) for header winds, temp/dewpoint/altimeter, gusts & runway hint via aviationweather.gov |
| `FIELD_ELEVATION_FT` | optional; default `1148` — FLF/Briggs field elevation (ft MSL) used for header density altitude |
| `MAGNETIC_DECLINATION_DEG_E` | optional; default `3` (°E at Briggs) — converts METAR true wind → magnetic for Rwy 16/34 |
| `RUNWAY_CALM_WIND_KT` | optional; default `3` — below this (or VRB) header shows `either (calm)` |
| `RUNWAY_HIGH_CROSSWIND_KT` | optional; default `10` — flags high crosswind on the suggested runway (informational) |

In Google Cloud → Credentials → OAuth client, add authorized redirect URI:

`https://flf-glider-training-production.up.railway.app/auth/google/callback`

Login page (`/login`) includes new-user study instructions.

## Railway (fulfilling-art)

1. **+ Add → GitHub Repo** → `rwallis/flf-glider-training`
2. Leave root directory blank (repo root)
3. Config file: `railway.json` (default)
4. **Variables:** reference existing Postgres `DATABASE_URL` (share with hotspots)
5. Set Google OAuth vars above; optional `GLIDER_IMPORT_PASSWORD`, `DATABASE_SSL=true`
6. **Networking → Generate domain** → open `/healthz` then `/` (redirects to `/login` when auth is on)

## Admin (import & search)

In the app, open the **Admin** tab for question search (by text, course, topic, figures) and deck import.

Order for written banks: **CFI-G first**, **Private last**.

CSV (open answer or multiple choice):

```csv
topic,question,answer
FOI,What are the four levels of learning?,"Rote, Understanding, Application, Correlation"
```

```csv
Question,Choice A,Choice B,Choice C,Answer Key,Correct Answer
NTSB notification is required when…,landing gear only,engine failure,adversely affects structure,C,adversely affects structure
```

Import API: `POST /api/import` (requires signed-in session, or `GLIDER_IMPORT_PASSWORD` / `x-glider-import-password` when configured).

### Commercial written bank (Google Sheet)

```bash
node scripts/import-commercial-written.mjs
# optional: GLIDER_BASE_URL=... GLIDER_IMPORT_PASSWORD=...
```

Live app: https://flf-glider-training-production.up.railway.app/
