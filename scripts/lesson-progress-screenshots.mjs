/**
 * Local screenshot harness for lesson progress UI (instructor + student).
 * Boots an in-memory store with seeded students/progress — not used in production.
 */
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { attachSessionUser, createSessionMiddleware } from '../src/auth/session.js';
import { registerGliderApi } from '../src/routes.js';
import { createMemoryStore } from '../src/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT = process.env.SCREENSHOT_DIR || '/opt/cursor/artifacts';
const MEDIA =
  process.env.MEDIA_DIR ||
  '/cursor/stores/bc-fe37c4d2-c70b-4fb2-81a4-2d047ba7ddd5/media/lesson-progress';

async function seedStore() {
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:sam': { name: 'Sam Student', email: 'sam@example.com', is_admin: false },
      'g:pat': { name: 'Pat Learner', email: 'pat@example.com', is_admin: false },
      'g:ron': { name: 'Ron Wallis', email: 'ron@example.com', is_admin: true }
    }
  });
  const agedDone = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
  const recent = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  const towPositions = 'vii-c-aerotow-maintaining-tow-positions';
  await store.setLessonProgressStatus('g:sam', 'vii-a-aerotow-before-takeoff-check', 'done', {
    actorKey: 'g:ron',
    actorName: 'Ron Wallis',
    now: agedDone
  });
  await store.setLessonProgressStatus('g:sam', 'vii-b-aerotow-normal-and-crosswind-takeoff', 'done', {
    actorKey: 'g:ron',
    actorName: 'Ron Wallis',
    now: recent
  });
  await store.setLessonProgressStatus('g:sam', towPositions, 'in_progress', {
    actorKey: 'g:ron',
    actorName: 'Ron Wallis'
  });
  await store.setLessonProgressStatus('g:sam', 'viii-a-fundamentals-straight-glides', 'done', {
    actorKey: 'g:ron',
    actorName: 'Ron Wallis',
    now: agedDone
  });
  await store.addLessonNote('g:sam', towPositions, {
    authorKey: 'g:ron',
    authorName: 'Ron Wallis',
    authorRole: 'instructor',
    body: 'Keep the wingtip reference on the towplane fuselage — private coaching note.',
    sharedWithStudent: false
  });
  await store.addLessonNote('g:sam', towPositions, {
    authorKey: 'g:ron',
    authorName: 'Ron Wallis',
    authorRole: 'instructor',
    body: 'Shared tip: relax the grip; small inputs.',
    sharedWithStudent: true
  });
  await store.addLessonNote('g:sam', towPositions, {
    authorKey: 'g:sam',
    authorName: 'Sam Student',
    authorRole: 'student',
    body: 'When should I release if the tow feels high?'
  });
  return store;
}

function buildApp(store, { asAdmin, userKey, name, email }) {
  const app = express();
  const authConfig = {
    enabled: true,
    sessionSecret: 'screenshot-secret',
    sessionMaxAgeMs: 3600000,
    isProduction: false,
    allowTestSessionHeader: false
  };
  app.use(createSessionMiddleware(authConfig));
  app.use((req, _res, next) => {
    attachSessionUser(
      req,
      { sub: String(userKey).replace(/^g:/, ''), email, name },
      { isAdmin: asAdmin }
    );
    next();
  });
  app.use(express.json());
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, auth_enabled: true });
  });
  app.get('/auth/me', (req, res) => {
    const user = req.session?.user;
    if (!user) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      user: {
        ...user,
        isAdmin: Boolean(asAdmin),
        canSeeClasses: Boolean(asAdmin)
      }
    });
  });
  app.get('/api/v1/app/meta', (_req, res) => {
    res.json({ version: 'screenshot', service: 'glider-training' });
  });
  app.get('/api/deploy-status', (_req, res) => {
    res.json({ ui: { label: 'Local', tone: 'ok' }, instance: {} });
  });
  app.use(express.static(path.join(ROOT, 'public'), { index: false }));
  registerGliderApi(app, {
    store,
    config: { auth: authConfig, defaultUserKey: 'ron' }
  });
  app.get('*', (_req, res) => {
    res.sendFile(path.join(ROOT, 'public', 'index.html'));
  });
  return app;
}

async function listen(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function shot(page, file, { mobile = false } = {}) {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  else await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  const buf = await page.screenshot({ fullPage: false });
  const fs = await import('node:fs/promises');
  await fs.mkdir(OUT, { recursive: true });
  await fs.mkdir(MEDIA, { recursive: true });
  await fs.writeFile(path.join(OUT, file), buf);
  await fs.writeFile(path.join(MEDIA, file), buf);
  console.log('wrote', file);
}

async function openLessons(page, base) {
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.click('button[data-view="lessons"]');
  await page.waitForSelector('.lesson-row, .lesson-student-bar, .lesson-search', { timeout: 10000 });
}

async function main() {
  const store = await seedStore();
  const instructorApp = buildApp(store, {
    asAdmin: true,
    userKey: 'g:ron',
    name: 'Ron Wallis',
    email: 'ron@example.com'
  });
  const studentApp = buildApp(store, {
    asAdmin: false,
    userKey: 'g:sam',
    name: 'Sam Student',
    email: 'sam@example.com'
  });
  const instructor = await listen(instructorApp);
  const student = await listen(studentApp);
  const browser = await chromium.launch({ headless: true });
  try {
    const iPage = await browser.newPage();
    await openLessons(iPage, instructor.base);
    await iPage.waitForSelector('#lessonStudentPicker');
    await iPage.selectOption('#lessonStudentPicker', 'g:sam');
    await iPage.waitForTimeout(500);
    await shot(iPage, 'lesson_progress_instructor_list_desktop.png');
    await shot(iPage, 'lesson_progress_instructor_list_mobile.png', { mobile: true });

    await iPage.setViewportSize({ width: 1280, height: 800 });
    const detailId = 'vii-c-aerotow-maintaining-tow-positions';
    await iPage.click(`[data-lesson-open="${detailId}"]`);
    await iPage.waitForSelector('.lesson-status-pills, .lesson-notes');
    await iPage.waitForTimeout(400);
    await shot(iPage, 'lesson_progress_instructor_detail_desktop.png');
    await shot(iPage, 'lesson_progress_instructor_detail_mobile.png', { mobile: true });

    const sPage = await browser.newPage();
    await openLessons(sPage, student.base);
    await sPage.waitForSelector('.lesson-row');
    await shot(sPage, 'lesson_progress_student_list_desktop.png');
    await shot(sPage, 'lesson_progress_student_list_mobile.png', { mobile: true });

    await sPage.setViewportSize({ width: 1280, height: 800 });
    await sPage.click(`[data-lesson-open="${detailId}"]`);
    await sPage.waitForSelector('.lesson-notes');
    await sPage.waitForTimeout(400);
    await shot(sPage, 'lesson_progress_student_detail_desktop.png');
    await shot(sPage, 'lesson_progress_student_detail_mobile.png', { mobile: true });
  } finally {
    await browser.close();
    await new Promise((r) => instructor.server.close(r));
    await new Promise((r) => student.server.close(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
