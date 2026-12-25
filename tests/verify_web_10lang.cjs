#!/usr/bin/env node
/**
 * SinteMed Web — Regression & 10-Language / 3-Platform Verification Suite (WEB01 + i18n + Privacy)
 *
 * Usage:
 *   node tests/verify_web_10lang.cjs [sintemedWebDir] [sinteMedWindowsDir]
 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const webDir = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const candidateJsdomRoots = [
  process.argv[3] ? path.resolve(process.argv[3]) : null,
  path.resolve(webDir, "../SinteMed-Windows"),
  webDir,
].filter(Boolean);

let JSDOM = null;
for (const root of candidateJsdomRoots) {
  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const req = createRequire(pkgPath);
      ({ JSDOM } = req("jsdom"));
      break;
    } catch (_) {
      // try next candidate
    }
  }
}
if (!JSDOM) {
  ({ JSDOM } = require("jsdom"));
}

const EXPECTED_LANGS = ["es", "en", "fr", "de", "it", "pt", "bg", "ru", "ro", "uk"];
const ALL_STORE_HOSTS = ["apps.apple.com", "play.google.com", "apps.microsoft.com"];
const STORE_URLS = {
  "apps.apple.com": "https://apps.apple.com/app/id6837215636",
  "play.google.com": "https://play.google.com/store/apps/details?id=es.icua.sintemed",
  "apps.microsoft.com": "https://apps.microsoft.com/detail/9N1SMN9F7G7W",
};

const PLATFORMS = [
  { name: "iPhone", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)", expectedHost: "apps.apple.com", iconKey: "Apple", ambiguous: false },
  { name: "Macintosh", ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)", expectedHost: "apps.apple.com", iconKey: "Apple", ambiguous: false },
  { name: "Android", ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", expectedHost: "play.google.com", iconKey: "Play", ambiguous: false },
  { name: "Windows", ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", expectedHost: "apps.microsoft.com", iconKey: "Ms", ambiguous: false },
  { name: "LinuxAmbiguous", ua: "Mozilla/5.0 (X11; Linux x86_64)", expectedHost: null, iconKey: "Choose", ambiguous: true },
  { name: "ChromeOSAmbiguous", ua: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)", expectedHost: null, iconKey: "Choose", ambiguous: true },
];

const FORBIDDEN_SOON_RE =
  /\b(pr[oó]ximamente|coming\s+soon|bient[oô]t\s+sur|bald\s+(?:bei|im)|presto\s+su|brevemente\s+n[oa]|în\s+curând|ctaPlayStoreSoon|ctaDownloadPrelaunch|navCtaPrelaunch)\b|(?:очаквайте|скоро)\s+в\s+(?:google\s+play|app\s+store)|незабаром\s+у\s+(?:google\s+play|app\s+store)/iu;

const PLACEHOLDER_RE = /\b(TODO|FIXME|TBD|XXX)\b|lorem\s+ipsum|\{\{|\}\}/;

function readWebFile(relPath) {
  const full = path.join(webDir, relPath);
  assert.ok(fs.existsSync(full), `Missing expected file: ${relPath}`);
  return fs.readFileSync(full, "utf8");
}

function isElementVisible(el) {
  if (!el) return false;
  if (el.hidden || el.hasAttribute("hidden")) return false;
  if (el.style && el.style.display === "none") return false;
  return true;
}

const failures = [];
function check(cond, msg) {
  if (!cond) failures.push(msg);
}

// 1. Dictionary & Static File Audit
const indexHtml = readWebFile("index.html");
const i18nJs = readWebFile("i18n_10lang.js");
const faqJs = readWebFile("faq_10lang.js");
const privacyHtml = readWebFile("privacy.html");
const soporteHtml = readWebFile("soporte.html");

for (const [fileName, content] of [
  ["index.html", indexHtml],
  ["i18n_10lang.js", i18nJs],
  ["faq_10lang.js", faqJs],
  ["privacy.html", privacyHtml],
  ["soporte.html", soporteHtml],
]) {
  const soonMatch = content.match(FORBIDDEN_SOON_RE);
  check(!soonMatch, `${fileName}: contains obsolete prelaunch/coming-soon text: "${soonMatch ? soonMatch[0] : ""}"`);
  const phMatch = content.match(PLACEHOLDER_RE);
  check(!phMatch, `${fileName}: contains placeholder token: "${phMatch ? phMatch[0] : ""}"`);
}

// Evaluate dictionaries in isolated context
const dictSandbox = { window: {} };
new Function("window", i18nJs)(dictSandbox.window);
new Function("window", faqJs)(dictSandbox.window);

const i18n = dictSandbox.window.SINTEMED_I18N;
const author = dictSandbox.window.SINTEMED_AUTHOR;
const faq = dictSandbox.window.SINTEMED_FAQ_10LANG;

check(Boolean(i18n), "SINTEMED_I18N failed to load");
check(Boolean(author), "SINTEMED_AUTHOR failed to load");
check(Boolean(faq), "SINTEMED_FAQ_10LANG failed to load");

if (i18n) {
  const esKeys = Object.keys(i18n.es || {});
  check(esKeys.length >= 40, `Expected >= 40 keys in SINTEMED_I18N.es, found ${esKeys.length}`);
  for (const lang of EXPECTED_LANGS) {
    const d = i18n[lang];
    check(Boolean(d), `Missing language "${lang}" in SINTEMED_I18N`);
    if (!d) continue;
    for (const k of esKeys) {
      check(typeof d[k] === "string" && d[k].trim().length > 0, `SINTEMED_I18N.${lang}.${k} is missing or empty`);
    }
    const extraKeys = Object.keys(d).filter((k) => !esKeys.includes(k));
    check(extraKeys.length === 0, `SINTEMED_I18N.${lang} has unexpected extra keys: ${extraKeys.join(", ")}`);
    // Verify badge mentions Android and Windows in every language
    check(/Android/i.test(d.badge || ""), `SINTEMED_I18N.${lang}.badge omits Android: "${d.badge}"`);
    check(/Windows/i.test(d.badge || ""), `SINTEMED_I18N.${lang}.badge omits Windows: "${d.badge}"`);
  }
}

if (author) {
  const authKeys = Object.keys(author.es || {});
  for (const lang of EXPECTED_LANGS) {
    const a = author[lang];
    check(Boolean(a), `Missing language "${lang}" in SINTEMED_AUTHOR`);
    if (!a) continue;
    for (const k of authKeys) {
      check(typeof a[k] === "string" && a[k].trim().length > 0, `SINTEMED_AUTHOR.${lang}.${k} is missing or empty`);
    }
  }
}

if (faq) {
  for (const [uiKey, translations] of Object.entries(faq.ui || {})) {
    for (const lang of EXPECTED_LANGS) {
      check(
        typeof translations[lang] === "string" && translations[lang].trim().length > 0,
        `FAQ ui.${uiKey}.${lang} is missing or empty`
      );
    }
  }
  const sections = faq.sections || [];
  check(sections.length === 6, `Expected 6 FAQ sections, found ${sections.length}`);
  let totalItems = 0;
  for (const sec of sections) {
    for (const lang of EXPECTED_LANGS) {
      check(
        typeof sec.title[lang] === "string" && sec.title[lang].trim().length > 0,
        `FAQ section ${sec.id} title.${lang} missing or empty`
      );
    }
    for (const item of sec.items || []) {
      totalItems += 1;
      for (const lang of EXPECTED_LANGS) {
        check(
          typeof item.q[lang] === "string" && item.q[lang].trim().length > 0,
          `FAQ ${item.id}.q.${lang} missing or empty`
        );
        check(
          typeof item.a[lang] === "string" && item.a[lang].trim().length > 0,
          `FAQ ${item.id}.a.${lang} missing or empty`
        );
      }
    }
  }
  check(totalItems === 24, `Expected 24 FAQ items, found ${totalItems}`);
}

// Verify localized media assets exist on disk
for (const lang of EXPECTED_LANGS) {
  for (const rel of [
    `media/pdf_sample_a4_${lang}.png`,
    `media/iphone_step7_review_${lang}.png`,
    `media/sintemed_promo_${lang}.mp4`,
  ]) {
    const p = path.join(webDir, rel);
    check(fs.existsSync(p) && fs.statSync(p).size > 0, `Missing or empty localized media asset: ${rel}`);
  }
}

// 2. Test 30 (+10 ambiguous) Platform x Language CTA Combinations in index.html
let comboChecks = 0;
for (const plat of PLATFORMS) {
  const dom = new JSDOM(indexHtml, { url: "https://sintemed.app/", runScripts: "outside-only" });
  const w = dom.window;
  const doc = w.document;
  Object.defineProperty(w.navigator, "userAgent", { value: plat.ua });
  w.HTMLMediaElement.prototype.load = () => {};
  w.eval(i18nJs);
  w.eval(faqJs);
  w.eval([...doc.querySelectorAll("script")].at(-1).textContent);

  const langSelect = doc.getElementById("langSelect");
  const options = [...langSelect.options].map((o) => o.value);
  check(
    JSON.stringify(options) === JSON.stringify(EXPECTED_LANGS),
    `${plat.name}: langSelect options mismatch: ${options.join(",")}`
  );

  for (const lang of EXPECTED_LANGS) {
    langSelect.value = lang;
    langSelect.dispatchEvent(new w.Event("change"));
    comboChecks += 1;

    check(doc.documentElement.lang === lang, `${plat.name}/${lang}: html[lang]="${doc.documentElement.lang}"`);

    const heroChooseNote = doc.getElementById("heroChooseNote");
    const bottomChooseNote = doc.getElementById("bottomChooseNote");
    if (plat.ambiguous) {
      // Explicit store choice mode on ambiguous platforms (P3-01)
      check(isElementVisible(heroChooseNote), `${plat.name}/${lang}: #heroChooseNote should be visible on ambiguous platform`);
      check(isElementVisible(bottomChooseNote), `${plat.name}/${lang}: #bottomChooseNote should be visible on ambiguous platform`);

      const navBtn = doc.getElementById("navDownloadBtn");
      check(Boolean(navBtn) && isElementVisible(navBtn), `${plat.name}/${lang}: #navDownloadBtn missing or hidden`);
      if (navBtn) {
        check(
          navBtn.getAttribute("href") === "#heroCtaRow",
          `${plat.name}/${lang}: #navDownloadBtn expected href="#heroCtaRow", got "${navBtn.getAttribute("href")}"`
        );
        check(!navBtn.hasAttribute("target"), `${plat.name}/${lang}: #navDownloadBtn should not open new tab for #heroCtaRow`);
        check(
          navBtn.textContent.trim() === i18n[lang].navCtaChooseStore,
          `${plat.name}/${lang}: #navDownloadBtn label mismatch "${navBtn.textContent.trim()}"`
        );
        check(
          (navBtn.getAttribute("aria-label") || "").trim().length > 0,
          `${plat.name}/${lang}: #navDownloadBtn missing aria-label`
        );
        check(isElementVisible(doc.getElementById("navChooseIcon")), `${plat.name}/${lang}: #navChooseIcon should be visible`);
        for (const iconKind of ["Apple", "Ms", "Play"]) {
          check(
            !isElementVisible(doc.getElementById(`nav${iconKind}Icon`)),
            `${plat.name}/${lang}: #nav${iconKind}Icon should be hidden on ambiguous platform`
          );
        }
      }
      check(!isElementVisible(doc.getElementById("heroDownloadBtn")), `${plat.name}/${lang}: #heroDownloadBtn should be hidden on ambiguous platform`);
      check(!isElementVisible(doc.getElementById("bottomDownloadBtn")), `${plat.name}/${lang}: #bottomDownloadBtn should be hidden on ambiguous platform`);
    } else {
      check(!isElementVisible(heroChooseNote), `${plat.name}/${lang}: #heroChooseNote should be hidden on detected platform`);
      check(!isElementVisible(bottomChooseNote), `${plat.name}/${lang}: #bottomChooseNote should be hidden on detected platform`);
      check(!isElementVisible(doc.getElementById("navChooseIcon")), `${plat.name}/${lang}: #navChooseIcon should be hidden on detected platform`);

      // Primary buttons: navDownloadBtn, heroDownloadBtn, bottomDownloadBtn
      for (const [btnId, prefix] of [
        ["navDownloadBtn", "nav"],
        ["heroDownloadBtn", "hero"],
        ["bottomDownloadBtn", "bottom"],
      ]) {
        const btn = doc.getElementById(btnId);
        check(Boolean(btn) && isElementVisible(btn), `${plat.name}/${lang}: #${btnId} missing or hidden`);
        if (!btn) continue;

        let host = "";
        try {
          host = new URL(btn.href).hostname;
        } catch (_) {}
        check(
          host === plat.expectedHost,
          `${plat.name}/${lang}: #${btnId} points to "${btn.href}" (expected host ${plat.expectedHost})`
        );
        check(
          btn.href === STORE_URLS[plat.expectedHost],
          `${plat.name}/${lang}: #${btnId} exact href mismatch "${btn.href}"`
        );
        check(btn.target === "_blank", `${plat.name}/${lang}: #${btnId} missing target="_blank"`);
        check((btn.rel || "").includes("noopener"), `${plat.name}/${lang}: #${btnId} missing rel="noopener"`);
        check(btn.textContent.trim().length > 0, `${plat.name}/${lang}: #${btnId} has empty label`);
        check(
          (btn.getAttribute("aria-label") || "").trim().length > 0,
          `${plat.name}/${lang}: #${btnId} missing aria-label`
        );

        // Verify exactly the matching store SVG icon is visible
        for (const iconKind of ["Apple", "Ms", "Play"]) {
          const iconEl = doc.getElementById(`${prefix}${iconKind}Icon`);
          check(Boolean(iconEl), `${plat.name}/${lang}: missing SVG #${prefix}${iconKind}Icon inside #${btnId}`);
          if (iconEl) {
            const visible = isElementVisible(iconEl);
            if (iconKind === plat.iconKey) {
              check(visible, `${plat.name}/${lang}: #${prefix}${iconKind}Icon should be visible`);
            } else {
              check(!visible, `${plat.name}/${lang}: #${prefix}${iconKind}Icon should be hidden`);
            }
          }
        }
      }
    }

    // Verify Hero CTA row & Bottom CTA row each expose ALL 3 stores visibly without duplicates
    for (const [groupName, rowId] of [
      ["Hero CTA row", "heroCtaRow"],
      ["Bottom CTA row", "bottomCtaRow"],
    ]) {
      const row = doc.getElementById(rowId);
      check(Boolean(row), `${plat.name}/${lang}: missing #${rowId} for ${groupName}`);
      if (!row) continue;

      const visibleStoreLinks = [...row.querySelectorAll("a")].filter((a) => {
        if (!isElementVisible(a)) return false;
        if (a.getAttribute("aria-disabled") === "true") return false;
        try {
          const h = new URL(a.href).hostname;
          return ALL_STORE_HOSTS.includes(h);
        } catch (_) {
          return false;
        }
      });

      const hosts = visibleStoreLinks.map((a) => new URL(a.href).hostname);
      check(
        hosts.length === 3,
        `${plat.name}/${lang} (${groupName}): expected 3 visible store links, found ${hosts.length} (${hosts.join(", ")})`
      );
      const uniqueHosts = new Set(hosts);
      check(
        uniqueHosts.size === 3 && ALL_STORE_HOSTS.every((h) => uniqueHosts.has(h)),
        `${plat.name}/${lang} (${groupName}): must contain each of the 3 stores once without duplicates, found [${hosts.join(", ")}]`
      );

      for (const link of visibleStoreLinks) {
        check(link.target === "_blank", `${plat.name}/${lang} (${groupName}): link ${link.id} missing target="_blank"`);
        check(
          (link.rel || "").includes("noopener"),
          `${plat.name}/${lang} (${groupName}): link ${link.id} missing rel="noopener"`
        );
        check(link.textContent.trim().length > 0, `${plat.name}/${lang} (${groupName}): link ${link.id} empty text`);
      }
    }

    // Verify FAQ rendered 24 items in the active language
    const renderedFaqItems = doc.querySelectorAll("#faqGroups details.faq-item");
    check(renderedFaqItems.length === 24, `${plat.name}/${lang}: expected 24 rendered FAQ items, got ${renderedFaqItems.length}`);
  }
  w.close();
}

// 3. Validate privacy.html across all 10 languages (strictly visible rendered DOM text, excluding <script>/<style>/<noscript>)
const seenPrivacyRenderedByLang = new Map();
const BLANKET_INACCURATE_SDK_RE =
  /sin SDKs de terceros[^.;]*en ninguna plataforma|exist on any platform|or usage data on any external server|Android[^.;]*(?:sans SDK tiers|ohne Drittanbieter-SDKs|senza SDK di terze parti|sem SDKs de terceiros|без външни SDK|без сторонних SDK|fără SDK-uri terțe|без сторонніх SDK)/i;

for (const lang of EXPECTED_LANGS) {
  const dom = new JSDOM(privacyHtml, {
    url: `https://sintemed.app/privacy.html?lang=${lang}`,
    runScripts: "dangerously",
  });
  const w = dom.window;
  const doc = w.document;

  check(doc.documentElement.lang === lang, `privacy.html?lang=${lang}: html[lang]="${doc.documentElement.lang}"`);
  for (const id of ["pTitle", "pUpdated", "hController", "pController", "hVerify", "hCollection", "hRetention", "hRights", "hTech"]) {
    const el = doc.getElementById(id);
    check(Boolean(el) && el.textContent.trim().length > 0, `privacy.html?lang=${lang}: #${id} is empty`);
  }
  for (const listId of ["listVerify", "listCollection", "listRetention", "listRights", "listTech"]) {
    const items = doc.querySelectorAll(`#${listId} li`);
    check(items.length >= 2, `privacy.html?lang=${lang}: #${listId} expected >= 2 items, found ${items.length}`);
  }

  const bodyClone = doc.body.cloneNode(true);
  bodyClone.querySelectorAll("script, style, noscript, [hidden]").forEach((el) => el.remove());
  const visiblePrivacyText = (bodyClone.textContent || "").replace(/\s+/g, " ").trim();
  const renderedListsText = ["#listVerify", "#listCollection", "#listRetention", "#listRights", "#listTech"]
    .map((sel) => doc.querySelector(sel)?.textContent || "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  check(
    !/PRIVACY_I18N|fillList|window\.history\.replaceState/.test(visiblePrivacyText),
    `privacy.html?lang=${lang}: visiblePrivacyText leaked inline <script> source`
  );
  for (const [prevLang, prevText] of seenPrivacyRenderedByLang.entries()) {
    check(
      prevText !== renderedListsText,
      `privacy.html?lang=${lang}: rendered text duplicates lang="${prevLang}" (silent fallback)`
    );
  }
  seenPrivacyRenderedByLang.set(lang, renderedListsText);

  check(/Google Play/i.test(renderedListsText), `privacy.html?lang=${lang}: visible DOM omits Google Play / Android privacy & billing scope`);
  check(/Microsoft Store/i.test(renderedListsText), `privacy.html?lang=${lang}: visible DOM omits Microsoft Store scope`);
  check(/Apple StoreKit 2/i.test(renderedListsText), `privacy.html?lang=${lang}: visible DOM omits Apple StoreKit 2 scope`);
  check(/AndroidKeyStore/i.test(renderedListsText), `privacy.html?lang=${lang}: visible DOM omits AndroidKeyStore vault disclosure`);
  check(/Windows DPAPI/i.test(renderedListsText), `privacy.html?lang=${lang}: visible DOM omits Windows DPAPI vault disclosure`);
  check(
    /Google ML Kit Text Recognition/i.test(renderedListsText),
    `privacy.html?lang=${lang}: visible DOM omits Android Google ML Kit Text Recognition on-device OCR & technical telemetry disclosure (P1-22)`
  );
  check(
    /developers\.google\.com\/ml-kit\/android-data-disclosure/i.test(renderedListsText),
    `privacy.html?lang=${lang}: visible DOM omits official Google ML Kit Android Data Disclosure reference (P1-22)`
  );
  check(
    !BLANKET_INACCURATE_SDK_RE.test(visiblePrivacyText),
    `privacy.html?lang=${lang}: visible DOM retains inaccurate blanket zero-SDK/usage claim contradicting ML Kit technical telemetry`
  );
  const faqQ02 = faq?.sections?.[0]?.items?.find((it) => it.id === "q02")?.a?.[lang] || "";
  check(
    /Google ML Kit Text Recognition/i.test(faqQ02),
    `faq_10lang.js q02.${lang}: omits Google ML Kit Text Recognition technical telemetry clarification`
  );

  const backHref = doc.getElementById("backLink")?.getAttribute("href") || "";
  check(backHref.includes(`index.html?lang=${lang}`), `privacy.html?lang=${lang}: backLink href="${backHref}"`);
  const supHref = doc.getElementById("supportLink")?.getAttribute("href") || "";
  check(supHref.includes(`soporte.html?lang=${lang}`), `privacy.html?lang=${lang}: supportLink href="${supHref}"`);
  w.close();
}

// 4. Validate soporte.html across all 10 languages
for (const lang of EXPECTED_LANGS) {
  const dom = new JSDOM(soporteHtml, {
    url: `https://sintemed.app/soporte.html?lang=${lang}`,
    runScripts: "dangerously",
  });
  const w = dom.window;
  const doc = w.document;
  check(doc.documentElement.lang === lang, `soporte.html?lang=${lang}: html[lang]="${doc.documentElement.lang}"`);
  check((doc.getElementById("titleEl")?.textContent || "").trim().length > 0, `soporte.html?lang=${lang}: empty titleEl`);
  w.close();
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length} failure(s) across ${comboChecks} platform x language combinations):`);
  for (const f of failures.slice(0, 40)) {
    console.error("  -", f);
  }
  if (failures.length > 40) {
    console.error(`  ... and ${failures.length - 40} more failure(s).`);
  }
  process.exit(1);
}

console.log(
  `OK — Verified ${comboChecks} platform x language combinations (iPhone, Macintosh, Android, Windows, LinuxAmbiguous, ChromeOSAmbiguous x 10 languages), explicit ambiguous-platform store chooser, 3 visible stores without duplicates in Hero & Footer, 24x10 FAQ items, media assets, ML Kit disclosure in privacy.html, and soporte.html.`
);
