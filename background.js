/* background.js — service worker
 * หน้าที่: (1) แปลข้อความผ่าน Google Translate endpoint ฟรี พร้อมระบบกันโดนแบน
 *          (2) สังเคราะห์เสียงพากย์ผ่าน Google translate_tts คืนเป็น base64 mp3
 */

/* ================= ค่าคงที่ ================= */

const GOOGLE_TTS_ENDPOINT = "https://translate.google.com/translate_a/single";

/* ================= แปลภาษา (Google gtx) ================= */

let rateLimitedUntil = 0;      // หยุดยิงถึงเมื่อไหร่ (ms epoch)
let translateQueue = Promise.resolve();

const is429 = (e) => typeof e === "object" && e !== null && "status" in e && e.status === 429;

async function fetchVideoCurrentTime(tabId) {
  // ถาม content script ว่าวิดีโอเล่นถึงไหนแล้ว — ประโยคที่เลยะไปแล้วไม่ต้องแปล (ประหยัดโควต้า)
  if (tabId === undefined) return null;
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: "GET_VIDEO_CURRENT_TIME" });
    return typeof r === "number" ? r : null;
  } catch {
    return null;
  }
}

async function googleTranslateOnce(text, to, from) {
  const url = new URL(GOOGLE_TTS_ENDPOINT);
  url.search = new URLSearchParams({ client: "gtx", sl: from, tl: to, dt: "t" }).toString();
  const res = await fetch(url, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: new URLSearchParams({ q: text }),
  });
  if (!res.ok) throw Object.assign(new Error(res.statusText), { status: res.status });
  const data = await res.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error("bad google translate response");
  return data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "")).join("");
}

function translateOneBatch(texts, to, from, tabId, endTime) {
  // คิวแบบเรียงกันทีละชุด กันยิงถี่เกิน (chain ต่อจากงานก่อนหน้าเสมอ)
  const run = translateQueue.then(async () => {
    // ถ้าวิดีโอเลยะช่วงซับนี้ไปแล้ว ข้ามเลย
    if (endTime !== undefined) {
      const now = await fetchVideoCurrentTime(tabId);
      if (now !== null && now > endTime) return undefined;
    }
    return googleTranslateOnce(texts.join("\n"), to, from);
  });
  // ตัวแปรคิวกลืน error เพื่อให้งานถัดไปยังรันต่อ (ตัวเรียกเอา error จาก run ตรงๆ)
  translateQueue = run.catch(() => {});
  return run;
}

async function translateTexts(payload, tabId) {
  const { texts, to, from = "auto", endTime } = payload;
  if (!Array.isArray(texts) || texts.length === 0) return { success: true, texts: [] };
  if (Date.now() < rateLimitedUntil) return { success: false, rateLimited: true };
  try {
    let out;
    if (texts.length === 1) {
      out = await translateOneBatch(texts, to, from, tabId, endTime);
    } else {
      out = await translateOneBatch(texts, to, from, tabId, endTime);
      if (typeof out === "string") out = out.split("\n");
      // จำนวนบรรทัดไม่ตรงกับที่ส่งไป → คืนต้นฉบับกันหลุดลำดับ
      if (Array.isArray(out) && out.length !== texts.length) return { success: true, texts };
    }
    if (out === undefined) return { success: false, skipped: true };
    const arr = Array.isArray(out) ? out : [out];
    return { success: true, texts: arr.map((t, i) => (typeof t === "string" && t.trim() ? t.trim() : texts[i])) };
  } catch (e) {
    if (is429(e)) {
      rateLimitedUntil = Date.now() + 60_000;
      return { success: false, rateLimited: true };
    }
    return { success: false, error: String(e && e.message || e) };
  }
}

/* ================= TTS ฟรี (Google translate_tts) =================
 * ใช้ endpoint เดียวกับปุ่มลำโพงบน translate.google.com (client=tw-ob) — GET ธรรมดา ไม่บังคับ header พิเศษ
 * (ก่อนหน้านี้ใช้ Edge TTS websocket แต่ server บังคับ User-Agent มี "Edg/" ซึ่งแก้จาก extension ไม่ได้เลย)
 * ข้อจำกัด: ข้อความต่อ request ได้ ~200 ตัวอักษร → ยาวก็ตัดเป็นท่อน แล้วต่อ mp3 เข้าด้วยกัน
 */

const GTTS = {
  ENDPOINT: "https://translate.google.com/translate_tts",
  MAX_LEN: 190,
};

// ชื่อเสียงแบบเดิม (th-TH-PremwadeeNeural) → รหัสภาษาที่ translate_tts ใช้ (th)
function voiceToLang(voice) {
  const m = /^([a-z]{2,3})-/i.exec(voice || "");
  return m ? m[1].toLowerCase() : "th";
}

function splitChunks(text) {
  const out = [];
  let rest = text.trim();
  while (rest.length > GTTS.MAX_LEN) {
    let cut = rest.lastIndexOf(" ", GTTS.MAX_LEN);
    if (cut < GTTS.MAX_LEN * 0.5) cut = GTTS.MAX_LEN;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function fetchTtsChunk(text, lang, speed) {
  const url = new URL(GTTS.ENDPOINT);
  url.search = new URLSearchParams({
    ie: "UTF-8",
    q: text,
    tl: lang,
    client: "tw-ob",
    ttsspeed: speed,
  }).toString();
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw Object.assign(new Error(`tts http ${res.status}`), { status: res.status });
  return new Uint8Array(await res.arrayBuffer());
}

function concatBuffers(list) {
  let total = 0;
  for (const c of list) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of list) { out.set(c, off); off += c.length; }
  return out;
}

function bytesToBase64(bytes) {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

async function ttsSpeak(text, voice, ratePct = 0) {
  try {
    const lang = voiceToLang(voice);
    const speed = Math.min(1.5, Math.max(0.5, 1 + (ratePct || 0) / 100)).toFixed(2);
    const parts = splitChunks(text);
    const mp3s = [];
    for (const p of parts) mp3s.push(await fetchTtsChunk(p, lang, speed)); // ทีละท่อน กันยิงพร้อมกันโดนแบน
    const mp3 = concatBuffers(mp3s);
    if (mp3.length === 0) throw new Error("tts empty audio");
    return { success: true, base64: bytesToBase64(mp3), mimeType: "audio/mpeg" };
  } catch (e) {
    return { success: false, error: String(e && e.message || e) };
  }
}

/* ================= router ================= */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;
  switch (msg.type) {
    case "BG_TRANSLATE_TEXTS":
      translateTexts(msg, sender.tab && sender.tab.id).then(sendResponse);
      return true;
    case "BG_TTS": {
      const { text, voice, ratePct } = msg;
      if (!text || !text.trim()) { sendResponse({ success: false, error: "empty text" }); return true; }
      ttsSpeak(text, voice || "th-TH-PremwadeeNeural", ratePct || 0).then(sendResponse);
      return true;
    }
    default:
      return false;
  }
});
