/* probe-tts.mjs — ลอง handshake หลายชุด header ตาม edge-tts ล่าสุด */
import https from "node:https";
import crypto from "node:crypto";

const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WIN_EPOCH = 11644473600;
const V = "143.0.3650.75";

function gec(skew) {
  const secs = Math.floor(Date.now() / 1000) + skew + WIN_EPOCH;
  const rounded = secs - (secs % 300);
  return crypto.createHash("sha256").update(String(BigInt(rounded) * 10_000_000n) + TOKEN).digest("hex").toUpperCase();
}

function once(skew, headers, label) {
  return new Promise((resolve) => {
    const path = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}` +
      `&Sec-MS-GEC=${gec(skew)}&Sec-MS-GEC-Version=1-${V}&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}`;
    const req = https.request({
      hostname: "speech.platform.bing.com", path,
      headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": crypto.randomBytes(16).toString("base64"), "Sec-WebSocket-Version": "13", ...headers },
    });
    const done = (s) => { req.destroy(); resolve(s); };
    req.on("response", (res) => { res.resume(); done(`HTTP ${res.statusCode}`); });
    req.on("upgrade", () => done("101 UPGRADED ✓"));
    req.on("error", (e) => resolve("err " + e.message));
    req.end();
    setTimeout(() => done("timeout"), 8000);
  });
}

const edgeHeaders = {
  "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`,
  "Accept-Encoding": "gzip, deflate, br, zstd",
  "Accept-Language": "en-US,en;q=0.9",
  Pragma: "no-cache",
  "Cache-Control": "no-cache",
  Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
};
console.log("เต็มชุด edge-tts:", await once(0, edgeHeaders));
console.log("แค่ UA จริง:", await once(0, { "User-Agent": edgeHeaders["User-Agent"] }));
console.log("แค่ Origin จริง:", await once(0, { Origin: edgeHeaders.Origin }));
console.log("เปล่าๆ:", await once(0, {}));
console.log("UA Chrome เปล่า 143 (แบบ SW):", await once(0, { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36" }));
console.log("UA Chrome เปล่า 140:", await once(0, { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" }));
