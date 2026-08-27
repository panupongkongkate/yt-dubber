/* test-browser.mjs — E2E: โหลด extension จริงใน Chrome → เปิด TED-Ed → สั่ง DUB_START → ดูผล
 * รัน: node test-browser.mjs
 */

import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs"; // TED-Ed 5 นาที ซับ en manual
const SETTINGS = { lang: "th", voice: "th-TH-PremwadeeNeural", duck: true, duckVolume: 0.15, showText: true };

const log = (...a) => console.log(...a);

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
  /* ---------- หา service worker ของ extension ---------- */
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const t = browser.targets().find((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
    if (t) sw = await t.worker();
    if (!sw) await sleep(500);
  }
  if (!sw) throw new Error("ไม่เจอ service worker — extension โหลดไม่ขึ้น");
  log("✓ extension โหลดแล้ว (service worker ขึ้น)");

  /* ---------- 0) TTS ตรงใน SW: แก้ข้อสงสัย 403 จาก node ---------- */
  const tts = await sw.evaluate(async (s) => {
    const r = await ttsSpeak("ทดสอบเสียงพากย์ภาษาไทย", s.voice, 0);
    return { success: r.success, bytes: r.success ? atob(r.base64).length : 0, error: r.error || "" };
  }, SETTINGS);
  if (!tts.success) throw new Error(`TTS ใน browser ก็พัง: ${tts.error}`);
  log(`✓ TTS ใน browser จริงได้ mp3 ${tts.bytes.toLocaleString()} ไบต์`);

  /* ---------- เปิดวิดีโอ ---------- */
  const page = (await browser.pages())[0];
  page.on("console", (m) => { if (m.type() === "error") log("  [page]", m.text().slice(0, 160)); });
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(7000); // รอเครื่องเล่นตั้งตัว + โฆษณาถ้ามี

  const playing = await page.evaluate(() => {
    const v = document.querySelector("video");
    return { has: !!v, paused: v ? v.paused : null, t: v ? v.currentTime : -1, dur: v ? v.duration : -1 };
  });
  log(`· เครื่องเล่น: ${JSON.stringify(playing)}`);
  if (playing.paused) {
    await page.keyboard.press("k").catch(() => {});
    await page.click("video").catch(() => {});
    await sleep(1500);
  }

  /* ---------- สั่งเริ่มพากย์ (เหมือน popup ส่ง DUB_START) ---------- */
  const started = await sw.evaluate(async (settings) => {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
    if (!tabs.length) return { ok: false, error: "ไม่เจอ tab YouTube" };
    try {
      return await chrome.tabs.sendMessage(tabs[0].id, { type: "DUB_START", settings });
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  }, SETTINGS);
  log(`· DUB_START → ${JSON.stringify(started)}`);

  /* ---------- มอนิเตอร์ 70 วิ ---------- */
  let sawSpeaking = 0;
  let sawThai = false;
  for (let i = 0; i < 35; i++) {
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
    if (i % 3 === 0 || (pill && pill.mode === "speaking"))
      log(`  t=${(i + 1) * 2}s  status=${st ? st.status : "?"} ซับ ${st ? st.readyCount : "?"}/${st ? st.cueCount : "?"}  pill=${pill ? `[${pill.mode}] ${pill.text}` : "ยังไม่มี"}`);
    if (pill) {
      if (pill.mode === "speaking") sawSpeaking++;
      if (/[฀-๿]/.test(pill.text || "")) sawThai = true;
    }
    if (sawSpeaking >= 4) break;
  }

  await page.screenshot({ path: new URL("./shot-e2e.png", import.meta.url).pathname.replace(/^\//, ""), });

  /* ---------- สรุป ---------- */
  const ok = sawSpeaking >= 2;
  log(`\n${ok ? "✓ ผ่าน" : "✗ ไม่ผ่าน"}: เห็นโหมด speaking ${sawSpeaking} ครั้ง, ข้อความไทยบน pill: ${sawThai}`);
  process.exitCode = ok ? 0 : 1;
} catch (e) {
  console.error(`\n✗ FAIL: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
