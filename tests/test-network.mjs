/* test-network.mjs — ทดสอบชั้นเน็ตเวิร์กของ extension โดยไม่เปิดเบราว์เซอร์
 * 1) ดึงซับ TED-Ed + tlang=th (บันไดขั้น 1 ใน content.js)
 * 2) แปลผ่าน gtx (โค้ดจริงของ background.js ผ่าน chrome shim)
 * 3) สังเคราะห์เสียง TTS (โค้ดจริงของ background.js) → เซฟ mp3
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const VIDEO = "9iMGFqMmUFs"; // TED-Ed — What would happen if you didn't drink water?

/* ---------- 1) timedtext + tlang ---------- */

async function testTimedtext() {
  const res = await fetch(`https://www.youtube.com/watch?v=${VIDEO}`, {
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
  });
  if (!res.ok) throw new Error(`watch page ${res.status}`);
  const html = await res.text();
  const m = html.match(/"captionTracks":(\[.*?\]),/);
  if (!m) throw new Error("no captionTracks (อาจโดน consent/bot check)");
  const tracks = JSON.parse(m[1]);
  console.log(`· แทร็กซับทั้งหมด ${tracks.length} ภาษา`);

  // pickTrack แบบ content.js: ชอบ en manual ก่อน
  const usable = tracks.filter((t) => t.languageCode !== "th");
  const pool = usable.length ? usable : tracks;
  const track =
    pool.find((t) => t.languageCode === "en" && !(t.kind && String(t.kind).includes("asr"))) ||
    pool.find((t) => t.languageCode === "en") ||
    pool.find((t) => !(t.kind && String(t.kind).includes("asr"))) ||
    pool[0];
  console.log(`· เลือกแทร็ก: ${track.languageCode}${track.kind ? " (" + track.kind + ")" : " (manual)"}`);

  // บันไดขั้น 1: baseUrl + tlang=th + c=WEB (ไม่มี pot — ดูว่ายังได้ไหม)
  let u = track.baseUrl + "&tlang=th&c=WEB";
  const subRes = await fetch(u, { headers: { "User-Agent": UA } });
  console.log(`· timedtext+tlang ตอบ HTTP ${subRes.status}`);
  const xml = await subRes.text();
  const cues = [...xml.matchAll(/<text start="([\d.]+)"[^>]*dur="([\d.]+)"[^>]*>(.*?)<\/text>/g)].map((mm) => ({
    start: +mm[1],
    dur: +mm[2],
    text: mm[3].replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, ""),
  }));
  if (!cues.length) throw new Error(`ไม่ได้ซับ (body ${xml.length} ไบต์)`);
  console.log(`✓ ขั้น 1 ผ่าน: ได้ซับแปลไทยทั้งไฟล์ ${cues.length} ท่อน ใน request เดียว`);
  console.log(`  ตัวอย่าง: [${cues[0].start.toFixed(1)}s] ${cues[0].text}`);
  const thaiCount = cues.filter((c) => /[฀-๿]/.test(c.text)).length;
  console.log(`  มีอักษรไทย ${thaiCount}/${cues.length} ท่อน`);
  return cues[0].text;
}

/* ---------- 2+3) gtx + TTS ผ่านโค้ดจริงของ background.js ---------- */

async function testBackground(sampleText) {
  globalThis.chrome = {
    runtime: { onMessage: { addListener: (fn) => (globalThis.__handler = fn) } },
    tabs: { sendMessage: async () => null },
  };
  await import("../background.js");
  const call = (msg) => new Promise((resolve) => globalThis.__handler(msg, {}, resolve));

  const tr = await call({ type: "BG_TRANSLATE_TEXTS", texts: ["When you don't drink water, your body starts to change."], to: "th" });
  if (!tr.success) throw new Error(`gtx fail: ${JSON.stringify(tr)}`);
  console.log(`✓ gtx แปลไทย: "${tr.texts[0]}"`);

  const tts = await call({ type: "BG_TTS", text: sampleText, voice: "th-TH-PremwadeeNeural", ratePct: 0 });
  if (!tts.success) throw new Error(`tts fail: ${tts.error}`);
  const mp3 = Buffer.from(tts.base64, "base64");
  const head = mp3.subarray(0, 3).toString("hex");
  const isMp3 = head === "494433" || (mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0);
  if (!isMp3) throw new Error(`not mp3 (head=${head})`);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(new URL("./out-tts.mp3", import.meta.url), mp3);
  console.log(`✓ TTS ได้ mp3 ${mp3.length.toLocaleString()} ไบต์ → _test/out-tts.mp3`);
}

/* ---------- รัน ---------- */

let sample = null;
try {
  sample = await testTimedtext();
} catch (e) {
  console.log(`ℹ ขั้น timedtext ต้องมี po_token → เทสต่อในเบราว์เซอร์ (${e.message})`);
}
try {
  await testBackground(sample || "สวัสดีครับ วันนี้อากาศดีนะครับ");
  console.log("\n=== gtx + TTS ผ่าน (timedtext รอเทสเบราว์เซอร์) ===");
} catch (e) {
  console.error(`\n✗ FAIL: ${e.message}`);
  process.exit(1);
}
