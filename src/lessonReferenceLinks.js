/**
 * Map lesson-plan reference citations to authoritative public URLs.
 * Format stored in content: "Human-readable citation — https://..."
 * References with no public source stay plain text.
 */

const FAA = 'https://www.faa.gov';
const AIM = `${FAA}/air_traffic/publications/atpubs/aim_html`;
/** GFH chapter PDFs (FAA-H-8083-13). */
const GFH_CH = (n) =>
  `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook/gfh_chapter_${n}.pdf`;
/**
 * AIH chapter PDFs (FAA-H-8083-9): files are numbered cover=00 … so chapter N → (N+2).
 * Example: chapter 3 → 05_aih_chapter_3.pdf
 */
const AIH_CH = (n) =>
  `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/${String(
    Number(n) + 2
  ).padStart(2, '0')}_aih_chapter_${n}.pdf`;
/**
 * PHAK chapter PDFs (FAA-H-8083-25): same (N+2) file prefix as AIH.
 * Example: chapter 5 → 07_phak_ch5.pdf
 */
const PHAK_CH = (n) =>
  `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/${String(
    Number(n) + 2
  ).padStart(2, '0')}_phak_ch${n}.pdf`;

const URLS = {
  gfhFull: `${FAA}/sites/faa.gov/files/Glider-Flying-Handbook.pdf`,
  gfhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook`,
  phakPdf: `${FAA}/regulations_policies/handbooks_manuals/aviation/faa-h-8083-25c.pdf`,
  phakHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/phak`,
  aihPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/aviation_instructors_handbook.pdf`,
  aihHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook`,
  afhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/airplane_handbook`,
  afhPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/airplane_handbook/00_afh_full.pdf`,
  riskPdf: `${FAA}/sites/faa.gov/files/2022-06/risk_management_handbook_2A.pdf`,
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
  /^Soaring Flight Manual/i,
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

function chapterNumberNear(text, bookRe) {
  const t = String(text);
  // "GFH Ch. 7" / "PHAK Chapter 14" / "AIH (FAA-H-8083-9) Chapter 2"
  const near = t.match(
    new RegExp(
      String.raw`(?:${bookRe.source})[^\n]{0,100}?\bCh(?:apter|\.)?\s*(\d{1,2})\b`,
      'i'
    )
  );
  if (near) return Number(near[1]);
  // "Chapter 3 — The Learning Process" when the book name appears elsewhere on the line
  if (bookRe.test(t)) {
    const bare = t.match(/\bCh(?:apter|\.)?\s*(\d{1,2})\b/i);
    if (bare) return Number(bare[1]);
  }
  return null;
}

/** True when the line cites GFH positively (not only “not in GFH”). */
function citesGfh(text) {
  const t = String(text);
  if (/Glider Flying Handbook|FAA-H-8083-13/i.test(t)) return true;
  const withoutNegation = t.replace(/\bnot\s+(?:in\s+)?GFH\b/gi, '');
  return /\bGFH\b/i.test(withoutNegation);
}

function gfhChapter(text) {
  if (!citesGfh(text)) return null;
  return chapterNumberNear(text, /GFH|Glider Flying Handbook|FAA-H-8083-13/i);
}

function aihChapter(text) {
  const n = chapterNumberNear(text, /AIH|Aviation Instructor.?s Handbook|FAA-H-8083-9/i);
  if (n) return n;
  // Topic-based AIH chapter mapping (matches existing lesson link targets for 8083-9)
  if (/Human Behavior/i.test(text)) return 2;
  if (/Learning Process/i.test(text)) return 3;
  if (/Instructional Aids/i.test(text)) return 5;
  if (/Teaching Methods|teaching methods and student supervision/i.test(text)) return 5;
  if (/Critique and Evaluation|Critique & Evaluation|Assessment of Piloting/i.test(text)) return 6;
  if (/Planning Instructional Activity|Lesson Plans|blocks of learning/i.test(text)) return 7;
  if (/Instructor as a Professional|Responsibilities of Aviation Instructors|professionalism/i.test(text)) {
    return 8;
  }
  return null;
}

/** PHAK chapter when Ch./Chapter N is cited, or a well-known topic title. */
function phakChapter(text) {
  const t = String(text);
  if (!/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i.test(t)) return null;
  const n = chapterNumberNear(t, /PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i);
  if (n) return n;
  // Prefer GFH when it is named first on a dual-cite line without an explicit PHAK chapter.
  const phakPos = t.search(/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i);
  const gfhPos = t.search(/GFH|Glider Flying Handbook|FAA-H-8083-13/i);
  if (gfhPos >= 0 && (phakPos < 0 || gfhPos < phakPos)) return null;
  if (/Aeromedical/i.test(t)) return 17;
  if (/Airport Operations|airport signs/i.test(t)) return 14;
  if (/airspace/i.test(t)) return 15;
  if (/weather theory|temperature\/dew-point|cumulus-base/i.test(t)) return 12;
  if (/Aerodynamics of Flight|relative wind|\bAoA\b/i.test(t)) return 5;
  if (/principles of flight|primary control/i.test(t)) return 4;
  if (/weight and balance/i.test(t)) return 10;
  if (/navigation and charting/i.test(t)) return 16;
  if (/human factors|collision avoidance/i.test(t)) return 2;
  if (/high-lift|drag device/i.test(t)) return 6;
  return null;
}

function resolveUrl(label) {
  const text = label;

  // Advisory circulars
  if (/AC\s*61-65/i.test(text)) return URLS.ac6165k;
  if (/AC\s*61-83/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-83K.pdf`;
  }
  if (/AC\s*61-91/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-91K.pdf`;
  }
  if (/AC\s*61-98/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-98E.pdf`;
  }
  if (/AC\s*90-66/i.test(text)) return URLS.ac9066c;
  if (/AC\s*150\/5340-18/i.test(text)) return URLS.ac150534018;
  if (/AC\s*150\/5340-1\b/i.test(text)) return URLS.ac15053401;
  if (/AC\s*61-94/i.test(text)) {
    // Self-launch / powered-glider related AC — link to AC search page if PDF unknown
    return `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/61-94`;
  }

  // FAASafety / WINGS
  if (/FAASafety\.gov\s+WINGS\s+FAQ/i.test(text)) {
    return 'https://www.faasafety.gov/onlinehelp/faq.aspx';
  }
  if (/FAASafety\.gov\s+WINGS|WINGS.?Pilot Proficiency/i.test(text)) {
    return 'https://www.faasafety.gov/WINGS/pub/default.aspx';
  }

  // Federal Register (instructor certificate expiration rule)
  if (/Federal Register.*Expiration Date on a Flight Instructor/i.test(text)) {
    return 'https://www.federalregister.gov/documents/2024/10/01/2024-22018/removal-of-expiration-date-on-a-flight-instructor-certificate-additional-qualification-requirements';
  }

  // SSA public pages we already cite
  if (/SSA Ground Handling/i.test(text)) return 'https://www.ssa.org/ground-handling/';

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

  // Handbooks — prefer chapter PDFs when a chapter is cited
  const gfhCh = gfhChapter(text);
  if (gfhCh && gfhCh >= 1 && gfhCh <= 13) return GFH_CH(gfhCh);

  const aihCh = aihChapter(text);
  if (aihCh && aihCh >= 1 && aihCh <= 10 && /\bAIH\b|Instructor.?s Handbook|8083-9/i.test(text)) {
    return AIH_CH(aihCh);
  }

  // Explicit handbook hubs / landing pages (before full-PDF fallback)
  if (/AIH handbook landing page|confirm current chapter list/i.test(text)) return URLS.aihHub;
  if (/GFH full handbook|GFH handbook landing/i.test(text)) return URLS.gfhFull;

  const phakCh = phakChapter(text);
  if (phakCh && phakCh >= 1 && phakCh <= 25) return PHAK_CH(phakCh);

  // Full handbook / hub when no chapter PDF applies (first named book wins)
  const hits = [
    [/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i, URLS.phakPdf],
    [/\bAIH\b|Aviation Instructor.?s Handbook|FAA-H-8083-9/i, URLS.aihPdf],
    [/Airplane Flying Handbook|FAA-H-8083-3/i, URLS.afhPdf],
    [/Risk Management Handbook|FAA-H-8083-2/i, URLS.riskPdf],
    [/Weight and Balance Handbook|FAA-H-8083-1/i, URLS.weightBalance],
    [/Aviation Weather Handbook|FAA-H-8083-28/i, URLS.weatherHub]
  ];
  let best = null;
  if (citesGfh(text)) {
    const m = text.match(/\bGFH\b|Glider Flying Handbook|FAA-H-8083-13/i);
    if (m) best = { pos: m.index ?? 0, url: URLS.gfhFull };
  }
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

function existingUrlFrom(raw) {
  const text = String(raw || '').trim();
  const m = text.match(/\s+[—–]\s+((?:https?:\/\/|\/)[^\s]+)\s*$/);
  if (m) return m[1].replace(/[.,;)]+$/, '');
  const only = text.match(/^((?:https?:\/\/|\/aircraft\/)\S+)\s*$/);
  return only ? only[1] : null;
}

/** Keep only authoritative / in-app URLs when the mapper has no rewrite. */
function isPreservableUrl(url) {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  return /^https:\/\/(?:www\.)?(?:faa\.gov|ecfr\.gov|aviationweather\.gov|ssa\.org|soaringsafety\.org|federalregister\.gov|faasafety\.gov)\b/i.test(
    url
  );
}

/**
 * @returns {{ label: string, url: string|null, linked: boolean, original: string }}
 */
export function resolveLessonReference(raw) {
  const original = String(raw || '').trim();
  const label = stripExistingUrl(original) || original;
  // Prefer a mapped URL so stale mirrors (NTSB, study sites) can be corrected.
  const mapped = resolveUrl(label);
  const prior = mapped ? null : existingUrlFrom(original);
  const preserved = prior && isPreservableUrl(prior) ? prior : null;
  const url = mapped || preserved || null;
  return {
    original,
    label,
    url,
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
    GFH_CH(7),
    URLS.phakPdf,
    PHAK_CH(5),
    PHAK_CH(14),
    URLS.aihPdf,
    AIH_CH(2),
    AIH_CH(3),
    AIH_CH(7),
    URLS.afhPdf,
    URLS.riskPdf,
    URLS.riskHub,
    URLS.weightBalance,
    URLS.weatherHub,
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

export { URLS, GFH_CH, AIH_CH, PHAK_CH, ecfrSection };
