/* debug-subs2.mjs — ยืม URL timedtext เต็มของ YT แล้วดัดแปลงทีละอย่าง */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs";

const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
    "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-size=1280,860"],
});

try {
  const page = (await browser.pages())[0];
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.evaluateOnNewDocument(() => {
    window.__ttUrls = [];
    const push = (u) => { if (typeof u === "string" && u.includes("/api/timedtext")) window.__ttUrls.push(u); };
    const xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u, ...r) { push(String(u)); return xo.call(this, m, u, ...r); };
    const of_ = window.fetch;
    window.fetch = function (i, ...r) { push(typeof i === "string" ? i : (i && i.url) || ""); return of_.call(this, i, ...r); };
  });
  await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(8000);
  await page.evaluate(() => {
    const b = document.querySelector(".ytp-subtitles-button");
    if (b && b.getAttribute("aria-pressed") === "false") b.click();
  });
  await sleep(10000);

  const out = await page.evaluate(async () => {
    const urls = window.__ttUrls || [];
    if (!urls.length) return { error: "ไม่ได้ URL จริง" };
    const full = urls[urls.length - 1]; // อันล่าสุด
    const abs = new URL(full, location.origin);
    const tries = {};
    const grab = async (label, url) => {
      try {
        const r = await fetch(url, { credentials: "include" });
        const t = await r.text();
        tries[label] = `HTTP ${r.status} ${t.length}B ${t.slice(0, 80).replace(/\s+/g, " ")}`;
      } catch (e) { tries[label] = "ERR " + String(e); }
    };
    await grab("URL จริงตามที่ยิง", abs.href);
    const v1 = new URL(abs.href); v1.searchParams.set("tlang", "th");
    await grab("+tlang=th (fmt=json3)", v1.href);
    const v2 = new URL(abs.href); v2.searchParams.set("tlang", "th"); v2.searchParams.set("fmt", "srv1");
    await grab("+tlang=th fmt=srv1", v2.href);
    const v3 = new URL(abs.href); v3.searchParams.delete("fmt");
    await grab("ลบ fmt (default xml)", v3.href);
    const v4 = new URL(abs.href); v4.searchParams.delete("fmt"); v4.searchParams.set("tlang", "th");
    await grab("ลบ fmt +tlang=th", v4.href);
    return { tries, sparams: abs.searchParams.get("sparams") };
  });
  console.log("ผล:", JSON.stringify(out, null, 2));
} catch (e) {
  console.error("FAIL:", e.message);
} finally {
  await browser.close();
}
