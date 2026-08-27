/* debug-transcript.mjs — get_transcript (innertube) ใช้ได้ใน env นี้ไหม */
import puppeteer from "puppeteer";
import { setTimeout as sleep } from "node:timers/promises";

const EXT_DIR = "D:/repo/yt-dubber";
const VIDEO = "https://www.youtube.com/watch?v=9iMGFqMmUFs";

const browser = await puppeteer.launch({
  headless: false, defaultViewport: null,
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
    "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-size=1280,860"],
});

try {
  const page = (await browser.pages())[0];
  await page.setCookie({ name: "SOCS", value: "CAI", domain: ".youtube.com", path: "/" });
  await page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(8000);

  const out = await page.evaluate(async (videoId) => {
    const cfg = window.ytcfg && (window.ytcfg.data_ || window.ytcfg.get && window.ytcfg);
    const key = window.ytcfg && window.ytcfg.get ? window.ytcfg.get("INNERTUBE_API_KEY") : null;
    const ctx = window.ytcfg && window.ytcfg.get ? window.ytcfg.get("INNERTUBE_CONTEXT") : null;
    if (!key || !ctx) return { error: "ไม่ได้ ytcfg" };

    // params protobuf: field1=videoId, field2=1(=asr?), field3=1 — เขียนเองแบบ manual
    const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
    const enc = (field, s) => [field, s.length, ...[...s].map((c) => c.charCodeAt(0))];
    const varint = (field, n) => [field, n];
    const variants = {
      "f1 only": b64(enc(0x0a, videoId)),
      "f1+f2=1": b64([...enc(0x0a, videoId), ...varint(0x12, 1)]),
      "f1+f2=1+f3=1": b64([...enc(0x0a, videoId), ...varint(0x12, 1), ...varint(0x1a, 1)]),
    };

    const results = {};
    for (const [name, params] of Object.entries(variants)) {
      try {
        const r = await fetch(`/youtubei/v1/get_transcript?key=${key}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ context: ctx, params }),
        });
        const j = await r.json().catch(() => null);
        let segs = 0, sample = "";
        try {
          const actions = j.actions[0].updateEngagementPanelAction.content.transcriptRenderer
            .content.transcriptSearchPanelRenderer.body.transcriptSegmentListRenderer
            .initialSegments;
          segs = actions.length;
          const first = actions[0].transcriptSegmentRenderer;
          sample = (first.snippet.runs[0].text || "").slice(0, 60) + ` @${first.startTimeText.simpleText}`;
        } catch (e) { sample = "โครงไม่ตรง: " + String(e).slice(0, 80); }
        results[name] = `HTTP ${r.status} segs=${segs} ${sample}`;
      } catch (e) {
        results[name] = "ERR " + String(e).slice(0, 100);
      }
    }
    return results;
  }, VIDEO.split("v=")[1]);

  console.log(JSON.stringify(out, null, 2));
} catch (e) {
  console.error("FAIL:", e.message);
} finally {
  await browser.close();
}
