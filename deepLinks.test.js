import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const root = path.dirname(fileURLToPath(import.meta.url));

function loadDeepLinks() {
  const src = readFileSync(path.join(root, 'public/deep-links.js'), 'utf8');
  const context = { URL, URLSearchParams, decodeURIComponent, encodeURIComponent };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(src, context);
  return context.FlfDeepLinks;
}

const links = loadDeepLinks();

test('parses tabs and study course filters', () => {
  assert.equal(links.parseAppLocation('/').view, 'home');
  assert.equal(links.parseAppLocation('/lessons').view, 'lessons');
  assert.equal(links.parseAppLocation('/vocab').view, 'vocabulary');
  assert.equal(links.parseAppLocation('/league').view, 'progress');
  assert.equal(links.parseAppLocation('/aircraft').view, 'aircraft');

  const study = links.parseAppLocation('/study/private?filter=missed&order=number&limit=40');
  assert.equal(study.view, 'study');
  assert.equal(study.track, 'private');
  assert.equal(study.mode, 'missed');
  assert.equal(study.sort, 'number');
  assert.equal(study.limit, 40);

  const alias = links.parseAppLocation('/study/2-33?filter=weak');
  assert.equal(alias.track, 'aircraft_233');
  assert.equal(alias.mode, 'weak');

  const ground = links.parseAppLocation('/study/ground?filter=new&order=schedule');
  assert.equal(ground.track, 'private_ground');
  assert.equal(ground.mode, 'new');

  const cfi = links.parseAppLocation('/study/cfi-g?filter=difficult');
  assert.equal(cfi.track, 'cfi_g');
});

test('builds shareable study and card paths', () => {
  assert.equal(
    links.pathForRoute({
      view: 'study',
      track: 'private',
      mode: 'all',
      sort: 'number',
      limit: 20,
      grades: []
    }),
    '/study/private?filter=all&order=number'
  );
  assert.equal(
    links.pathForRoute({
      view: 'study',
      track: 'private',
      mode: 'due',
      sort: 'schedule',
      limit: 20,
      cardId: 'private_written_444',
      panel: 'figure'
    }),
    '/cards/private_written_444/figure'
  );
  assert.equal(
    links.pathForRoute({ view: 'lessons', lessonId: 'vii-assembly', section: 'objective' }),
    '/lessons/vii-assembly#objective'
  );
});

test('parses card, figure, lesson section, and vocab term links', () => {
  const card = links.parseAppLocation('/cards/private_written_444');
  assert.equal(card.cardId, 'private_written_444');
  assert.equal(card.panel, '');

  const figure = links.parseAppLocation('/cards/private_written_444/figure');
  assert.equal(figure.cardId, 'private_written_444');
  assert.equal(figure.panel, 'figure');

  const details = links.parseAppLocation('/study/card/private_written_444/details');
  assert.equal(details.panel, 'details');

  const lesson = links.parseAppLocation('/lessons/vii-assembly#objective');
  assert.equal(lesson.lessonId, 'vii-assembly');
  assert.equal(lesson.section, 'objective');

  const numbered = links.parseAppLocation('/lessons/vii-assembly?section=8');
  assert.equal(numbered.section, 'common-errors');

  const term = links.parseAppLocation('/vocab/common/term/angle-of-attack');
  assert.equal(term.vocabCourse, 'common');
  assert.equal(term.vocabTerm, 'angle-of-attack');

  const flash = links.parseAppLocation('/vocab/foi/flash');
  assert.equal(flash.vocabMode, 'flash');
  assert.equal(flash.vocabCourse, 'foi');
});

test('unknown paths fall back home and unknown courses fall back to study', () => {
  const unknown = links.parseAppLocation('/not-a-page');
  assert.equal(unknown.view, 'home');
  assert.equal(unknown.fallback, true);

  const course = links.parseAppLocation('/study/not-a-course');
  assert.equal(course.view, 'study');
  assert.equal(course.track, 'commercial');
  assert.equal(course.fallback, true);

  const aircraft = links.parseAppLocation('/aircraft/unknown-ship');
  assert.equal(aircraft.view, 'aircraft');
  assert.equal(aircraft.aircraftPage, 'hub');
  assert.equal(aircraft.fallback, true);
});

test('role limits send admin and class links home', () => {
  const admin = links.authorizeRoute(links.parseAppLocation('/admin'), {
    isAdmin: false,
    canSeeClasses: false
  });
  assert.equal(admin.view, 'home');
  assert.equal(admin.denied, 'admin');

  const classes = links.authorizeRoute(links.parseAppLocation('/classes/abc'), {
    isAdmin: true,
    canSeeClasses: false
  });
  assert.equal(classes.view, 'home');
  assert.equal(classes.denied, 'classes');

  const allowed = links.authorizeRoute(links.parseAppLocation('/admin'), {
    isAdmin: true,
    canSeeClasses: true
  });
  assert.equal(allowed.view, 'admin');

  const sort = links.authorizeRoute(links.parseAppLocation('/study/private?order=number'), {
    isAdmin: false,
    canSeeClasses: false
  });
  assert.equal(sort.sort, 'schedule');

  const instructorLesson = links.authorizeRoute(
    links.parseAppLocation('/lessons/xiii-teaching-methods'),
    {
      isAdmin: false,
      canSeeClasses: false,
      instructorOnlyLessonIds: ['xiii-teaching-methods']
    }
  );
  assert.equal(instructorLesson.view, 'lessons');
  assert.equal(instructorLesson.lessonId, '');
  assert.equal(instructorLesson.denied, 'instructor_lesson');

  const instructorQuiz = links.authorizeRoute(
    links.parseAppLocation('/lessons/xiii-teaching-methods/quiz'),
    {
      isAdmin: false,
      canSeeClasses: false,
      instructorOnlyLessonIds: ['xiii-teaching-methods']
    }
  );
  assert.equal(instructorQuiz.view, 'study');
  assert.equal(instructorQuiz.track, 'lessons');
  assert.equal(instructorQuiz.lessonQuizId, '');
  assert.equal(instructorQuiz.denied, 'instructor_lesson');

  const instructorOk = links.authorizeRoute(
    links.parseAppLocation('/lessons/xiii-teaching-methods'),
    {
      isAdmin: true,
      canSeeClasses: true,
      instructorOnlyLessonIds: ['xiii-teaching-methods']
    }
  );
  assert.equal(instructorOk.view, 'lessons');
  assert.equal(instructorOk.lessonId, 'xiii-teaching-methods');
});

test('aircraft detail and class detail paths round-trip', () => {
  assert.equal(links.pathForRoute({ view: 'aircraft', aircraftPage: 'sgs233' }), '/aircraft/sgs-233');
  assert.equal(links.parseAppLocation('/aircraft/sgs-233').aircraftPage, 'sgs233');
  assert.equal(links.parseAppLocation('/aircraft/sgs-233').view, 'aircraft');
  assert.equal(
    links.pathForRoute({ view: 'classes', classId: 'class-1', classLive: true }),
    '/classes/class-1/live'
  );
  assert.equal(links.parseAppLocation('/classes-admin').view, 'adminClass');
  assert.equal(links.slugTerm('Angle of attack'), 'angle-of-attack');
});

test('index.html linkifies in-app SPA paths in lesson body and references', () => {
  const html = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(html, /function isAppSpaPath/);
  assert.match(html, /aircraft\|lessons\|study\|vocab\|classes\|ground/);
  assert.match(html, /formatLessonReferenceHtml/);
});

test('index.html wires deep links, copy buttons, and login return path', () => {
  const html = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(html, /src="\/deep-links\.js"/);
  assert.match(html, /data-copy-link/);
  assert.match(html, /popstate/);
  assert.match(html, /pushState/);
  assert.match(html, /location\.pathname \|\| '\/'/);
  assert.match(html, /location\.search/);
  assert.match(html, /hardReloadApp/);
  assert.match(html, /New version ready/);
  assert.doesNotMatch(html, /serviceWorker/);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitFor(url, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return res;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start: ' + url);
}

test('path routes serve the app shell and keep API and assets working', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), AUTH_ENABLED: 'false', DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/healthz`);

    const shellPaths = [
      '/study/private?filter=all&order=number',
      '/cards/private_written_444',
      '/cards/private_written_444/figure',
      '/lessons/vii-assembly',
      '/vocab/common/term/angle-of-attack',
      '/aircraft/sgs-233',
      '/classes/example',
      '/admin',
      '/not-a-real-page'
    ];
    for (const p of shellPaths) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get('content-type') || '', /html/);
      const body = await res.text();
      assert.match(body, /FLF Glider Study/);
      assert.match(body, /deep-links\.js/);
    }

    const api = await fetch(`http://127.0.0.1:${port}/api/study?track=private&mode=all&limit=5`);
    assert.equal(api.status, 200);
    const deck = await api.json();
    assert.ok(Array.isArray(deck.cards));

    const card = await fetch(`http://127.0.0.1:${port}/api/cards/private_written_444`);
    assert.equal(card.status, 200);
    const cardBody = await card.json();
    assert.equal(cardBody.card.id, 'private_written_444');
    assert.ok(cardBody.card.figure);

    const missing = await fetch(`http://127.0.0.1:${port}/api/cards/does-not-exist`);
    assert.equal(missing.status, 404);

    const vocab = await fetch(`http://127.0.0.1:${port}/vocabulary/common.json`);
    assert.equal(vocab.status, 200);
    const pack = await vocab.json();
    assert.equal(pack.course_id, 'common');

    const polar = await fetch(`http://127.0.0.1:${port}/aircraft/polar-233.js`);
    assert.equal(polar.status, 200);
    assert.match(polar.headers.get('content-type') || '', /javascript|ecmascript|text/);

    const missingAsset = await fetch(`http://127.0.0.1:${port}/aircraft/missing-file.js`);
    assert.equal(missingAsset.status, 404);

    const unknownApi = await fetch(`http://127.0.0.1:${port}/api/does-not-exist`);
    assert.equal(unknownApi.status, 404);
    const unknownBody = await unknownApi.json();
    assert.equal(unknownBody.error, 'not found');

    const quiz = await fetch(`http://127.0.0.1:${port}/weekly-quiz`);
    assert.equal(quiz.status, 200);
    assert.match(await quiz.text(), /Weekly Quiz|weekly quiz|Quiz/i);

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      child.on('exit', resolve);
      setTimeout(resolve, 1500);
    });
  }
  if (child.exitCode && child.exitCode !== 0 && stderr) {
    // Surface startup errors if the process died early.
    assert.equal(stderr.includes('startup failed'), false, stderr);
  }
});
