/* debug-subs3.mjs — YT ยิง timedtext เองแล้วได้ body ไหม + แบบไม่มี --enable-automation */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs";

async function run(label, launchOpts) {
  const browser = await puppeteer.launch({
    headless: false, defaultViewport: null,
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
      "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-size=1280,860"],
    ...launchOpts,
  });
  try {
    const page = (await browser.pages())[0];
    await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
    await page.evaluateOnNewDocument(() => {
      window.__tt = [];
      const xo = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, u, ...r) {
        if (typeof u === "string" && u.includes("/api/timedtext")) {
          this.addEventListener("load", () =>
            window.__tt.push({ url: u, status: this.status, len: (this.response || "").length }));
        }
        return xo.call(this, m, u, ...r);
      };
    });
    await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
    await sleep(8000);
    const wd = await page.evaluate(() => navigator.webdriver);
    await page.evaluate(() => {
      const b = document.querySelector(".ytp-subtitles-button");
      if (b && b.getAttribute("aria-pressed") === "false") b.click();
    });
    await sleep(10000);
    const tt = await page.evaluate(() => window.__tt);
    console.log(`\n[${label}] webdriver=${wd} timedtext ของ YT: ${JSON.stringify(tt.map(t => ({ status: t.status, len: t.len })))}`);
    // ถ้า YT ได้ body → ยืม URL ล่าสุดมาลอง +tlang=th
    if (tt.length && tt[tt.length - 1].len > 0) {
      const borrow = await page.evaluate(async (u) => {
        const abs = new URL(u, location.origin);
        abs.searchParams.set("tlang", "th");
        const r = await fetch(abs.href, { credentials: "include" });
        const t = await r.text();
        return `ยืม URL+tlang=th: HTTP ${r.status} ${t.length}B ${t.slice(0, 80)}`;
      }, tt[tt.length - 1].url);
      console.log(`  ${borrow}`);
    }
  } catch (e) {
    console.error(`[${label}] FAIL:`, e.message);
  } finally {
    await browser.close();
  }
}

await run("ปกติ (มี enable-automation)", {});
await run("ตัด enable-automation", { ignoreDefaultArgs: ["--enable-automation"] });
