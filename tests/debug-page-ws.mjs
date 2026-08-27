/* debug-page-ws.mjs — WS จาก context หน้าเว็บ (เหมือน content script) โดน DNR จับไหม + ผ่าน 403 ไหม */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, "--mute-audio"],
});
try {
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const t = browser.targets().find((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    if (t) sw = await t.worker();
    if (!sw) await sleep(500);
  }
  if (!sw) throw new Error("no SW");
  await sw.evaluate(() => {
    globalThis.__matches = [];
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      globalThis.__matches.push(info.rule.ruleId + ":" + info.request.type);
    });
  });

  const page = (await browser.pages())[0];
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.goto("https://www.youtube.com", { waitUntil: "domcontentloaded", timeout: 60000 });

  const wsResult = await page.evaluate(async () => {
    const secs = Math.floor(Date.now() / 1000) + 11644473600;
    const ticks = String(BigInt(secs - (secs % 300)) * 10000000n);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticks + "6A5AA1D4EAFF4E9FB37E23D68491D6F4"));
    const gec = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=abc123abc123`;
    return new Promise((res) => {
      const ws = new WebSocket(url);
      ws.onopen = () => { ws.close(); res("open ✓ (DNR+UA ผ่าน)"); };
      ws.onerror = () => res("ws error");
      ws.onclose = (e) => res("close code=" + e.code);
      setTimeout(() => res("timeout"), 8000);
    });
  });
  const matches = await sw.evaluate(() => globalThis.__matches);
  console.log("WS จากหน้าเว็บ:", wsResult);
  console.log("rule matches:", JSON.stringify(matches));
} catch (e) {
  console.error("ERR:", e.message);
} finally {
  await browser.close();
}
