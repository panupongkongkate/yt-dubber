# วุ้นแปลภาษา

Chrome extension (MV3) พากย์แปลวิดีโอ YouTube เป็นภาษาของคุณแบบเรียลไทม์ — ฟรี ไม่ต้องสมัครสมาชิก ไม่มีโควต้า

*Wun Plae Phasa ("Translation Jelly") — a real-time YouTube dubber Chrome extension that translates and speaks video subtitles in your language, using only free services (no account, no API key). UI is in Thai.*

![ตัวอย่างการพากย์](tests/shot-e2e-mock.png)

ใช้บริการฟรีทั้งหมด — ซับจาก YouTube, แปลด้วย Google Translate, เสียงจาก Google TTS — ไม่ต้องตั้งค่า ไม่ต้องมี API key

## วิธีติดตั้ง

1. เปิด `chrome://extensions`
2. เปิด **Developer mode** (มุมขวาบน)
3. กด **Load unpacked** → เลือกโฟลเดอร์นี้ (`yt-dubber`)
4. เปิดวิดีโอ YouTube ที่**มีคำบรรยาย (subtitle)** → กดไอคอน extension → ตั้งภาษา/เสียง → **เริ่มพากย์**

เมื่อตั้งค่าแล้ว กด**ปุ่มวุ้นในแถบเครื่องเล่น** (ขวาก่อนปุ่มขยายจอ — จุดเขียว = กำลังพากย์) เพื่อเปิด/ปิดพากย์ได้เลย ไม่ต้องเปิดหน้าต่าง extension อีก (ใช้ค่าตั้งล่าสุด)

## วิธีทำงาน

```text
YouTube captionTracks ──► ดึงไฟล์ซับ (timedtext XML)
        │                        │
        │                        ├─ ถ้า YouTube แปลให้ได้ (tlang) → ใช้เลย
        │                        └─ ไม่ได้ → Google Translate (gtx) แปลทีละชุดจนครบทั้งไฟล์
        ▼                                   (แถบสถานะขึ้น "แปลคำบรรยาย 8/56…")
   แปลครบทุกซับแล้วเท่านั้น จึงเริ่มพากย์
        ▼
   ตัวจัดตารางซิงก์กับ video.currentTime (ตรวจทุก 120ms)
        │  พรีโหลดเสียงซับถัดไประหว่างพูด
        ▼
   TTS ฟรี (Google translate_tts) → mp3 → เล่นทับ
        │  เบาเสียงวิดีโอลง (ducking) แล้วคืนตอนพูดเสร็จ
        ├─ ซับยาวเกินช่อง → เร่งตามความยาวเสียง "จริง" สูงสุด 2 เท่า (คงระดับเสียง)
        └─ วิดีโอขึ้นบรรทัดใหม่แล้วแต่เสียงยังไม่จบ → ตัดเสียงเก่า พูดบรรทัดใหม่ทันที (กันเสียงตามหลังวิดีโอ)
```

### po_token คืออะไร

YouTube บังคับให้ request ดึงซับมี `pot` (po_token) ไม่งั้นตอบ 404/empty เฉยๆ
extension นี้แทรกสคริปต์เข้า MAIN world (`pot-interceptor.js`)
ดัก XHR/fetch ของหน้า แล้ว "กดปุ่ม CC สองครั้ง" เพื่อบังคับให้เครื่องเล่นยิง timedtext
ที่มี pot ติดมา → ดักมาใช้

## เสียงที่ใช้ได้

| ภาษา | เสียง |
|---|---|
| ไทย | เพร็มวดี (หญิง) / นิวัต (ชาย) |
| อังกฤษ | Jenny / Guy |
| จีน | เสี่ยวเสี่ยว / ยฺหวินซี |
| ญี่ปุ่น | นานามิ / เคอิตะ |
| เกาหลี | ซอนฮี / อินจุน |

## ข้อจำกัด / ทราบไว้

- **ต้องมีซับ** — วิดีโอไม่มีคำบรรยาย (ทั้ง manual และ auto) ใช้ไม่ได้ ไม่มี ASR ในตัว
- **แปลให้ครบก่อนเสมอ** — กดเริ่มแล้วจะรอดึงซับ + แปลทั้งไฟล์จนจบ (วิดีโอยาว = รอนาน) แล้วค่อยเริ่มพากย์
- **po_token เปราะ** — YouTube เปลี่ยนกลไกเมื่อไหร่ การดึงซับอาจพัง เทคนิคกด CC ช่วยได้เกือบทุกกรณี แต่ไม่รับประกัน
- **Google Translate มี rate limit** — โดน 429 จะพัก 60 วิ (แถบสถานะจะบอก)
- แปลทีละประโยคตามซับ ไม่ใช่การพากย์เสียงต้นฉบับทั้งเสียง (voice cloning) — เสียงต้นฉบับจะถูกเบาลงแล้วซ้อนด้วยเสียงแปล
- วิดีโอที่เปลี่ยนภาษาซับเอง (multi-audio) อาจต้องกดเริ่มใหม่หลังเปลี่ยนวิดีโอ (SPA navigation จะหยุดอัตโนมัติ)

## โครงสร้างไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `manifest.json` | MV3 manifest — YouTube only |
| `pot-interceptor.js` | MAIN world — ดัก po_token จาก XHR/fetch ของ YouTube |
| `content.js` | หน้าเว็บ — ดึงซับ, แปล, ตารางเวลา, เล่นเสียง, ducking, overlay, ปุ่มวุ้นบนแถบเครื่องเล่น |
| `content.css` | สไตล์ overlay + ปุ่มวุ้นบนแถบเครื่องเล่น |
| `background.js` | Service worker — Google Translate (gtx) + TTS ฟรี (Google translate_tts) |
| `tests/` | สคริปต์ทดสอบ (test-network / test-browser / test-e2e-mock) — ไม่ได้ถูกโหลดเป็นส่วนหนึ่งของ extension |
| `popup.html/js/css` | หน้าต่างตั้งค่า + ปุ่มเริ่ม/หยุด |

## สำหรับนักพัฒนา

- ไม่ต้อง build ขั้นต่ำ — โหลด `Load unpacked` ได้เลย · `tests/` ใช้ `npm i` (puppeteer) แล้วรัน `node tests/test-e2e-mock.mjs`
- E2E นี้ทดสอบของจริงเกือบทั้งระบบ (gtx, TTS, scheduler, ducking, overlay) ยกเว้นดึงซับ timedtext ที่ต้อง mock เพราะ YouTube บล็อก browser อัตโนมัติ — รันถี่เกินไปจะโดน rate limit ของ Google เอง
- โครงการนี้เขียนควบคู่กับ [Claude Code](https://claude.com/claude-code) · สัญญาอนุญาต [MIT](LICENSE)
