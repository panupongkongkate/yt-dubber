/* debug-transcript2.mjs — เก็บ params จริงจาก ytInitialData → ยิง get_transcript */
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

  const out = await page.evaluate(async () => {
    const key = window.ytcfg.get("INNERTUBE_API_KEY");
    const ctx = window.ytcfg.get("INNERTUBE_CONTEXT");
    // เก็บทุก params ใน ytInitialData ที่อยู่ใน engagement panel transcript
    const raw = JSON.stringify(window.ytInitialData || {});
    const idx = raw.indexOf("engagement-panel-searchable-transcript");
    const window_ = idx >= 0 ? raw.slice(Math.max(0, idx - 200), idx + 3000) : raw;
    const paramsList = [...window_.matchAll(/"params":"([^"]+)"/g)].map((m) => m[1]);
    const uniq = [...new Set(paramsList)];
    const results = { panelFound: idx >= 0, paramsCount: uniq.length, tries: {} };
    for (const p of uniq.slice(0, 5)) {
      try {
        const r = await fetch(`/youtubei/v1/get_transcript?key=${key}`, {
          method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ context: ctx, params: p }),
        });
        const text = await r.text();
        let segs = 0, sample = "";
        try {
          const j = JSON.parse(text);
          const list = j.actions[0].updateEngagementPanelAction.content.transcriptRenderer
            .content.transcriptSearchPanelRenderer.body.transcriptSegmentListRenderer.initialSegments;
          segs = list.length;
          const f = list[0].transcriptSegmentRenderer;
          sample = f.snippet.runs[0].text.slice(0, 50) + ` @${f.startTimeText.simpleText}`;
        } catch (e) { sample = text.slice(0, 80); }
        results.tries[p.slice(0, 20) + "…"] = `HTTP ${r.status} ${text.length}B segs=${segs} :: ${sample}`;
      } catch (e) { results.tries[p.slice(0, 20) + "…"] = "ERR " + String(e).slice(0, 80); }
    }
    return results;
  });

  console.log(JSON.stringify(out, null, 2));
} catch (e) {
  console.error("FAIL:", e.message);
} finally {
  await browser.close();
}
