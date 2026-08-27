/* debug-cond.mjs — หา DNR condition ที่จับ WS upgrade ได้จริง */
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

  const out = await sw.evaluate(async () => {
    const EDGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
    const matches = [];
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      matches.push(info.rule.ruleId + ":" + info.request.type);
    });
    const mk = (id, condition) => ({
      id, priority: 10 + id,
      action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: EDGE_UA }] },
      condition,
    });
    const rules = [
      mk(101, { urlFilter: "||speech.platform.bing.com/", resourceTypes: ["websocket"] }),
      mk(102, { requestDomains: ["speech.platform.bing.com"], resourceTypes: ["websocket"] }),
      mk(103, { urlFilter: "speech.platform.bing.com", resourceTypes: ["websocket"] }),
    ];
    const bad = [];
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [101, 102, 103], addRules: rules });
    await new Promise((r) => setTimeout(r, 300));

    const secs = Math.floor(Date.now() / 1000) + 11644473600;
    const ticks = String(BigInt(secs - (secs % 300)) * 10000000n);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticks + "6A5AA1D4EAFF4E9FB37E23D68491D6F4"));
    const gec = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=abc123abc123`;
    const wsResult = await new Promise((res) => {
      const ws = new WebSocket(url);
      ws.onopen = () => { ws.close(); res("open ✓"); };
      ws.onerror = () => res("ws error");
      ws.onclose = (e) => res("close code=" + e.code);
      setTimeout(() => res("timeout"), 8000);
    });
    // เก็บ runtime errors ของ updateDynamicRules ผ่าน bad list ไม่ได้ — ใช้ try
    return { wsResult, matches };
  });
  console.log(JSON.stringify(out, null, 2));
  // ล้าง dynamic rules ก่อนออก
  const csw = sw;
  await csw.evaluate(async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [101, 102, 103, 104] });
  });
} catch (e) {
  console.error("ERR:", e.message);
} finally {
  await browser.close();
}
