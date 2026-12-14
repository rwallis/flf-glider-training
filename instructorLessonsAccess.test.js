import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createMemoryStore } from './src/store.js';
import { registerGliderApi } from './src/routes.js';
import { attachSessionUser, createSessionMiddleware } from './src/auth/session.js';

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}

async function jsonRequest(base, path, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function buildTestApp({ asAdmin = false, userKey = 'g:student1', name = 'Sam' } = {}) {
  const app = express();
  const authConfig = {
    enabled: true,
    sessionSecret: 'test-secret-instructor-lessons',
    sessionMaxAgeMs: 60 * 60 * 1000,
    isProduction: false,
    allowTestSessionHeader: false
  };
  app.use(createSessionMiddleware(authConfig));
  app.use((req, _res, next) => {
    const sub = String(userKey).replace(/^g:/, '');
    attachSessionUser(req, { sub, email: `${sub}@example.com`, name }, { isAdmin: asAdmin });
    next();
  });
  app.use(express.json());
  const store = createMemoryStore({
    tracks: [],
    topics: [],
    cards: [],
    profiles: {
      'g:student1': { name: 'Sam', email: 'sam@example.com', is_admin: false },
      'g:inst1': { name: 'Ron', email: 'ron@example.com', is_admin: true }
    }
  });
  registerGliderApi(app, {
    store,
    config: { auth: authConfig, defaultUserKey: 'ron' }
  });
  return { app, store };
}

test('API hides instructor-only lessons and quizzes from students', async () => {
  const student = buildTestApp({ asAdmin: false, userKey: 'g:student1', name: 'Sam' });
  // Seed lesson quizzes into the memory store via a thin db shim is not available;
  // catalog endpoints read from files, so they still enforce visibility.
  const studentSrv = await listen(student.app);
  try {
    const plans = await jsonRequest(studentSrv.base, '/api/lesson-plans');
    assert.equal(plans.status, 200);
    assert.equal(plans.data.count, 55);
    assert.equal((plans.data.areas || []).some((a) => a.area === 'XIII'), false);
    assert.equal((plans.data.lessons || []).some((l) => String(l.id).startsWith('xiii-')), false);

    for (const id of [
      'xiii-teaching-methods',
      'xiii-the-learning-process',
      'xiii-cfi-g-currency'
    ]) {
      const hidden = await jsonRequest(studentSrv.base, `/api/lesson-plans/${id}`);
      assert.equal(hidden.status, 404, id);
    }

    const visible = await jsonRequest(studentSrv.base, '/api/lesson-plans/vii-aeromedical-factors');
    assert.equal(visible.status, 200);
    assert.equal(visible.data.lesson.display_code, 'AM');

    const quizzes = await jsonRequest(studentSrv.base, '/api/lesson-quizzes');
    assert.equal(quizzes.status, 200);
    assert.equal(quizzes.data.lesson_count, 55);
    assert.equal((quizzes.data.lessons || []).some((l) => String(l.id).startsWith('xiii-')), false);
  } finally {
    await studentSrv.close();
  }

  const instructor = buildTestApp({ asAdmin: true, userKey: 'g:inst1', name: 'Ron' });
  const instructorSrv = await listen(instructor.app);
  try {
    const plans = await jsonRequest(instructorSrv.base, '/api/lesson-plans');
    assert.equal(plans.status, 200);
    assert.equal(plans.data.count, 64);
    assert.ok((plans.data.areas || []).some((a) => a.area === 'XIII'));

    const lesson = await jsonRequest(
      instructorSrv.base,
      '/api/lesson-plans/xiii-logbook-entries-certificate-endorsements'
    );
    assert.equal(lesson.status, 200);
    assert.equal(lesson.data.lesson.display_code, 'LE');
    assert.ok(lesson.data.lesson.instructor_only);

    for (const id of [
      'xiii-the-learning-process',
      'xiii-cfi-g-currency',
      'xiii-flight-review-and-wings'
    ]) {
      const row = await jsonRequest(instructorSrv.base, `/api/lesson-plans/${id}`);
      assert.equal(row.status, 200, id);
      assert.ok(row.data.lesson.instructor_only);
    }

    const fr = await jsonRequest(
      instructorSrv.base,
      '/api/lesson-plans/xiii-flight-review-and-wings'
    );
    assert.equal(fr.status, 200);
    assert.equal(fr.data.lesson.display_code, 'FR');

    const quizzes = await jsonRequest(instructorSrv.base, '/api/lesson-quizzes');
    assert.equal(quizzes.status, 200);
    assert.equal(quizzes.data.lesson_count, 64);
    assert.ok((quizzes.data.lessons || []).some((l) => l.id === 'xiii-teaching-methods'));
    assert.ok((quizzes.data.lessons || []).some((l) => l.id === 'xiii-the-learning-process'));
    assert.ok((quizzes.data.lessons || []).some((l) => l.id === 'xiii-cfi-g-currency'));
    assert.ok((quizzes.data.lessons || []).some((l) => l.id === 'xiii-flight-review-and-wings'));
  } finally {
    await instructorSrv.close();
  }
});
