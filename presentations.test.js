import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getPresentation,
  listPresentationSummaries,
  presentationExists
} from './src/presentations.js';

const root = path.dirname(fileURLToPath(import.meta.url));

function loadDeepLinks() {
  const src = readFileSync(path.join(root, 'public/deep-links.js'), 'utf8');
  const context = { URL, URLSearchParams, decodeURIComponent, encodeURIComponent };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(src, context);
  return context.FlfDeepLinks;
}

test('airport signs presentation exists and follows the lesson schedule', async () => {
  const id = 'vii-airport-signs-lighting-markings';
  assert.equal(await presentationExists(id), true);
  const presentation = await getPresentation(id, { force: true });
  assert.equal(presentation.id, id);
  assert.ok(presentation.slides.length >= 10);

  const scheduleItems = presentation.slides.map((slide) => slide.schedule_item);
  for (const needed of [
    'Discussion',
    'Explain sign color rules and each sign type',
    'Explain runway and taxiway markings and holding-position markings',
    'Explain airport and runway lighting, REIL, PAPI/VASI, and the beacon',
    'Learner identifies signs and markings on the figure legend and an airport diagram',
    'Flight Lesson',
    'Postflight discussion'
  ]) {
    assert.ok(scheduleItems.includes(needed), `missing schedule item ${needed}`);
  }

  assert.ok(presentation.slides.some((slide) => /figure-65\.jpg/.test(slide.figure || '')));
  assert.ok(presentation.slides.some((slide) => /figure-66\.jpg/.test(slide.figure || '')));
  assert.ok(
    presentation.slides.some((slide) => /figures\/presentations\//.test(slide.figure || '')),
    'expected original SVG teaching diagrams'
  );
  const withVisual = presentation.slides.filter(
    (slide) => slide.figure || (slide.swatches && slide.swatches.length)
  );
  assert.ok(
    withVisual.length / presentation.slides.length >= 0.85,
    `expected visuals on nearly every slide, got ${withVisual.length}/${presentation.slides.length}`
  );
  assert.ok(presentation.slides.every((slide) => slide.notes), 'expected instructor notes on every slide');
  const spoken = presentation.slides.map((slide) => `${slide.title} ${slide.body.join(' ')}`).join('\n');
  assert.match(spoken, /Today we|When you|Your turn|Teach it back/i);
  assert.doesNotMatch(spoken, /Emphasize that a red mandatory|Teach the figure and diagram indoors/i);
  const refs = presentation.slides[presentation.slides.length - 1];
  assert.match(refs.title, /sources|keep these/i);
  assert.ok(refs.links.length >= 3);
  assert.ok(refs.links.every((link) => /^https:\/\//.test(link.url)));
});

test('presentation catalog lists the shipped lesson only for now', async () => {
  const catalog = await listPresentationSummaries({ force: true });
  assert.equal(catalog.count, 1);
  assert.equal(catalog.presentations[0].id, 'vii-airport-signs-lighting-markings');
});

test('presentation deep links parse and rebuild like quiz', () => {
  const links = loadDeepLinks();
  const fromLesson = links.parseAppLocation(
    '/lessons/vii-airport-signs-lighting-markings/presentation'
  );
  assert.equal(fromLesson.view, 'lessons');
  assert.equal(fromLesson.lessonId, 'vii-airport-signs-lighting-markings');
  assert.equal(fromLesson.lessonPresentationId, 'vii-airport-signs-lighting-markings');
  assert.equal(
    links.pathForRoute(fromLesson),
    '/lessons/vii-airport-signs-lighting-markings/presentation'
  );

  const lessonOnly = links.parseAppLocation('/lessons/vii-airport-signs-lighting-markings');
  assert.equal(lessonOnly.lessonPresentationId, '');
  assert.equal(
    links.pathForRoute(lessonOnly),
    '/lessons/vii-airport-signs-lighting-markings'
  );
});

test('index.html wires Presentation button and full-screen viewer', () => {
  const html = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(html, /data-lesson-presentation/);
  assert.match(html, /lesson-presentation-btn/);
  assert.match(html, /presentation-overlay/);
  assert.match(html, /startLessonPresentation/);
  assert.match(html, /ArrowRight/);
  assert.match(html, /\/api\/presentations/);
  assert.match(html, /Instructor notes/);
  assert.match(html, /presentation-slide-grid/);
});
