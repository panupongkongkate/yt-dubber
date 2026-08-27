/* เช็คว่า node global WebSocket ส่ง custom UA ได้ไหม (ถ่ายทอด options ให้ undici จริง?) */
import crypto from "node:crypto";
const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const secs = Math.floor(Date.now() / 1000) + 11644473600;
const ticks = String(BigInt(secs - (secs % 300)) * 10_000_000n);
const gec = crypto.createHash("sha256").update(ticks + TOKEN).digest("hex").toUpperCase();
const url = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}`;

for (const label of ["เปล่า", "มี headers"]) {
  const ws = label === "เปล่า"
    ? new WebSocket(url)
    : new WebSocket(url, undefined, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0" } });
  const r = await new Promise((res) => {
    ws.onopen = () => { ws.close(); res("open ✓"); };
    ws.onerror = (e) => res("error: " + (e.message || e.error?.message || JSON.stringify(e.error || "?")));
    setTimeout(() => res("timeout"), 8000);
  });
  console.log(label, "→", r);
}
