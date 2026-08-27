/* test-e2e-mock.mjs — E2E เต็มวงจร โดย mock เฉพาะ timedtext
 * (browser อัตโนมัติถูก YT บอทเช็คปฏิเสธ timedtext แม้ยิงจาก player ของมันเอง — 200 body เปล่า)
 * ส่วนอื่นทุกอย่างจริง: gtx แปลใน SW, TTS ฟรีใน SW, scheduler, ducking, pill
 * mock: URL มี tlang (ขั้น 1-2) → 403 บังคับตกขั้น 3 = ซับอังกฤษ + แปล gtx เอง
 */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs";
const SETTINGS = { lang: "th", voice: "th-TH-PremwadeeNeural", duck: true, duckVolume: 0.15, showText: true };

const LINES = [
  "Hello everyone, today we are going to talk about water",
  "The human body is mostly made of water",
  "What would happen if you stopped drinking water entirely",
  "On the first day you would feel increasingly thirsty",
  "Your urine would start to become noticeably darker",
  "Your kidneys would work harder to retain every drop",
  "Your brain would send alarm signals to find water",
  "Even mild dehydration reduces your concentration",
  "Your skin would begin to look dry and dull",
  "Controlling your body temperature gets much harder",
  "Eventually your blood thickens and your heart strains",
  "Your circulation begins to fail at its job",
  "This is why you must drink enough water every day",
  "Thank you for watching, see you next time",
];

const xml =
  "<transcript>" +
  LINES.map((t, i) => `<text start="${(i * 8 + 1).toFixed(1)}" dur="5.5">${t}</text>`).join("") +
  "</transcript>";

const log = (...a) => console.log(...a);
const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
    "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-size=1280,860"],
});

try {
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const t = browser.targets().find((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    if (t) sw = await t.worker();
    if (!sw) await sleep(500);
  }
  if (!sw) throw new Error("ไม่เจอ service worker");

  const page = (await browser.pages())[0];
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(7000);

  const playing = await page.evaluate(() => {
    const v = document.querySelector("video");
    return { paused: v ? v.paused : null, t: v ? v.currentTime : -1 };
  });
  log(`· เครื่องเล่น: ${JSON.stringify(playing)}`);
  if (playing.paused) {
    await page.keyboard.press("k").catch(() => {});
    await page.click("video").catch(() => {});
    await sleep(1500);
  }

  // mock เฉพาะ timedtext — อย่างอื่นผ่านจริง
  await page.setRequestInterception(true);
  let mockedSub = 0, blockedTlang = 0;
  page.on("request", (req) => {
    const u = req.url();
    if (u.includes("/api/timedtext")) {
      if (u.includes("tlang=")) { blockedTlang++; req.respond({ status: 403, body: "" }); } // บังคับตกขั้น 3
      else { mockedSub++; req.respond({ status: 200, contentType: "text/xml; charset=utf-8", body: xml }); }
    } else {
      req.continue();
    }
  });

  const started = await sw.evaluate(async (settings) => {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
    try { return await chrome.tabs.sendMessage(tabs[0].id, { type: "DUB_START", settings }); }
    catch (e) { return { ok: false, error: String(e.message || e) }; }
  }, SETTINGS);
  log(`· DUB_START → ${JSON.stringify(started)}`);

  let sawSpeaking = 0, sawThai = false, lastPill = "", sawReady = 0, spokeBeforeFull = false, doneFull = false;
  for (let i = 0; i < 75; i++) {
    await sleep(2000);
    const st = await sw.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
      try { return await chrome.tabs.sendMessage(tabs[0].id, { type: "DUB_STATUS" }); }
      catch { return null; }
    }).catch(() => null);
    const pill = await page.evaluate(() => {
      const p = document.querySelector("#dub-pill");
      return p ? { mode: p.dataset.mode, text: (p.textContent || "").trim().slice(0, 70) } : null;
    }).catch(() => null);
    if (st && st.cueCount && st.readyCount === st.cueCount) doneFull = true;
    if (st && st.readyCount > 0) sawReady = st.readyCount;
    if (pill) {
      lastPill = `[${pill.mode}] ${pill.text}`;
      if (pill.mode === "speaking") {
        sawSpeaking++;
        if (!doneFull) spokeBeforeFull = true; // flow ใหม่ห้ามเกิด — ต้องแปลครบก่อนพูด
      }
      if (/[ก-๙]/.test(pill.text || "")) sawThai = true;
    }
    if (i % 3 === 0)
      log(`  t=${(i + 1) * 2}s status=${st ? `${st.status}${st.progress ? " " + st.progress : ""} · ready ${st.readyCount}/${st.cueCount}` : "?"} pill=${lastPill}`);
    if (sawSpeaking >= 4) break;
  }

  await page.screenshot({ path: new URL("./shot-e2e-mock.png", import.meta.url).pathname.replace(/^\//, "") });
  const ok = sawSpeaking >= 2 && sawThai && !spokeBeforeFull;
  log(`\nmock: ตอบซับอังกฤษ ${mockedSub} ครั้ง, บล็อก tlang ${blockedTlang} ครั้ง (บังคกวนแปล gtx เอง), ซับพร้อมพากย์ ${sawReady} ท่อน`);
  log(`${ok ? "✓ ผ่าน" : "✗ ไม่ผ่าน"}: speaking ${sawSpeaking} ครั้ง, ไทยบน pill: ${sawThai}, สุดท้าย: ${lastPill}`);
  process.exitCode = ok ? 0 : 1;
} catch (e) {
  console.error(`\n✗ FAIL: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
