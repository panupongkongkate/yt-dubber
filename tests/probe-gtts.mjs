/* probe-gtts.mjs — Google translate_tts ฟรีใช้ได้จริงไหม กับข้อความไทย */
import { writeFileSync } from "node:fs";

async function tryGet(label, url, headers) {
  const res = await fetch(url, { headers });
  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 4).toString("hex");
  console.log(`${label}: HTTP ${res.status} ${res.headers.get("content-type") || ""} ${buf.length}B head=${head}`);
  return { ok: res.ok && (head.startsWith("fff3") || head.startsWith("fffb") || head.startsWith("494433")), buf };
}

const q = encodeURIComponent("สวัสดีครับ นี่คือการทดสอบเสียงพากย์ภาษาไทยจากโปรแกรมแปลวิดีโอ");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

const a = await tryGet("tw-ob ไม่มี UA", `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=th&client=tw-ob`);
const b = await tryGet("tw-ob + UA", `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=th&client=tw-ob`, { "User-Agent": UA });
const c = await tryGet("gtx    + UA", `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=th&client=gtx&dt=t`, { "User-Agent": UA });
// ทดสอบยาว ~190 ตัวอักษรไทย
const long = encodeURIComponent("ประโยคยาวสำหรับทดสอบว่าเสียงที่ได้จากบริการแปลข้อความเป็นเสียงพูดยังคงสมบูรณ์และไม่ถูกตัดทิ้งเมื่อข้อความมีความยาวมากกว่าปกติ ระบบควรต้องแบ่งข้อความเป็นช่วงๆ ก่อนส่งไปขอเสียงแต่ละส่วน".slice(0, 190));
const d = await tryGet("ยาว 190 + UA", `https://translate.google.com/translate_tts?ie=UTF-8&q=${long}&tl=th&client=tw-ob`, { "User-Agent": UA });
if (b.ok) writeFileSync(new URL("./out-gtts.mp3", import.meta.url), b.buf), console.log("→ out-gtts.mp3");
