/* popup.js — หน้าต่างตั้งค่า + ปุ่มเริ่ม/หยุด */

const VOICES = {
  th: [
    { id: "th-TH-PremwadeeNeural", label: "เพร็มวดี (หญิง)" },
    { id: "th-TH-NiwatNeural", label: "นิวัต (ชาย)" },
  ],
  en: [
    { id: "en-US-JennyNeural", label: "Jenny (หญิง)" },
    { id: "en-US-GuyNeural", label: "Guy (ชาย)" },
  ],
  "zh-CN": [
    { id: "zh-CN-XiaoxiaoNeural", label: "เสี่ยวเสี่ยว (หญิง)" },
    { id: "zh-CN-YunxiNeural", label: "ยฺหวินซี (ชาย)" },
  ],
  ja: [
    { id: "ja-JP-NanamiNeural", label: "นานามิ (หญิง)" },
    { id: "ja-JP-KeitaNeural", label: "เคอิตะ (ชาย)" },
  ],
  ko: [
    { id: "ko-KR-SunHiNeural", label: "ซอนฮี (หญิง)" },
    { id: "ko-KR-InJoonNeural", label: "อินจุน (ชาย)" },
  ],
};

const $ = (id) => document.getElementById(id);

const els = {
  lang: $("lang"),
  voice: $("voice"),
  duck: $("duck"),
  duckvol: $("duckvol"),
  duckvolRow: $("duckvol-row"),
  duckvolVal: $("duckvol-val"),
  showtext: $("showtext"),
  toggle: $("toggle"),
  status: $("status"),
  light: $("status-light"),
  notYt: $("not-yt"),
  panel: $("panel"),
  dl: $("dl"),
};

let running = false;
let ytTabId = null;
let pollTimer = null;

/* ---------- เสียงตามภาษา ---------- */

function fillVoices(lang, keepId) {
  const list = VOICES[lang] || [];
  els.voice.innerHTML = "";
  for (const v of list) {
    const opt = document.createElement("option");
    opt.value = v.id;
    opt.textContent = v.label;
    els.voice.appendChild(opt);
  }
  if (keepId && list.some((v) => v.id === keepId)) els.voice.value = keepId;
}

/* ---------- ตั้งค่า ---------- */

async function loadSettings() {
  const { dubSettings } = await chrome.storage.local.get("dubSettings");
  const s = dubSettings || {};
  els.lang.value = VOICES[s.lang] ? s.lang : "th";
  fillVoices(els.lang.value, s.voice);
  els.duck.checked = s.duck !== false;
  els.duckvol.value = Math.round((s.duckVolume ?? 0.15) * 100);
  els.showtext.checked = s.showText !== false;
  syncDuckRow();
}

function currentSettings() {
  return {
    lang: els.lang.value,
    voice: els.voice.value,
    duck: els.duck.checked,
    duckVolume: Number(els.duckvol.value) / 100,
    showText: els.showtext.checked,
  };
}

function saveSettings() {
  chrome.storage.local.set({ dubSettings: currentSettings() });
}

function syncDuckRow() {
  els.duckvolVal.textContent = els.duckvol.value + "%";
  els.duckvolRow.style.opacity = els.duck.checked ? "1" : "0.45";
  els.duckvol.disabled = !els.duck.checked;
}

/* ---------- tab YouTube ---------- */

async function findYtTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || !tab.url || !/^https:\/\/(www|m)\.youtube\.com\//.test(tab.url)) return null;
  return tab;
}

/* ---------- สถานะ ---------- */

async function refreshStatus() {
  if (ytTabId === null) return;
  let res = null;
  try {
    res = await chrome.tabs.sendMessage(ytTabId, { type: "DUB_STATUS" });
  } catch {
    res = null;
  }
  running = !!(res && res.running);
  renderToggle();
  // ปุ่มดาวน์โหลดซับโผล่เฉพาะตอนแปล/โหลดซับครบทุกบรรทัดแล้ว
  els.dl.classList.toggle("hidden", !(res && res.cueCount > 0 && res.readyCount >= res.cueCount));
  els.light.className = "light " + (res ? (res.status || "idle") : "idle");
  if (!res) {
    els.status.textContent = "";
    els.status.classList.remove("err");
    return;
  }
  els.status.classList.remove("err");
  if (res.status === "error") {
    els.status.textContent = res.error || "ผิดพลาด";
    els.status.classList.add("err");
  } else if (res.status === "loading") {
    // กำลังดึงซับ/แปลให้ครบก่อน — ยังไม่ได้พากย์
    els.status.textContent = res.progress || "กำลังเตรียมคำบรรยาย…";
  } else if (res.running) {
    let txt = `กำลังพากย์ · ซับ ${res.readyCount}/${res.cueCount}`;
    if (res.rateLimited) txt += " · โดนจำกัดการแปลชั่วคราว 60 วิ";
    els.status.textContent = txt;
  } else {
    els.status.textContent = "";
  }
}

function renderToggle() {
  els.toggle.textContent = running ? "หยุดพากย์เสียง" : "เริ่มพากย์เสียง";
  els.toggle.classList.toggle("stop", running);
}

/* ---------- อีเวนต์ ---------- */

els.lang.addEventListener("change", () => {
  fillVoices(els.lang.value);
  saveSettings();
});
els.voice.addEventListener("change", saveSettings);
els.duck.addEventListener("change", () => { syncDuckRow(); saveSettings(); });
els.duckvol.addEventListener("input", () => { syncDuckRow(); saveSettings(); });
els.showtext.addEventListener("change", saveSettings);

els.dl.addEventListener("click", async () => {
  if (ytTabId === null) return;
  let res = null;
  try {
    res = await chrome.tabs.sendMessage(ytTabId, { type: "DUB_GET_SRT" });
  } catch {
    res = null;
  }
  if (!res || !res.ok || !res.srt) {
    els.status.textContent = "⚠ ดาวน์โหลดไม่สำเร็จ";
    return;
  }
  // ใส่ BOM ให้ player/notepad บน Windows อ่านภาษาไทยถูกต้อง
  const blob = new Blob(["﻿" + res.srt], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = res.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

els.toggle.addEventListener("click", async () => {
  if (ytTabId === null) return;
  saveSettings();
  const settings = currentSettings();
  try {
    await chrome.tabs.sendMessage(ytTabId, { type: running ? "DUB_STOP" : "DUB_START", settings });
  } catch {
    els.status.textContent = "⚠ ส่งคำสั่งไม่สำเร็จ ลองรีเฟรชหน้า YouTube";
    return;
  }
  setTimeout(refreshStatus, 350);
});

/* ---------- เริ่มทำงาน ---------- */

(async function init() {
  const tab = await findYtTab();
  if (!tab) {
    els.notYt.classList.remove("hidden");
    els.panel.classList.add("hidden");
    return;
  }
  ytTabId = tab.id;
  await loadSettings();
  await refreshStatus();
  pollTimer = setInterval(refreshStatus, 1000);
  window.addEventListener("unload", () => clearInterval(pollTimer));
})();
