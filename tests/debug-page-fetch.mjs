/* debug-page-fetch.mjs — แยกตัวแปร: DNR+fetch จากหน้าเว็บ vs DNR+WS จากหน้าเว็บ */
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

  await sw.evaluate(async () => {
    globalThis.__matches = [];
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      globalThis.__matches.push(info.rule.ruleId + ":" + info.request.type);
    });
    // dynamic rules: fetch และ WS ไป httpbin / bing
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [301, 302],
      addRules: [
        {
          id: 301, priority: 10,
          action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: "test-dnr-page-fetch" }] },
          condition: { requestDomains: ["httpbin.org"], resourceTypes: ["xmlhttprequest"] },
        },
        {
          id: 302, priority: 10,
          action: { type: "allow" },
          condition: { requestDomains: ["speech.platform.bing.com"], resourceTypes: ["websocket"] },
        },
      ],
    });
  });

  const page = (await browser.pages())[0];
  await page.goto("https://www.youtube.com", { waitUntil: "domcontentloaded", timeout: 60000 });

  const ua = await page.evaluate(async () => {
    try { const r = await fetch("https://httpbin.org/user-agent"); return (await r.json())["user-agent"]; }
    catch (e) { return "fail " + e.message; }
  });
  const wsRes = await page.evaluate(async () => {
    return new Promise((res) => {
      const ws = new WebSocket("wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=x");
      ws.onopen = () => { ws.close(); res("open (แปลก — token หมดสภาพ)"); };
      ws.onerror = () => res("ws error (ปกติ — token ใช้ placeholder)");
      setTimeout(() => res("timeout"), 6000);
    });
  });
  const matches = await sw.evaluate(() => globalThis.__matches);
  await sw.evaluate(async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [301, 302] });
  });
  console.log("UA ผ่าน fetch จากหน้า:", ua);
  console.log("WS placeholder:", wsRes);
  console.log("matches:", JSON.stringify(matches));
} catch (e) {
  console.error("ERR:", e.message);
} finally {
  await browser.close();
}
