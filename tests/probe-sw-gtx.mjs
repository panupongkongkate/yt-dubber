/* probe-sw-gtx.mjs — ยิง gtx จาก service worker ของ extension ตรง ๆ
 * เพื่อดูว่า Chrome (fingerprint จริง) โดน 429 หรือเปล่า ต่างจาก node ยังไง */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const LINES = [
  "Hello everyone, today we are going to talk about water",
  "The human body is mostly made of water",
  "What would happen if you stopped drinking water entirely",
  "On the first day you would feel increasingly thirsty",
];

const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, "--window-size=900,600"],
});
try {
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const t = browser.targets().find((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    if (t) sw = await t.worker();
    if (!sw) await sleep(500);
  }
  if (!sw) throw new Error("ไม่เจอ service worker");
  // ปลุก SW ด้วยเปิดแท็บเปล่า (บางที SW ถูกล้างระหว่างรอ)
  await browser.pages();

  for (let i = 0; i < 5; i++) {
    const out = await sw.evaluate(async (q) => {
      const url = new URL("https://translate.google.com/translate_a/single");
      url.search = new URLSearchParams({ client: "gtx", sl: "en", tl: "th", dt: "t" }).toString();
      try {
        const res = await fetch(url, {
          method: "POST",
          credentials: "omit",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
          body: new URLSearchParams({ q }),
        });
        return { status: res.status };
      } catch (e) {
        return { err: String(e && e.message || e) };
      }
    }, LINES.join("\n"));
    console.log(i + 1, JSON.stringify(out));
    await sleep(3000);
  }
} finally {
  await browser.close();
}
