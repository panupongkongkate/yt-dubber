/* debug-ws.mjs — ยิง WebSocket handshake ดิบๆ เทียบ skew + header หลายแบบ */
import https from "node:https";
import crypto from "node:crypto";

const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WIN_EPOCH = 11644473600;

function gec(skew) {
  const secs = Math.floor(Date.now() / 1000) + skew + WIN_EPOCH;
  const rounded = secs - (secs % 300);
  const ticks = String(BigInt(rounded) * 10_000_000n);
  return crypto.createHash("sha256").update(ticks + TOKEN).digest("hex").toUpperCase();
}

function tryOnce(skew, extraHeaders) {
  return new Promise((resolve) => {
    const url =
      `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
      `?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${gec(skew)}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}`;
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": crypto.randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        ...extraHeaders,
      },
    });
    const done = (s) => { req.destroy(); resolve(s); };
    req.on("response", (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => done(`HTTP ${res.statusCode}${body ? " | " + body.slice(0, 120) : ""}`));
      res.resume();
    });
    req.on("upgrade", () => done("101 UPGRADED ✓"));
    req.on("error", (e) => resolve("err " + e.message));
    req.end();
    setTimeout(() => done("timeout"), 8000);
  });
}

const EXT = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Origin: "chrome-extension://jdiccldimpahbcfhbmnnjbclgnbnkgof",
};

for (const skew of [0, 300, -300, 600, -600, 900, -900, 3600, -3600]) {
  const r = await tryOnce(skew, {});
  console.log(`skew=${String(skew).padStart(5)}  ธรรมดา: ${r}`);
  if (r.includes("101")) break;
}
for (const skew of [0, 300, -300]) {
  const r = await tryOnce(skew, EXT);
  console.log(`skew=${String(skew).padStart(5)}  +UA+Origin: ${r}`);
  if (r.includes("101")) break;
}
process.exit(0);
