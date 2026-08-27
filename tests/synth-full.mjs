/* synth-full.mjs — synth จริงผ่าน "ws" (กำหนด UA ได้) จำลอง protocol เดียวกับ background.js */
import WebSocket from "ws";
import crypto from "node:crypto";
import { writeFileSync } from "node:fs";

const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";

function gec() {
  const secs = Math.floor(Date.now() / 1000) + 11644473600;
  return crypto.createHash("sha256").update(String(BigInt(secs - (secs % 300)) * 10_000_000n) + TOKEN).digest("hex").toUpperCase();
}
const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${gec()}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}`;

const TEXT = "สวัสดีครับ นี่คือการทดสอบเสียงพากย์ภาษาไทยจากโปรแกรมแปลวิดีโอ";
const VOICE = "th-TH-PremwadeeNeural";

const ws = new WebSocket(url, { headers: { "User-Agent": UA } });
ws.binaryType = "nodebuffer";
const chunks = [];
const t = setTimeout(() => { console.log("✗ timeout"); process.exit(1); }, 15000);

ws.on("open", () => {
  const ts = new Date().toString();
  ws.send(
    `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
      JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "true" }, outputFormat: "audio-24khz-48kbitrate-mono-mp3" } } } })
  );
  const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${VOICE}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${TEXT.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</prosody></voice></speak>`;
  ws.send(`X-RequestId:${crypto.randomUUID().replace(/-/g, "")}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`);
});
ws.on("message", (data, isBin) => {
  if (!isBin) {
    const s = data.toString();
    if (s.includes("Path:turn.end")) {
      clearTimeout(t);
      const mp3 = Buffer.concat(chunks);
      const head = mp3.subarray(0, 3).toString("hex");
      console.log(`✓ จบ: mp3 ${mp3.length} ไบต์ head=${head}`);
      writeFileSync(new URL("./out-tts.mp3", import.meta.url), mp3);
      console.log("→ _test/out-tts.mp3");
      ws.close(); process.exit(0);
    }
    return;
  }
  const hlen = data.readUInt16BE(0);
  const header = data.subarray(2, 2 + hlen).toString("utf8");
  if (header.includes("Path:audio")) chunks.push(data.subarray(2 + hlen));
});
ws.on("error", (e) => { console.log("✗ ws error:", e.message); process.exit(1); });
ws.on("close", (c) => { if (c !== 1000) { console.log("✗ close:", c); process.exit(1); } });
