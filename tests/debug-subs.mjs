/* debug-subs.mjs — ดู URL timedtext ที่ YouTube ยิงเอง มี param อะไร แล้วลอง fetch ตามดู */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs";

const browser = await puppeteer.launch({
  headless: false,
  defaultViewport: null,
  args: [
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--window-size=1280,860",
  ],
});

try {
  const page = (await browser.pages())[0];
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.evaluateOnNewDocument(() => {
    window.__ttUrls = [];
    const push = (u) => { if (typeof u === "string" && u.includes("timedtext")) window.__ttUrls.push(u); };
    const xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u, ...r) { push(String(u)); return xo.call(this, m, u, ...r); };
    const of_ = window.fetch;
    window.fetch = function (i, ...r) { push(typeof i === "string" ? i : (i && i.url) || ""); return of_.call(this, i, ...r); };
  });
  await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(8000);

  // เปิด CC จริงๆ หนึ่งครั้ง (ให้ YT ยิง timedtext ของมันเอง)
  const clicked = await page.evaluate(() => {
    const b = document.querySelector(".ytp-subtitles-button");
    if (!b) return false;
    if (b.getAttribute("aria-pressed") === "false") b.click();
    return true;
  });
  console.log("กด CC:", clicked);
  await sleep(10000);

  const urls = await page.evaluate(() => window.__ttUrls);
  console.log(`\nURL timedtext ที่ YT ยิงเอง: ${urls.length} รายการ`);
  const seen = new Set();
  for (const u of urls) {
    try {
      const p = new URL(u, "https://www.youtube.com");
      const keys = [...p.searchParams.keys()];
      const k = p.searchParams.get("lang") + p.searchParams.get("v") + p.searchParams.get("tlang");
      if (seen.has(k)) continue;
      seen.add(k);
      console.log(`  lang=${p.searchParams.get("lang")} tlang=${p.searchParams.get("tlang")} fmt=${p.searchParams.get("fmt")}`);
      console.log(`  params: ${keys.join(",")}`);
      console.log(`  pot=${(p.searchParams.get("pot") || "").slice(0, 24)}… potc=${(p.searchParams.get("potc") || "").slice(0, 24)}…`);
    } catch (e) { console.log("  (แปลก)", u.slice(0, 100)); }
  }

  // ดึง baseUrl แล้วลอง fetch เองเทียบกัน
  const trial = await page.evaluate(async () => {
    const html = document.documentElement.innerHTML;
    const m = html.match(/\{"captionTracks":(\[.*?\]),/);
    if (!m) return { error: "no captionTracks" };
    const tracks = JSON.parse(m[1]);
    const en = tracks.find((t) => t.languageCode === "en") || tracks[0];
    const base = en.baseUrl;
    const tries = {};
    const grab = async (label, url) => {
      try {
        const r = await fetch(url, { credentials: "include" });
        const t = await r.text();
        tries[label] = `HTTP ${r.status} ${t.length}B ${t.slice(0, 60).replace(/\n/g, " ")}`;
      } catch (e) { tries[label] = "ERR " + String(e); }
    };
    await grab("เปล่า", base);
    await grab("+c=WEB", base + "&c=WEB");
    await grab("+tlang=th", base + "&tlang=th&c=WEB");
    const potU = (window.__ttUrls || []).find((u) => new URL(u, location.origin).searchParams.get("pot"));
    if (potU) {
      const pot = new URL(potU, location.origin).searchParams.get("pot");
      await grab("+tlang=th+pot", base + "&tlang=th&c=WEB&pot=" + encodeURIComponent(pot));
      await grab("+pot", base + "&c=WEB&pot=" + encodeURIComponent(pot));
    } else {
      tries["+pot"] = "ไม่มี pot ให้ยืม";
    }
    return tries;
  });
  console.log("\nลอง fetch เอง:", JSON.stringify(trial, null, 2));
} catch (e) {
  console.error("FAIL:", e.message);
} finally {
  await browser.close();
}
