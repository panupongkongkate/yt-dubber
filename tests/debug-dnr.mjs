/* debug-dnr.mjs — เช็คว่า DNR ruleset โหลด + rule ยิงมั้ย + WS ผ่านมั้ย */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
});
try {
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const t = browser.targets().find((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    if (t) sw = await t.worker();
    if (!sw) await sleep(500);
  }
  if (!sw) throw new Error("no SW");

  const info = await sw.evaluate(async () => {
    const enabled = await chrome.declarativeNetRequest.getEnabledRulesets();
    let avail = null;
    try { avail = await chrome.declarativeNetRequest.getAvailableStaticRules(); } catch (e) { avail = String(e.message); }
    return { enabled, avail };
  });
  console.log("rulesets:", JSON.stringify(info));

  // ดู error จริงของ WS
  const err = await sw.evaluate(async () => {
    const secs = Math.floor(Date.now() / 1000) + 11644473600;
    const ticks = String(BigInt(secs - (secs % 300)) * 10000000n);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticks + "6A5AA1D4EAFF4E9FB37E23D68491D6F4"));
    const gec = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=abc123abc123`;
    return new Promise((res) => {
      const ws = new WebSocket(url);
      ws.onopen = () => { ws.close(); res("open ✓ (DNR ใช้ได้)"); };
      ws.onerror = () => res("ws error (โดน 403 หรืออย่างอื่น)");
      ws.onclose = (e) => res("close code=" + e.code);
      setTimeout(() => res("timeout"), 8000);
    });
  });
  console.log("WS ใน SW:", err);

  // ถาม UA จริงของ SW ผ่าน echo service (httpbin อาจโดนบล็อก header echo ใช้ api)
  const ua = await sw.evaluate(async () => {
    try { const r = await fetch("https://httpbin.org/user-agent"); const j = await r.json(); return j["user-agent"]; }
    catch (e) { return "fetch fail: " + e.message; }
  });
  console.log("UA ที่ SW ส่ง (httpbin):", ua);
} finally {
  await browser.close();
}
