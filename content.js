/* content.js — ส่วนหลักของ extension (ISOLATED world)
 * flow: ดึงซับ YouTube → แปลให้ครบทั้งไฟล์ก่อน (ผ่าน background) → ค่อยเริ่มพากย์ด้วย TTS ฟรี
 * ซิงก์กับวิดีโอด้วย currentTime, เก็บเสียงต้นฉบับไว้เบาๆ ตอนพากย์ (ducking)
 */

(() => {
  "use strict";

  /* ================= ค่าคงที่ ================= */

  const CONFIG = {
    TICK_MS: 120,          // ความถี่ตรวจซิงก์
    BATCH_CUES: 8,         // รวมกี่ซับต่อ 1 request แปล (ยิ่งเยอะยิ่งประหยัดโควต้า gtx — แปลให้ครบทั้งไฟล์ก่อนเริ่มพากย์)
    TRANSLATE_GAP_MS: 3000, // เว้นห่างระหว่างชุดแปล กันยิงติดกันแล้วโดน 429 (ยิงถี่กว่านี้ Google ตีแล้ว)
    DUCK_VOLUME: 0.15,     // เสียงวิดีโอตอนพากย์
    MAX_AUDIO_RATE: 2.0,   // เร่งเสียงพากย์ได้สูงสุดกี่เท่า
    CHARS_PER_SEC: 15,     // ประมาณความเร็วอ่าน (ตัวอักษร/วินาที) ใช้คำนวณเร่งเสียง
    POT_TIMEOUT: 6000,     // รอ po_token นานสุด
    CC_MAX_TRIES: 6,       // กดปุ่ม CC สูงสุดกี่รอบ
    AUDIO_CACHE_MAX: 12,   // เก็บเสียงพร้อมเล่นกี่ซับ
    SEEK_RESET_SEC: 2,     // กระโดดถอยหลังเท่าไหร่ให้รีเซ็ตที่พูดไปแล้ว
  };

  const SELECTORS = {
    CC: ".ytp-subtitles-button",
    VIDEO: "video.html5-main-video",
    PLAYER: "#movie_player",
    RIGHT_CONTROLS: ".ytp-right-controls",
    CONTROL_BAR: ".ytp-chrome-bottom",
    CONTROL_BAR_ALT: ".ytp-chrome-controls",
  };

  const DEFAULT_VOICES = {
    th: "th-TH-PremwadeeNeural",
    en: "en-US-JennyNeural",
    "zh-CN": "zh-CN-XiaoxiaoNeural",
    ja: "ja-JP-NanamiNeural",
    ko: "ko-KR-SunHiNeural",
  };

  /* ================= สถานะ ================= */

  const state = {
    running: false,
    gen: 0,                // generation counter — cancel งานเก่าตอนหยุด
    settings: null,
    video: null,
    pot: null,
    cues: [],              // {start, end, text, translated, status: new|req|ready|done}
    nextIdx: 0,            // สแกนจากตรงนี้ลง
    speaking: false,
    speakingIdx: -1,       // กำลังพากย์ซับท่อนไหน (ใช้ตัดเสียงเมื่อวิดีโอขึ้นบรรทัดใหม่)
    currentAudio: null,
    savedVolume: null,
    lastT: 0,
    audioCache: new Map(), // idx -> Promise<{audio}|null>
    timer: null,
    status: "idle",        // idle|loading|running|error
    error: "",
    progressText: "",      // ข้อความความคืบหน้าระหว่าง "loading" (เช่น แปลคำบรรยาย 8/56)
    translateRetryAt: 0,   // หลังโดน 429 รอถึงเมื่อไหร่ค่อยขอซ้ำ
    videoId: "",
  };

  /* ================= ยูทิลิตี้ ================= */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const send = (msg) => new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => {
      void chrome.runtime.lastError; // กลืน error ตอน SW หลับ
      resolve(r);
    });
  });

  const nowSec = () => Date.now() / 1000;

  function findVideo() {
    return document.querySelector(SELECTORS.VIDEO);
  }

  function getVideoId() {
    try { return new URLSearchParams(location.search).get("v") || location.pathname; }
    catch { return ""; }
  }

  /* ================= po_token ================= */

  function listenPot() {
    // ทางที่ 1: CustomEvent จาก MAIN world
    window.addEventListener("dub:pot", (e) => {
      if (typeof e.detail === "string" && e.detail) state.pot = e.detail;
    });
    // ทางที่ 2: postMessage สำรอง
    window.addEventListener("message", (e) => {
      if (e.source !== window || !e.data || e.data.source !== "dub-pot-interceptor") return;
      if (typeof e.data.pot === "string" && e.data.pot) state.pot = e.data.pot;
    });
  }

  function toggleCcButton() {
    const btn = document.querySelector(SELECTORS.CC);
    if (!btn) return false;
    // กดสองครั้งเร็วๆ = เปิดแล้วปิด ย้อนสถานะเดิม แต่บังคับให้ YT ยิง timedtext ที่มี pot
    btn.click();
    btn.click();
    return true;
  }

  async function waitForPot(timeoutMs) {
    const t0 = Date.now();
    let tries = 0;
    while (Date.now() - t0 < timeoutMs) {
      if (state.pot) return state.pot;
      if (tries < CONFIG.CC_MAX_TRIES) {
        toggleCcButton();
        tries++;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    return state.pot; // อาจได้ / อาจไม่ได้ — ลองดึงซับต่อไปอยู่ดี
  }

  /* ================= ดึง caption tracks ================= */

  function parseTracksFromHtml(html) {
    const m = html.match(/\{"captionTracks":(\[.*?\]),/);
    if (!m) return null;
    try {
      const arr = JSON.parse(m[1]);
      return Array.isArray(arr) ? arr.filter((t) => t && typeof t.baseUrl === "string") : null;
    } catch {
      return null;
    }
  }

  async function getCaptionTracks() {
    // ลองจาก DOM ปัจจุบันก่อน (หน้าโหลดครั้งแรก)
    const fromDom = parseTracksFromHtml(document.documentElement.innerHTML);
    if (fromDom && fromDom.length) return fromDom;
    // SPA เปลี่ยนวิดีโอแล้ว DOM เก่าไม่มี → ดึงหน้าเว็บใหม่
    try {
      const res = await fetch(location.origin + location.pathname + location.search, { credentials: "include" });
      const html = await res.text();
      const tracks = parseTracksFromHtml(html);
      if (tracks && tracks.length) return tracks;
    } catch { /* ต่อไปเรื่อยๆ */ }
    return null;
  }

  function pickTrack(tracks, targetLang) {
    // เลือกซับต้นทาง: ไม่เอาภาษาเป้าหมาย (แปลแล้วไม่จำเป็น) และชอบซับ manual ภาษาอังกฤษก่อน
    // (วิดีโอพวก TED ซับ community เรียงเป็น sq, ar, hy, ... — ถ้าเอาอันแรกจะได้ภาษาแปลกๆ ไปเลย)
    const usable = tracks.filter((t) => t.languageCode !== targetLang);
    const pool = usable.length ? usable : tracks;
    return (
      pool.find((t) => t.languageCode === "en" && !(t.kind && String(t.kind).includes("asr"))) ||
      pool.find((t) => t.languageCode === "en") ||
      pool.find((t) => !(t.kind && String(t.kind).includes("asr"))) ||
      pool[0]
    );
  }

  /* ================= ดึง + parse ซับ ================= */

  function buildCaptionUrl(baseUrl, { pot, tlang, dropAsr }) {
    let u = baseUrl;
    if (dropAsr) u = u.replace(/([?&])kind=asr&?/, "$1");
    if (tlang) u += (u.includes("?") ? "&" : "?") + "tlang=" + encodeURIComponent(tlang);
    if (pot) u += "&pot=" + encodeURIComponent(pot);
    u += "&c=WEB";
    return u;
  }

  async function fetchCaptionXml(url) {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error("caption http " + res.status);
    return res.text();
  }

  function parseCuesXml(xml) {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    const nodes = [...doc.querySelectorAll("text")];
    const cues = [];
    for (const n of nodes) {
      const start = parseFloat(n.getAttribute("start"));
      const dur = parseFloat(n.getAttribute("dur")) || 2.0;
      const text = (n.textContent || "").replace(/\s+/g, " ").trim();
      if (!Number.isFinite(start) || !text) continue;
      cues.push({ start, end: start + dur, text, translated: "", status: "new" });
    }
    cues.sort((a, b) => a.start - b.start);
    return cues;
  }

  async function loadSubtitles(track, targetLang) {
    const pot = state.pot || (await waitForPot(CONFIG.POT_TIMEOUT));
    // บันไดลอง: (1) ให้ YT แปลให้ตรงๆ (tlang) (2) tlang + ตัด kind=asr (3) ต้นฉบับแล้ว gtx แปลเอง
    const ladder = [
      { tlang: targetLang, dropAsr: false, translate: false },
      { tlang: targetLang, dropAsr: true, translate: false },
      { tlang: null, dropAsr: false, translate: true },
    ];
    let lastErr = null;
    for (const step of ladder) {
      try {
        const xml = await fetchCaptionXml(buildCaptionUrl(track.baseUrl, { pot, tlang: step.tlang, dropAsr: step.dropAsr }));
        const cues = parseCuesXml(xml);
        if (cues.length) return { cues, needTranslate: step.translate };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("ไม่ดึงซับได้");
  }

  /* ================= แปลภาษา (ผ่าน background) =================
   * แปล "ทั้งไฟล์ให้ครบก่อน" แล้วค่อยเริ่มพากย์ (ไม่แปลทันทีระหว่างเล่น)
   * ส่งเป็นชุดกลุ่มละ BATCH_CUES ซับตามลำดับ — โดน 429/พังก็รอแล้วลองชุดเดิมซ้ำ
   */

  async function translateAll(gen) {
    const total = state.cues.length;
    let k = 0;
    let fails = 0;
    while (k < total) {
      if (gen !== state.gen) return false;
      const group = [];
      for (let i = k; i < total && group.length < CONFIG.BATCH_CUES; i++) {
        if (!state.cues[i].translated) group.push(i);
      }
      if (!group.length) { k += CONFIG.BATCH_CUES; continue; }
      const cues = group.map((i) => state.cues[i]);
      for (const c of cues) c.status = "req";
      const res = await send({
        type: "BG_TRANSLATE_TEXTS",
        texts: cues.map((c) => c.text),
        to: state.settings.lang,
      });
      if (gen !== state.gen) return false; // หยุดไปแล้ว ทิ้งผล
      if (!res || !res.success) {
        fails++;
        if (fails >= 5) {
          fail(gen, "แปลคำบรรยายไม่สำเร็จ (โดนจำกัดการแปล หรือเน็ตขัดข้อง) — ลองเริ่มใหม่อีกครั้ง");
          return false;
        }
        const wait = res && res.rateLimited ? 60 : 5;
        state.translateRetryAt = nowSec() + wait;
        setPill(`แปลไม่ได้ชั่วคราว รอ ${wait} วิแล้วลองใหม่…`, "loading");
        await new Promise((r) => setTimeout(r, wait * 1000));
        for (const c of cues) c.status = "new";
        continue; // ลองชุดเดิมซ้ำ
      }
      fails = 0;
      res.texts.forEach((txt, j) => {
        cues[j].translated = txt;
        cues[j].status = "ready";
      });
      const done = state.cues.filter((c) => c.translated).length;
      state.progressText = `แปลคำบรรยาย ${done}/${total}`;
      setPill(state.progressText + "…", "loading");
      k += CONFIG.BATCH_CUES;
      if (k < total) {
        await new Promise((r) => setTimeout(r, CONFIG.TRANSLATE_GAP_MS)); // เว้นจังหวะกัน 429
        if (gen !== state.gen) return false;
      }
    }
    state.progressText = "";
    return gen === state.gen;
  }

  /* ================= เสียงพากย์ ================= */

  function computeRate(text, availSec) {
    const est = text.length / CONFIG.CHARS_PER_SEC;
    if (availSec <= 0.2 || est <= availSec) return 1;
    return clamp(est / availSec, 1, CONFIG.MAX_AUDIO_RATE);
  }

  function duckStart() {
    if (!state.settings.duck || !state.video) return;
    if (state.savedVolume === null) state.savedVolume = state.video.volume;
    state.video.volume = state.settings.duckVolume ?? CONFIG.DUCK_VOLUME;
  }

  function duckRestore() {
    if (state.savedVolume !== null && state.video) {
      state.video.volume = state.savedVolume;
    }
    state.savedVolume = null;
  }

  function cacheAudio(idx) {
    if (state.audioCache.has(idx)) return state.audioCache.get(idx);
    const cue = state.cues[idx];
    // translate_tts รับ ttsspeed ได้สูงสุด ~1.5 — เกินนั้นไปเร่งต่อที่ playbackRate ตอนเล่น
    const rate = Math.min(computeRate(cue.translated || cue.text, cue.end - cue.start), 1.5);
    const p = send({
      type: "BG_TTS",
      text: cue.translated || cue.text,
      voice: state.settings.voice || DEFAULT_VOICES[state.settings.lang] || DEFAULT_VOICES.th,
      ratePct: Math.round((rate - 1) * 100),
    }).then((res) => {
      if (!res || !res.success) return null;
      const audio = new Audio(`data:${res.mimeType};base64,${res.base64}`);
      audio.preload = "auto";
      return { audio, fetchRate: rate };
    }).catch(() => null);
    state.audioCache.set(idx, p);
    // จำกัดขนาดแคช
    if (state.audioCache.size > CONFIG.AUDIO_CACHE_MAX) {
      const firstKey = state.audioCache.keys().next().value;
      state.audioCache.delete(firstKey);
    }
    return p;
  }

  async function speakCue(idx) {
    const gen = state.gen;
    const cue = state.cues[idx];
    state.speaking = true;
    state.speakingIdx = idx;
    cue.status = "done";
    duckStart();
    setPill(cue.translated || cue.text, "speaking");
    const finish = () => {
      if (gen !== state.gen) return;
      state.speaking = false;
      state.speakingIdx = -1;
      state.currentAudio = null;
      duckRestore();
      setPill("", "running");
    };
    const cached = await cacheAudio(idx);
    if (gen !== state.gen) return;
    if (cached && cached.audio) {
      const audio = cached.audio;
      // รอ metadata เพื่อเอาความยาวเสียง "จริง" (ไม่ใช่เดาจากจำนวนตัวอักษร)
      if (!isFinite(audio.duration)) {
        await new Promise((resolve) => {
          const done = () => { audio.removeEventListener("loadedmetadata", done); resolve(); };
          audio.addEventListener("loadedmetadata", done);
          setTimeout(done, 1500);
        });
        if (gen !== state.gen) return;
      }
      state.currentAudio = audio;
      // เร่งตามความยาวเสียงจริง เทียบกับเวลาที่เหลือจนจบซับ
      // (ไฟล์สร้างมาด้วย ttsspeed สูงสุด 1.5 แล้ว ส่วนที่เกินนั้นเร่งต่อที่ playbackRate)
      const tNow = state.video ? state.video.currentTime : cue.start;
      const avail = Math.max(0.4, cue.end - tNow);
      const need = isFinite(audio.duration) ? audio.duration / avail : 1;
      const target = clamp(need, 1, CONFIG.MAX_AUDIO_RATE);
      try { audio.preservesPitch = true; } catch {}
      audio.playbackRate = Math.max(1, target / (cached.fetchRate || 1));
      audio.onended = finish;
      audio.onerror = finish;
      // หยุดตามวิดีโอ
      syncWithVideo(audio);
      audio.play().catch(finish);
    } else {
      // สังเคราะห์เสียงไม่สำเร็จ → ข้ามซับนี้ไปก่อน
      finish();
    }
  }

  // ตัดเสียงที่กำลังพูดทิ้ง (ใช้เมื่อวิดีโอขึ้นบรรทัดใหม่แล้ว แต่เสียงบรรทัดเก่ายังไม่จบ)
  function cutAudio() {
    const a = state.currentAudio;
    state.speaking = false;
    state.speakingIdx = -1;
    state.currentAudio = null;
    if (a) {
      a.onended = null;
      a.onerror = null;
      try { a.pause(); } catch {}
    }
    setPill("", "running");
    // ไม่คืนเสียงวิดีโอ เพราะ tick ถัดไปจะพูดบรรทัดใหม่ทันที (duck ต่อเนื่อง)
  }

  function syncWithVideo(audio) {
    if (!state.video) return;
    state.video.addEventListener("pause", () => audio.pause(), { once: true });
    state.video.addEventListener("play", () => { if (!audio.ended) audio.play().catch(() => {}); }, { once: true });
  }

  /* ================= ตัวจัดตาราง (scheduler) ================= */

  function tick() {
    if (!state.running) return;
    const v = state.video;
    if (!v || !v.duration) return;
    const t = v.currentTime;

    // กระโดดถอยหลัง (seek) → เริ่มนับใหม่ช่วงที่เลยไปแล้ว
    if (t < state.lastT - CONFIG.SEEK_RESET_SEC) {
      for (const c of state.cues) {
        if (c.start >= t - 0.5 && c.status === "done") c.status = "ready";
      }
      state.nextIdx = 0;
      state.audioCache.clear();
    }
    state.lastT = t;

    if (state.speaking) {
      // วิดีโอขึ้นบรรทัดใหม่แล้วแต่เสียงบรรทัดเก่ายังเล่นไม่จบ → ตัดทิ้ง พูดบรรทัดใหม่ทันที
      // (กันเสียงตามหลังวิดีโอไปเรื่อย ๆ) — ตัดเฉพาะเมื่อมีบรรทัดใหม่เริ่มแล้วจริง ๆ
      if (state.speakingIdx >= 0 && state.cues[state.speakingIdx].end <= t) {
        for (let i = state.nextIdx; i < state.cues.length; i++) {
          const c = state.cues[i];
          if (c.start > t) break;
          if (i !== state.speakingIdx && t < c.end && c.status !== "done") { cutAudio(); break; }
        }
      }
      // พรีโหลดเสียงซับถัดไปไว้ระหว่างพูด
      const next = nextUpCue(t);
      if (next !== -1 && state.cues[next].status === "ready") cacheAudio(next);
      return;
    }

    // เลื่อน nextIdx ข้ามซับที่จบไปแล้ว
    while (state.nextIdx < state.cues.length && state.cues[state.nextIdx].end <= t) {
      if (state.cues[state.nextIdx].status !== "done") state.cues[state.nextIdx].status = "done";
      state.nextIdx++;
    }

    // ซับปัจจุบัน: เริ่มแล้ว ยังไม่จบ → พูด (แปลครบมาก่อนหน้านี้แล้ว ทุกซับเป็น ready)
    for (let i = state.nextIdx; i < state.cues.length; i++) {
      const c = state.cues[i];
      if (c.start > t) break;
      if (t < c.end && c.status === "ready") speakCue(i);
    }
  }

  function nextUpCue(t) {
    for (let i = state.nextIdx; i < state.cues.length; i++) {
      if (state.cues[i].start > t) return i;
    }
    return -1;
  }

  /* ================= UI overlay ================= */

  let pillEl = null;
  let dotEl = null;
  let textEl = null;

  function buildPill() {
    if (pillEl) return;
    const host = document.querySelector(SELECTORS.PLAYER) || document.body;
    pillEl = document.createElement("div");
    pillEl.id = "dub-pill";
    dotEl = document.createElement("span");
    dotEl.className = "dub-dot";
    textEl = document.createElement("span");
    textEl.className = "dub-text";
    const stopBtn = document.createElement("button");
    stopBtn.className = "dub-stop";
    stopBtn.title = "หยุดพากย์เสียง";
    stopBtn.textContent = "✕";
    stopBtn.addEventListener("click", () => stopDub());
    pillEl.append(dotEl, textEl, stopBtn);
    host.appendChild(pillEl);
  }

  function setPill(text, mode) {
    if (!pillEl) return;
    pillEl.dataset.mode = mode || "idle";
    if (state.settings && state.settings.showText === false) text = "";
    textEl.textContent = text || "";
    pillEl.classList.toggle("empty", !textEl.textContent);
  }

  function removePill() {
    if (pillEl) { pillEl.remove(); pillEl = null; dotEl = null; textEl = null; }
  }

  /* ================= ปุ่มวุ้นในแถบเครื่องเล่น ================= */

  // วาดวุ้นเองเป็น SVG ในไฟล์เลย (โดมวุ้นเขียวมะพร้าว เอียงนิด ๆ มีเงามันวาว) — ไม่ต้องโหลดรูป
  const JELLY_SVG =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><linearGradient id="jelly-g" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#8ce49a"/><stop offset="1" stop-color="#2e9e52"/>' +
    "</linearGradient></defs>" +
    '<g transform="rotate(-10 12 12)">' +
    '<path d="M4.5 14.5a7.5 7.5 0 0 1 15 0v1.6a3.4 3.4 0 0 1-3.4 3.4H7.9a3.4 3.4 0 0 1-3.4-3.4z" fill="url(#jelly-g)"/>' +
    '<path d="M7.2 9.2q2.1-3 5.2-2" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" fill="none" opacity="0.6"/>' +
    '<circle cx="9" cy="12.6" r="0.85" fill="#ffffff" opacity="0.95"/>' +
    '<circle cx="10.9" cy="13.1" r="0.5" fill="#ffffff" opacity="0.8"/>' +
    '<path d="M4.5 14.5a7.5 7.5 0 0 1 15 0v1.6a3.4 3.4 0 0 1-3.4 3.4H7.9a3.4 3.4 0 0 1-3.4-3.4z" fill="none" stroke="#1e4d2b" stroke-width="1.3"/>' +
    "</g></svg>";

  let dubBtn = null;

  async function onPlayerButtonClick(e) {
    e.stopPropagation();
    if (state.running) {
      stopDub();
      return;
    }
    // เอาค่าตั้งล่าสุดที่ popup เก็บไว้ (ยังไม่เคยตั้ง = ใช้ค่า default ไทย)
    const { dubSettings } = await chrome.storage.local.get("dubSettings");
    const s = dubSettings || {};
    const lang = DEFAULT_VOICES[s.lang] ? s.lang : "th";
    startDub({
      lang,
      voice: s.voice || DEFAULT_VOICES[lang] || DEFAULT_VOICES.th,
      duck: s.duck !== false,
      duckVolume: s.duckVolume ?? CONFIG.DUCK_VOLUME,
      showText: s.showText !== false,
    });
  }

  function createPlayerButton() {
    const btn = document.createElement("button");
    btn.id = "dub-btn";
    btn.className = "dub-btn";
    btn.title = "พากย์เสียง (คลิกเพื่อเริ่ม)";
    btn.setAttribute("aria-label", "พากย์เสียง (เปิด/ปิด)");
    btn.innerHTML =
      '<span class="dub-btn-content">' + JELLY_SVG +
      '<span class="dub-btn-indicator" aria-hidden="true"></span>' +
      '<span class="dub-btn-status">Off</span></span>';
    btn.addEventListener("click", onPlayerButtonClick);
    return btn;
  }

  function setupPlayerButton() {
    if (document.getElementById("dub-btn")) return;
    const btn = createPlayerButton();
    const right = document.querySelector(SELECTORS.RIGHT_CONTROLS);
    if (right) {
      // วางห่างจากขอบขวา 3 ปุ่ม ไม่ให้ทับปุ่มขยายจอ/มินิเพลเยอร์ของ YouTube
      if (right.children.length >= 3) right.insertBefore(btn, right.children[right.children.length - 3]);
      else right.appendChild(btn);
    } else {
      const bar = document.querySelector(SELECTORS.CONTROL_BAR) || document.querySelector(SELECTORS.CONTROL_BAR_ALT);
      if (!bar) return; // ยังไม่มีแถบ — ตัวตรวจซ้ำด้านล่างจะลองใหม่
      bar.appendChild(btn);
    }
    dubBtn = btn;
    updatePlayerButton();
  }

  function updatePlayerButton() {
    const btn = dubBtn || document.getElementById("dub-btn");
    if (!btn) return;
    dubBtn = btn;
    let mode = "off";
    if (state.running) mode = state.status === "loading" ? "loading" : "on";
    else if (state.status === "error") mode = "error";
    btn.className = "dub-btn " + mode;
    btn.querySelector(".dub-btn-status").textContent = mode === "off" ? "Off" : "On";
    btn.title = mode === "off" ? "พากย์เสียง (คลิกเพื่อเริ่ม)" : "คลิกเพื่อหยุดพากย์";
  }

  /* ================= เริ่ม / หยุด ================= */

  async function startDub(settings) {
    stopDub();
    const gen = ++state.gen;
    state.running = true;
    state.settings = settings;
    state.status = "loading";
    state.error = "";
    state.videoId = getVideoId();
    state.translateRetryAt = 0;
    buildPill();
    setPill("กำลังเตรียมเสียงพากย์…", "loading");
    updatePlayerButton();

    // หาวิดีโอ (รอสักครู่ถ้า SPA กำลังโหลด)
    for (let i = 0; i < 20 && !findVideo(); i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    state.video = findVideo();
    if (gen !== state.gen) return;
    if (!state.video) return fail(gen, "ไม่พบวิดีโอในหน้านี้");

    const tracks = await getCaptionTracks();
    if (gen !== state.gen) return;
    if (!tracks || !tracks.length) return fail(gen, "วิดีโอนี้ไม่มีคำบรรยาย");

    const track = pickTrack(tracks, settings.lang);
    setPill("กำลังดึงคำบรรยาย...", "loading");
    let loaded;
    try {
      loaded = await loadSubtitles(track, settings.lang);
    } catch (e) {
      return fail(gen, "ดึงคำบรรยายไม่สำเร็จ (" + (e && e.message ? e.message : e) + ")");
    }
    if (gen !== state.gen) return;
    state.cues = loaded.cues;
    state.nextIdx = 0;
    if (loaded.needTranslate) {
      // flow หลัก: โหลดซับ → แปลให้ครบทั้งไฟล์ → ค่อยเริ่มพากย์ (TTS)
      setPill(`กำลังแปลคำบรรยาย 0/${state.cues.length}…`, "loading");
      const ok = await translateAll(gen);
      if (!ok) return; // หยุดไปแล้ว หรือ fail() จัดการเอง
    } else {
      // YT แปลให้แล้ว (tlang) — ถือว่าพร้อมเลย
      for (const c of state.cues) { c.translated = c.text; c.status = "ready"; }
    }
    state.lastT = state.video.currentTime || 0;
    state.status = "running";
    setPill("", "running");
    updatePlayerButton();
    state.timer = setInterval(tick, CONFIG.TICK_MS);
    tick();
  }

  function fail(gen, message) {
    if (gen !== state.gen) return;
    state.status = "error";
    state.error = message;
    state.running = false;
    state.gen++;
    setPill(message, "error");
    updatePlayerButton();
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }

  function stopDub() {
    state.gen++;
    state.running = false;
    state.status = "idle";
    state.error = "";
    state.progressText = "";
    state.speaking = false;
    state.speakingIdx = -1;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (state.currentAudio) { state.currentAudio.pause(); state.currentAudio = null; }
    duckRestore();
    state.cues = [];
    state.nextIdx = 0;
    state.audioCache.clear();
    removePill();
    updatePlayerButton();
  }

  /* ================= ส่งออกซับเป็น .srt ================= */

  function fmtSrtTime(sec) {
    const ms = Math.max(0, Math.round(sec * 1000));
    const p = (n, w) => String(n).padStart(w, "0");
    return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor((ms % 3600000) / 60000), 2)}` +
      `:${p(Math.floor((ms % 60000) / 1000), 2)},${p(ms % 1000, 3)}`;
  }

  function buildSrt() {
    const total = state.cues.length;
    if (!total || !state.cues.every((c) => c.status === "ready" || c.status === "done")) {
      return { ok: false }; // ยังโหลด/แปลไม่ครบ
    }
    const lines = [];
    state.cues.forEach((c, i) => {
      lines.push(String(i + 1));
      lines.push(`${fmtSrtTime(c.start)} --> ${fmtSrtTime(Math.max(c.end, c.start + 0.2))}`);
      lines.push(c.translated || c.text);
      lines.push("");
    });
    const title = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim() || "subtitles";
    const safe = title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
    return { ok: true, name: `${safe}.${state.settings ? state.settings.lang : "sub"}.srt`, srt: lines.join("\n") };
  }

  /* ================= ข้อความจาก popup / background ================= */

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg && msg.type) {
      case "DUB_START":
        startDub(msg.settings || {});
        sendResponse({ ok: true });
        break;
      case "DUB_STOP":
        stopDub();
        sendResponse({ ok: true });
        break;
      case "DUB_STATUS": {
        const ready = state.cues.filter((c) => c.status !== "new" && c.status !== "req").length;
        sendResponse({
          running: state.running,
          status: state.status,
          error: state.error,
          progress: state.progressText,
          videoId: state.videoId,
          cueCount: state.cues.length,
          readyCount: ready,
          rateLimited: nowSec() < state.translateRetryAt,
          lang: state.settings ? state.settings.lang : "",
        });
        break;
      }
      case "GET_VIDEO_CURRENT_TIME":
        sendResponse(state.video ? state.video.currentTime : null);
        break;
      case "DUB_GET_SRT":
        sendResponse(buildSrt());
        break;
      default:
        return false;
    }
    return true;
  });

  /* ================= อีเวนต์หน้าเว็บ ================= */

  listenPot();

  // ปุ่มวุ้นในแถบเครื่องเล่น — YouTube สร้างแถบช้า/สร้างใหม่ได้ จึงตรวจซ้ำเบา ๆ ตลอด
  setupPlayerButton();
  setInterval(() => { if (!document.getElementById("dub-btn")) setupPlayerButton(); }, 1500);

  // YouTube SPA เปลี่ยนวิดีโอ → หยุดงานเดิม (จะรอ user กดเริ่มใหม่)
  document.addEventListener("yt-navigate-start", () => {
    if (state.running) stopDub();
  });
})();
