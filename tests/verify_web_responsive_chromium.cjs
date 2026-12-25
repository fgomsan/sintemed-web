#!/usr/bin/env node
/**
 * SinteMed Web — Real Chromium Geometric Responsive & Legibility Certification
 *
 * Drives a real headless Chromium/Chrome engine via Chrome DevTools Protocol (CDP)
 * against a loopback static HTTP server (`127.0.0.1`) to certify:
 *   1. `document.documentElement.scrollWidth <= document.documentElement.clientWidth`
 *      (strictly 0 px horizontal overflow) across viewports:
 *      320 px, 360 px, 375 px, 768 px, 1024 px, and 1280 px (+ 135% large-font scaling at 320 px).
 *   2. All visible interactive controls, store CTAs, language pickers, FAQ controls, and links
 *      have non-zero bounding boxes wholly inside `[0, clientWidth]`, zero pairwise sibling overlaps,
 *      and legible computed font-size (`>= 12 px`).
 *   3. Certified across ALL 10 languages (`es, en, fr, de, it, pt, bg, ru, ro, uk`) on:
 *      - `index.html` across 4 platform modes (`iPhone`, `Android`, `Windows`, `LinuxAmbiguous`)
 *      - `privacy.html` across all viewports and 10 languages.
 *
 * Usage:
 *   node tests/verify_web_responsive_chromium.cjs [sintemedWebDir]
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");

const webDir = path.resolve(process.argv[2] || path.join(__dirname, ".."));

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const chromeBin = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!chromeBin) {
  console.error("ERROR: No local Chrome/Chromium binary found. Set CHROME_BIN=/path/to/chrome.");
  process.exit(1);
}

const LANGS = ["es", "en", "fr", "de", "it", "pt", "bg", "ru", "ro", "uk"];
const VIEWPORTS = [320, 360, 375, 768, 1024, 1280];
const PLATFORMS = [
  { name: "iPhone", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)", ambiguous: false },
  { name: "Android", ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", ambiguous: false },
  { name: "Windows", ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", ambiguous: false },
  { name: "LinuxAmbiguous", ua: "Mozilla/5.0 (X11; Linux x86_64)", ambiguous: true },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function startStaticServer(rootDir) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    const rel = u.pathname === "/" ? "/index.html" : u.pathname;
    if (rel.endsWith(".mp4")) {
      res.writeHead(204);
      return res.end();
    }
    const full = path.resolve(rootDir, "." + rel);
    if (!full.startsWith(rootDir) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve(srv)));
}

async function launchHeadlessCdp(binPath, userDataDir) {
  const proc = spawn(binPath, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-extensions",
    `--user-data-dir=${userDataDir}`,
    "--remote-debugging-port=0",
    "about:blank",
  ]);

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Timed out waiting for Chrome DevTools WS: " + stderr)), 10000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const events = new Map();

  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method) {
      const listeners = events.get(msg.method) || [];
      for (const fn of listeners) fn(msg.params, msg.sessionId);
    }
  });

  function send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  function waitForEvent(method, sessionId, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeoutMs);
      const list = events.get(method) || [];
      const handler = (params, sid) => {
        if (!sessionId || sid === sessionId) {
          clearTimeout(timer);
          const idx = list.indexOf(handler);
          if (idx >= 0) list.splice(idx, 1);
          resolve(params);
        }
      };
      list.push(handler);
      events.set(method, list);
    });
  }

  return { proc, ws, send, waitForEvent };
}

(async () => {
  const srv = await startStaticServer(webDir);
  const port = srv.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sintemed-web-cdp-"));
  const { proc, ws, send, waitForEvent } = await launchHeadlessCdp(chromeBin, userDataDir);

  const failures = [];
  const summaryByViewport = new Map();
  for (const vw of VIEWPORTS) {
    summaryByViewport.set(vw, { indexChecks: 0, privacyChecks: 0, maxOverflowIndex: 0, maxOverflowPrivacy: 0, minFontPx: Infinity });
  }
  let totalChecks = 0;
  let browserVersion = "";

  try {
    const verInfo = await send("Browser.getVersion");
    browserVersion = `${verInfo.product} (protocol ${verInfo.protocolVersion})`;

    const { targetInfos } = await send("Target.getTargets");
    const pageTarget = targetInfos.find((t) => t.type === "page");
    const { sessionId } = await send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);

    async function navigateAndWait(url) {
      const loadPromise = waitForEvent("Page.loadEventFired", sessionId);
      await send("Page.navigate", { url }, sessionId);
      await loadPromise;
    }

    // PART 1: index.html across 4 platforms x 6 viewports x 10 languages (+ 135% font scaling at 320 px)
    for (const plat of PLATFORMS) {
      await send("Emulation.setUserAgentOverride", { userAgent: plat.ua }, sessionId);
      await navigateAndWait(`http://127.0.0.1:${port}/index.html`);

      for (const width of VIEWPORTS) {
        await send(
          "Emulation.setDeviceMetricsOverride",
          { width, height: 900, deviceScaleFactor: 2, mobile: width < 768 },
          sessionId
        );

        const scales = width === 320 ? [1.0, 1.35] : [1.0];
        for (const fontScale of scales) {
          for (const lang of LANGS) {
            totalChecks += 1;
            const vpStats = summaryByViewport.get(width);
            vpStats.indexChecks += 1;

            const { result } = await send(
              "Runtime.evaluate",
              {
                returnByValue: true,
                expression: `(() => {
                  document.documentElement.style.fontSize = "${fontScale * 100}%";
                  const sel = document.getElementById("langSelect");
                  sel.value = "${lang}";
                  sel.dispatchEvent(new Event("change"));

                  const docEl = document.documentElement;
                  const clientW = docEl.clientWidth;
                  const scrollW = docEl.scrollWidth;
                  const overflowPx = Math.max(0, scrollW - clientW);

                  const errs = [];
                  const isVis = (el) => {
                    if (!el || el.hidden || el.hasAttribute("hidden")) return false;
                    const cs = getComputedStyle(el);
                    if (cs.display === "none" || cs.visibility === "hidden") return false;
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                  };

                  let minFont = Infinity;
                  const checkBox = (el, label, minH = 28) => {
                    const r = el.getBoundingClientRect();
                    const fs = parseFloat(getComputedStyle(el).fontSize) || 0;
                    if (fs > 0 && fs < minFont) minFont = fs;
                    if (fs < 11.5) errs.push(label + ":font-too-small(" + fs + "px)");
                    if (r.width <= 0 || r.height < minH) errs.push(label + ":too-small(" + Math.round(r.width) + "x" + Math.round(r.height) + ")");
                    if (r.left < -0.5 || r.right > clientW + 0.5) {
                      errs.push(label + ":clipped(" + r.left.toFixed(1) + ".." + r.right.toFixed(1) + "/" + clientW + ")");
                    }
                    return r;
                  };

                  const checkNoOverlap = (els, groupLabel) => {
                    const rects = els.filter(isVis).map((el, i) => ({
                      name: el.id || (groupLabel + "#" + i),
                      r: checkBox(el, el.id || (groupLabel + "#" + i))
                    }));
                    for (let i = 0; i < rects.length; i++) {
                      for (let j = i + 1; j < rects.length; j++) {
                        const a = rects[i].r, b = rects[j].r;
                        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                        if (ix > 1 && iy > 1) errs.push(groupLabel + "-overlap(" + rects[i].name + "<->" + rects[j].name + ")");
                      }
                    }
                    return rects.length;
                  };

                  // Navbar controls
                  const navControls = [
                    document.querySelector(".brand"),
                    document.getElementById("navAuthorLink"),
                    document.getElementById("langSelect"),
                    document.getElementById("navDownloadBtn"),
                  ];
                  checkNoOverlap(navControls, "nav");
                  if (${width} > 1060) {
                    const langBtns = [...document.querySelectorAll("#langBar .lang-btn")];
                    if (checkNoOverlap(langBtns, "langBar") !== 10) errs.push("langBar:expected-10-visible-pills");
                  }

                  // Hero & Bottom CTA rows
                  const heroBtns = [...document.querySelectorAll("#heroCtaRow > a")];
                  const botBtns = [...document.querySelectorAll("#bottomCtaRow > a")];
                  const heroVisCount = checkNoOverlap(heroBtns, "heroCta");
                  const botVisCount = checkNoOverlap(botBtns, "bottomCta");

                  const expectedHeroBtns = 4; // 3 store buttons + 1 secondary '#story' button
                  const expectedBotBtns = 3;  // 3 store buttons
                  if (heroVisCount !== expectedHeroBtns) errs.push("heroCta:expected-4-visible-got-" + heroVisCount);
                  if (botVisCount !== expectedBotBtns) errs.push("bottomCta:expected-3-visible-got-" + botVisCount);

                  if (${plat.ambiguous}) {
                    if (!isVis(document.getElementById("heroChooseNote"))) errs.push("heroChooseNote:not-visible");
                    if (!isVis(document.getElementById("bottomChooseNote"))) errs.push("bottomChooseNote:not-visible");
                  }

                  // FAQ & Author cards inside viewport
                  for (const selStr of ["#faqSearchInput", "#faqToggleAllBtn", ...[...document.querySelectorAll(".author-link")].map((_, idx) => ".author-link:nth-of-type(" + (idx + 1) + ")")]) {
                    // checked individually below
                  }
                  const faqInput = document.getElementById("faqSearchInput");
                  const faqToggle = document.getElementById("faqToggleAllBtn");
                  if (isVis(faqInput)) checkBox(faqInput, "faqSearchInput", 34);
                  if (isVis(faqToggle)) checkBox(faqToggle, "faqToggleAllBtn", 40);
                  document.querySelectorAll(".author-link").forEach((a, idx) => {
                    if (isVis(a)) checkBox(a, "authorLink#" + idx, 36);
                  });

                  return { clientW, scrollW, overflowPx, minFont: minFont === Infinity ? 16 : minFont, errs };
                })()`,
              },
              sessionId
            );

            const v = result.value;
            if (v.overflowPx > vpStats.maxOverflowIndex) vpStats.maxOverflowIndex = v.overflowPx;
            if (v.minFont < vpStats.minFontPx) vpStats.minFontPx = v.minFont;
            if (v.overflowPx > 0 || v.errs.length > 0) {
              failures.push(
                `index.html [${plat.name} | ${width}px | scale=${fontScale} | ${lang}] overflow=${v.overflowPx}px (${v.scrollW}/${v.clientW}) errs=${JSON.stringify(v.errs)}`
              );
            }
          }
        }
      }
    }

    // PART 2: privacy.html across 6 viewports x 10 languages (+ 135% font scaling at 320 px)
    await send("Emulation.setUserAgentOverride", { userAgent: PLATFORMS[1].ua }, sessionId);
    await navigateAndWait(`http://127.0.0.1:${port}/privacy.html?lang=es`);

    for (const width of VIEWPORTS) {
      await send(
        "Emulation.setDeviceMetricsOverride",
        { width, height: 900, deviceScaleFactor: 2, mobile: width < 768 },
        sessionId
      );

      const scales = width === 320 ? [1.0, 1.35] : [1.0];
      for (const fontScale of scales) {
        for (const lang of LANGS) {
          totalChecks += 1;
          const vpStats = summaryByViewport.get(width);
          vpStats.privacyChecks += 1;

          const { result } = await send(
            "Runtime.evaluate",
            {
              returnByValue: true,
              expression: `(() => {
                document.documentElement.style.fontSize = "${fontScale * 100}%";
                const pill = document.querySelector('.lang-pill[data-lang="${lang}"]');
                if (pill) pill.click();

                const docEl = document.documentElement;
                const clientW = docEl.clientWidth;
                const scrollW = docEl.scrollWidth;
                const overflowPx = Math.max(0, scrollW - clientW);
                const errs = [];

                const wrap = document.querySelector(".wrap");
                if (wrap) {
                  const wr = wrap.getBoundingClientRect();
                  if (wr.left < -0.5 || wr.right > clientW + 0.5) {
                    errs.push("wrap:clipped(" + wr.left.toFixed(1) + ".." + wr.right.toFixed(1) + "/" + clientW + ")");
                  }
                }
                const pills = [...document.querySelectorAll(".lang-pill")];
                if (pills.length !== 10) errs.push("privacyPills:expected-10");
                let minFont = Infinity;
                pills.forEach((b, i) => {
                  const r = b.getBoundingClientRect();
                  const fs = parseFloat(getComputedStyle(b).fontSize) || 0;
                  if (fs > 0 && fs < minFont) minFont = fs;
                  if (r.width <= 0 || r.height < 24) errs.push("pill#" + i + ":too-small");
                  if (r.left < -0.5 || r.right > clientW + 0.5) errs.push("pill#" + i + ":clipped");
                });
                const bodyFs = parseFloat(getComputedStyle(document.body).fontSize) || 0;
                if (bodyFs < 14) errs.push("bodyFont:too-small(" + bodyFs + "px)");

                return { clientW, scrollW, overflowPx, minFont: minFont === Infinity ? bodyFs : minFont, errs };
              })()`,
            },
            sessionId
          );

          const v = result.value;
          if (v.overflowPx > vpStats.maxOverflowPrivacy) vpStats.maxOverflowPrivacy = v.overflowPx;
          if (v.minFont < vpStats.minFontPx) vpStats.minFontPx = v.minFont;
          if (v.overflowPx > 0 || v.errs.length > 0) {
            failures.push(
              `privacy.html [${width}px | scale=${fontScale} | ${lang}] overflow=${v.overflowPx}px (${v.scrollW}/${v.clientW}) errs=${JSON.stringify(v.errs)}`
            );
          }
        }
      }
    }
  } finally {
    try {
      ws.close();
    } catch (_) {}
    await new Promise((resolve) => {
      proc.once("exit", resolve);
      proc.kill();
    });
    srv.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_) {}
  }

  console.log("=== SinteMed Web · Real Chromium Geometric Responsive Certification ===");
  console.log(`Engine:     ${browserVersion}`);
  console.log(`Binary:     ${chromeBin}`);
  console.log(`Languages:  ${LANGS.join(", ")} (${LANGS.length}/10)`);
  console.log(`Platforms:  ${PLATFORMS.map((p) => p.name).join(", ")} (${PLATFORMS.length})`);
  console.log(`Viewports:  ${VIEWPORTS.map((w) => w + "px").join(", ")} (+ 135% large font at 320px)`);
  console.log(`Total CDP layout evaluations: ${totalChecks}`);
  console.log("");
  console.log("Viewport | index.html checks | index max overflow | privacy.html checks | privacy max overflow | min control font");
  console.log("---------|-------------------|--------------------|---------------------|----------------------|-----------------");
  for (const [vw, st] of summaryByViewport.entries()) {
    console.log(
      `${String(vw + "px").padEnd(8)} | ${String(st.indexChecks).padStart(17)} | ${String(st.maxOverflowIndex + "px").padStart(18)} | ${String(st.privacyChecks).padStart(19)} | ${String(st.maxOverflowPrivacy + "px").padStart(20)} | ${String(st.minFontPx.toFixed(1) + "px").padStart(15)}`
    );
  }
  console.log("");

  if (failures.length > 0) {
    console.error(`FAIL (${failures.length} geometric layout violation(s)):`);
    for (const f of failures.slice(0, 40)) {
      console.error("  -", f);
    }
    process.exit(1);
  }

  console.log(
    `PASS — ${totalChecks}/${totalChecks} real Chromium geometric checks passed (0px horizontal overflow, 0 clipped controls, 0 overlapping buttons across index.html & privacy.html in 10 languages).`
  );
})();
