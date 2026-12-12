/**
 * Map lesson-plan reference citations to authoritative public URLs.
 * Format stored in content: "Human-readable citation — https://..."
 * References with no public source stay plain text.
 */

const FAA = 'https://www.faa.gov';
const AIM = `${FAA}/air_traffic/publications/atpubs/aim_html`;
const GFH_CH = (n) =>
  `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook/gfh_chapter_${n}.pdf`;
const AIH_CH = (n) =>
  `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/${String(
    Number(n) + 2
  ).padStart(2, '0')}_aih_chapter_${n}.pdf`;
// AIH chapter files: 03_aih_chapter_1 ... 09_aih_chapter_7 (cover=00, ack=01, preface=02)

const URLS = {
  gfhFull: `${FAA}/sites/faa.gov/files/Glider-Flying-Handbook.pdf`,
  gfhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook`,
  phakPdf: `${FAA}/regulations_policies/handbooks_manuals/aviation/faa-h-8083-25c.pdf`,
  phakHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/phak`,
  aihPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/aviation_instructors_handbook.pdf`,
  aihHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook`,
  afhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/airplane_handbook`,
  afhPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/airplane_handbook/00_afh_full.pdf`,
  riskHub: `${FAA}/regulationspolicies/handbooksmanuals/risk-management-handbook-faa-h-8083-2a`,
  weightBalance: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/FAA-H-8083-1.pdf`,
  weatherHub: `${FAA}/regulationspolicies/handbooksmanuals/aviation/faa-h-8083-28-aviation-weather-handbook`,
  aimRoot: `${AIM}/`,
  ptsPrivateGlider: `${FAA}/training_testing/testing/acs/private_glider_pts_22.pdf`,
  ptsCommercialGlider: `${FAA}/training_testing/testing/acs/commercial_glider_pts_23.pdf`,
  ptsCfiGlider: `${FAA}/training_testing/testing/acs/cfi_glider_pts_8.pdf`,
  ptsIndex: `${FAA}/training_testing/testing/test_standards`,
  ac6165k: `${FAA}/documentlibrary/media/advisory_circular/ac_61-65K.pdf`,
  ac9066c: `${FAA}/documentLibrary/media/Advisory_Circular/AC_90-66C.pdf`,
  ac150534018: `${FAA}/documentLibrary/media/Advisory_Circular/150_5340_18F.pdf`,
  ac150534018Page: `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/150/5340-18`,
  ac15053401: `${FAA}/documentLibrary/media/Advisory_Circular/150_5340_1L.pdf`,
  ac15053401Page: `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/150/5340-1`,
  chartSupplement: `${FAA}/air_traffic/flight_info/aeronav/digital_products/dafd/`,
  sectional: `${FAA}/air_traffic/flight_info/aeronav/digital_products/vfr/`,
  chartGuide: `${FAA}/air_traffic/flight_info/aeronav/digital_products/aero_guide`,
  aviationWeather: 'https://aviationweather.gov/',
  handbooksIndex: `${FAA}/regulations_policies/handbooks_manuals/aviation`,
  sgs233: '/aircraft/sgs-233-flight-erection-maintenance-manual.pdf'
};

/** Patterns that intentionally stay plain (club/local/private sources). */
export const PLAIN_REFERENCE_PATTERNS = [
  /^Club /i,
  /^Local /i,
  /^FLF `/i,
  /^FLF commercial/i,
  /^FLF polar/i,
  /^FLF field/i,
  /^FLF weather/i,
  /^Commercial study guide/i,
  /^CFI-G question bank/i,
  /^SSA \/ local soaring/i,
  /^SSA Standard American Soaring Signals/i,
  /^Obtaining Weather Information lesson/i,
  /private-bank Figures/i,
  /`schweizer-2-33-supplement\.md`/i,
  /`commercial-glider-practical-study-guide\.md`/i,
  /content\/cfi-g-import/i
];

function ecfrSection(section) {
  const clean = String(section).replace(/^§\s*/, '').trim();
  return `https://www.ecfr.gov/current/title-14/section-${clean}`;
}

function stripExistingUrl(text) {
  return String(text || '')
    .replace(/(?:\s*[—–-]\s*)?(?:https?:\/\/\S+|\/aircraft\/\S+)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstCfrSection(text) {
  const m = String(text).match(/§?\s*((?:61|91|43|119)\.\d+[a-z]?(?:\([a-z0-9]+\))?)/i);
  return m ? m[1].replace(/§\s*/, '') : null;
}

function aimUrlFromText(text) {
  const t = String(text);
  // AIM 4-3-13 style
  const para = t.match(/\bAIM\s+(\d+)-(\d+)(?:-(\d+))?/i);
  if (para) {
    const chap = para[1];
    const sec = para[2];
    const anchor = para[3] ? `#${chap}-${sec}-${para[3]}` : '';
    return `${AIM}/chap${chap}_section_${sec}.html${anchor}`;
  }
  // AIM Chapter 2 — Section 1 / Section 3
  const chapSec = t.match(/AIM\s+Chapter\s+(\d+)[\s\S]*?Section\s+(\d+)/i);
  if (chapSec) return `${AIM}/chap${chapSec[1]}_section_${chapSec[2]}.html`;
  const chapOnly = t.match(/AIM\s+Chapter\s+(\d+)/i);
  if (chapOnly) return `${AIM}/chap_${chapOnly[1]}.html`;
  if (/\bAIM\b/i.test(t) && /sterile/i.test(t)) return `${AIM}/chap4_section_3.html`;
  if (/\bAIM\b/i.test(t) && /aeromedical|fitness|oxygen/i.test(t)) {
    return `${AIM}/chap8_section_1.html`;
  }
  if (/\bAIM\b/i.test(t) && /collision/i.test(t)) return `${AIM}/chap7_section_5.html`;
  if (/\bAIM\b/i.test(t) && /emergency|121\.5/i.test(t)) return `${AIM}/chap6_section_3.html`;
  if (/\bAIM\b/i.test(t) && /airspace/i.test(t)) return `${AIM}/chap3_section_1.html`;
  if (/\bAeronautical Information Manual\b/i.test(t) || /\bAIM\b/.test(t)) return URLS.aimRoot;
  return null;
}

function gfhChapter(text) {
  const m = String(text).match(/\b(?:GFH|Glider Flying Handbook)[^\n]*?\bCh\.?\s*(\d+)\b/i);
  if (m) return Number(m[1]);
  const m2 = String(text).match(/\bChapter\s+(\d+)\b/i);
  if (m2 && /GFH|8083-13/i.test(text)) return Number(m2[1]);
  return null;
}

function aihChapter(text) {
  const m = String(text).match(/\b(?:AIH|Aviation Instructor.?s Handbook)[^\n]*?\bCh\.?\s*(\d+)\b/i);
  if (m) return Number(m[1]);
  // Topic-based AIH chapter mapping (8083-9B)
  if (/Teaching Methods/i.test(text)) return 5;
  if (/Critique and Evaluation|Critique & Evaluation|Assessment of Piloting/i.test(text)) return 6;
  if (/Planning Instructional Activity|Lesson Plans|blocks of learning/i.test(text)) return 7;
  if (/Instructor as a Professional|Responsibilities of Aviation Instructors|professionalism/i.test(text)) {
    return 8;
  }
  if (/Learning Process|Human Behavior|Instructional Aids/i.test(text)) return 3;
  if (/teaching methods and student supervision/i.test(text)) return 5;
  return null;
}

function resolveUrl(label) {
  const text = label;

  // Advisory circulars
  if (/AC\s*61-65/i.test(text)) return URLS.ac6165k;
  if (/AC\s*90-66/i.test(text)) return URLS.ac9066c;
  if (/AC\s*150\/5340-18/i.test(text)) return URLS.ac150534018;
  if (/AC\s*150\/5340-1\b/i.test(text)) return URLS.ac15053401;
  if (/AC\s*61-94/i.test(text)) {
    // Self-launch / powered-glider related AC — link to AC search page if PDF unknown
    return `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/61-94`;
  }

  // PTS / ACS (before aircraft-manual heuristics so dual-cited lines keep the PTS link)
  if (/FAA-S-8081-22/i.test(text) && !/8081-8C|8081-23/i.test(text)) return URLS.ptsPrivateGlider;
  if (/FAA-S-8081-23/i.test(text)) return URLS.ptsCommercialGlider;
  if (/FAA-S-8081-8C/i.test(text) || (/CFI PTS|CFI-G/i.test(text) && /8081-8/i.test(text))) {
    return URLS.ptsCfiGlider;
  }
  if (/\bPTS:\s*FAA-S-8081-8C/i.test(text)) return URLS.ptsCfiGlider;
  if (/Private Pilot Glider ACS or PTS|current Private Pilot Glider/i.test(text)) {
    return URLS.ptsPrivateGlider;
  }
  if (/current CFI PTS or ACS/i.test(text)) return URLS.ptsCfiGlider;

  // Aircraft manual (even when a club FLF note is tagged on the same line)
  if (/Schweizer 2-33|2-33 GFM|SGS 2-33/i.test(text)) return URLS.sgs233;

  // Handbooks (prefer chapter PDFs; if multiple books named, prefer the first mention)
  const gfhCh = gfhChapter(text);
  if (gfhCh && gfhCh >= 1 && gfhCh <= 13) return GFH_CH(gfhCh);

  const aihCh = aihChapter(text);
  if (aihCh && aihCh >= 1 && aihCh <= 10 && /\bAIH\b|Instructor.?s Handbook|8083-9/i.test(text)) {
    const fileNum = String(aihCh + 2).padStart(2, '0');
    return `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/${fileNum}_aih_chapter_${aihCh}.pdf`;
  }

  const hits = [
    [/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i, URLS.phakPdf],
    [/Glider Flying Handbook|\bGFH\b|FAA-H-8083-13/i, URLS.gfhFull],
    [/\bAIH\b|Aviation Instructor.?s Handbook|FAA-H-8083-9/i, URLS.aihPdf],
    [/Airplane Flying Handbook|FAA-H-8083-3/i, URLS.afhPdf],
    [/Risk Management Handbook|FAA-H-8083-2/i, URLS.riskHub],
    [/Weight and Balance Handbook|FAA-H-8083-1/i, URLS.weightBalance],
    [/Aviation Weather Handbook|FAA-H-8083-28/i, URLS.weatherHub]
  ];
  let best = null;
  for (const [re, url] of hits) {
    const m = text.match(re);
    if (!m) continue;
    const pos = m.index ?? 0;
    if (!best || pos < best.pos) best = { pos, url };
  }
  if (best) return best.url;

  // AIM
  const aim = aimUrlFromText(text);
  if (aim) return aim;

  // 14 CFR
  if (/14\s*CFR|§\s*\d+\.\d+/i.test(text)) {
    const sec = firstCfrSection(text);
    if (sec) return ecfrSection(sec.replace(/\([^)]*\)/g, ''));
    if (/parts?\s+61\b/i.test(text)) {
      return 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-D/part-61';
    }
    if (/parts?\s+91\b/i.test(text)) {
      return 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-91';
    }
  }

  // Weather / charts / pubs
  if (/aviationweather\.gov|1-800-WX-BRIEF|Flight Service/i.test(text)) return URLS.aviationWeather;
  if (/Chart Supplement/i.test(text)) return URLS.chartSupplement;
  if (/Sectional Chart|TAC legend/i.test(text)) return URLS.sectional;
  if (/NOTAMs and TFR/i.test(text)) return `${FAA}/air_traffic/publications/`;
  if (/FAA Pilot.?s Guide to Airport Signs/i.test(text)) {
    return `${FAA}/airports/runway_safety/publications/`;
  }

  // Club / local / private study-guide-only citations stay plain.
  if (PLAIN_REFERENCE_PATTERNS.some((re) => re.test(text))) return null;

  return null;
}

/**
 * @returns {{ label: string, url: string|null, linked: boolean, original: string }}
 */
export function resolveLessonReference(raw) {
  const original = String(raw || '').trim();
  const label = stripExistingUrl(original) || original;
  // Remap from the citation text so stale embedded URLs can be corrected.
  const url = resolveUrl(label);
  return {
    original,
    label,
    url: url || null,
    linked: Boolean(url)
  };
}

/** Store format with citation as label and URL after an em dash. */
export function formatStoredReference(raw) {
  const { label, url, linked } = resolveLessonReference(raw);
  if (!linked) return label;
  return `${label} — ${url}`;
}

/**
 * Parse a stored reference into label + optional URL for rendering.
 * Supports "Label — https://..." and bare URLs.
 */
export function parseStoredReference(raw) {
  const text = String(raw || '').trim();
  const m = text.match(/^(.*?)\s+[—–]\s+((?:https?:\/\/|\/)[^\s]+)\s*$/);
  if (m) return { label: m[1].trim(), url: m[2].replace(/[.,;)]+$/, '') };
  const only = text.match(/^((?:https?:\/\/|\/aircraft\/)\S+)\s*$/);
  if (only) return { label: only[1], url: only[1] };
  const embedded = text.match(/^(.*?)\s+(https?:\/\/\S+)(?:\s+\((.*)\))?\s*$/);
  if (embedded && /ecfr\.gov|faa\.gov|aviationweather/i.test(embedded[2])) {
    const label = embedded[1].replace(/[—–-]\s*$/, '').trim() || embedded[2];
    return { label, url: embedded[2].replace(/[.,;)]+$/, '') };
  }
  return { label: text, url: null };
}

export function referenceUrlsForVerification() {
  const samples = [
    URLS.gfhFull,
    GFH_CH(6),
    URLS.phakPdf,
    URLS.aihPdf,
    `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/09_aih_chapter_7.pdf`,
    URLS.afhPdf,
    URLS.ptsPrivateGlider,
    URLS.ptsCommercialGlider,
    URLS.ptsCfiGlider,
    URLS.ac6165k,
    URLS.ac9066c,
    URLS.ac150534018,
    URLS.ac15053401,
    `${AIM}/chap4_section_3.html`,
    `${AIM}/chap2_section_1.html`,
    `${AIM}/chap7_section_1.html`,
    ecfrSection('91.113'),
    ecfrSection('61.51'),
    URLS.aviationWeather,
    URLS.chartSupplement,
    URLS.sgs233
  ];
  return samples;
}

export { URLS, GFH_CH, ecfrSection };
