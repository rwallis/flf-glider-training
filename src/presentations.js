import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLessonPlan, isInstructorOnlyLesson } from './lessonPlans.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRESENTATIONS_DIR = path.join(__dirname, '..', 'content', 'presentations');

let catalogCache = null;
const presentationCache = new Map();

function isSafePresentationId(id) {
  return typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(id);
}

export async function listPresentationSummaries({ force = false } = {}) {
  if (catalogCache && !force) return catalogCache;
  let names = [];
  try {
    names = await readdir(PRESENTATIONS_DIR);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      catalogCache = { presentations: [], count: 0 };
      return catalogCache;
    }
    throw error;
  }
  const presentations = [];
  for (const name of names.sort()) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!isSafePresentationId(id)) continue;
    const presentation = await getPresentation(id, { force });
    if (!presentation) continue;
    presentations.push({
      id: presentation.id,
      title: presentation.title,
      slide_count: (presentation.slides || []).length,
      lesson_id: presentation.lesson_id || presentation.id
    });
  }
  catalogCache = { presentations, count: presentations.length };
  return catalogCache;
}

export async function getPresentation(id, { force = false } = {}) {
  if (!isSafePresentationId(id)) return null;
  if (!force && presentationCache.has(id)) return presentationCache.get(id);
  const filePath = path.join(PRESENTATIONS_DIR, `${id}.json`);
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      presentationCache.set(id, null);
      return null;
    }
    throw error;
  }
  const data = JSON.parse(raw);
  if (!data || data.id !== id || !Array.isArray(data.slides) || data.slides.length < 1) {
    presentationCache.set(id, null);
    return null;
  }
  const normalized = {
    id: data.id,
    lesson_id: data.lesson_id || data.id,
    title: data.title || data.id,
    subtitle: data.subtitle || '',
    slides: data.slides.map((slide, index) => ({
      id: slide.id || `slide-${index + 1}`,
      schedule_item: slide.schedule_item || '',
      schedule_minutes: slide.schedule_minutes ?? null,
      title: slide.title || `Slide ${index + 1}`,
      kicker: slide.kicker || '',
      body: Array.isArray(slide.body) ? slide.body.map(String) : [],
      bullets: Array.isArray(slide.bullets) ? slide.bullets.map(String) : [],
      callout: slide.callout ? String(slide.callout) : '',
      notes: slide.notes ? String(slide.notes) : '',
      figure: slide.figure ? String(slide.figure) : '',
      figure_alt: slide.figure_alt ? String(slide.figure_alt) : '',
      figure_caption: slide.figure_caption ? String(slide.figure_caption) : '',
      swatches: Array.isArray(slide.swatches)
        ? slide.swatches.map((swatch) => ({
            label: String(swatch.label || ''),
            background: String(swatch.background || '#111'),
            color: String(swatch.color || '#fff'),
            sample: String(swatch.sample || '')
          }))
        : [],
      links: Array.isArray(slide.links)
        ? slide.links.map((link) => ({
            label: String(link.label || link.url || ''),
            url: String(link.url || '')
          }))
        : []
    }))
  };
  presentationCache.set(id, normalized);
  return normalized;
}

export async function presentationExists(id) {
  return Boolean(await getPresentation(id));
}

/** Deny presentations for instructor-only lessons the viewer cannot see. */
export async function denyPresentationForViewer(id, { isInstructor = false } = {}) {
  const presentation = await getPresentation(id);
  if (!presentation) return { missing: true };
  const lesson = await getLessonPlan(presentation.lesson_id || id).catch(() => null);
  if (!lesson) return { missing: true };
  if (isInstructorOnlyLesson(lesson) && !isInstructor) {
    return { forbidden: true, lesson };
  }
  return { presentation, lesson };
}
