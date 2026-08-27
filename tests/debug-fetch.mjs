/* debug-fetch.mjs — DNR จับ fetch(xmlhttprequest) จาก SW ไหม vs websocket */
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
    const matches = [];
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      matches.push(info.rule.ruleId + ":" + info.request.type);
    });
    // rule 201: จับทุก resourceType ไป bing.com
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [201, 202],
      addRules: [
        {
          id: 201, priority: 10,
          action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0" }] },
          condition: { requestDomains: ["speech.platform.bing.com"], resourceTypes: ["xmlhttprequest", "websocket", "other"] },
        },
        {
          id: 202, priority: 11,
          action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: "test-dnr-fetch" }] },
          condition: { requestDomains: ["httpbin.org"], resourceTypes: ["xmlhttprequest", "websocket", "other"] },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 300));

    // fetch ไป httpbin — ถ้า DNR จับ request จาก SW เราจะเห็น UA=test-dnr-fetch
    let ua = null;
    try { const r = await fetch("https://httpbin.org/user-agent"); ua = (await r.json())["user-agent"]; } catch (e) { ua = "fail " + e.message; }
    return { ua, matches };
  });
  console.log(JSON.stringify(out, null, 2));
  await sw.evaluate(async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [201, 202] });
  });
} catch (e) {
  console.error("ERR:", e.message);
} finally {
  await browser.close();
}
