/* render_icons.mjs — สร้าง icons/icon{16,32,48,128}.png โดยเรนเดอร์ JELLY_SVG
 * จาก content.js ตรง ๆ (ไอคอนร้านค้าจะได้ตรงกับปุ่มวุ้นในแถบเครื่องเล่นเป๊ะ ๆ)
 * ต้องมี puppeteer ใน tests/ ก่อน (cd tests && npm i)
 * วิธีรัน: node tools/render_icons.mjs */
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const requireFromTests = createRequire(new URL("../tests/package.json", import.meta.url));
const puppeteer = requireFromTests("puppeteer");

// ดึงสตริง SVG จาก content.js มาใช้ตรง ๆ (ไม่ก๊อปซ้ำ กันไม่ตรงกัน)
const src = readFileSync(path.join(ROOT, "content.js"), "utf8");
const m = src.match(/const JELLY_SVG =([\s\S]*?);\n/);
if (!m) throw new Error("ไม่เจอ JELLY_SVG ใน content.js");
const svg = new Function(`return (${m[1]})`)();

const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setContent(
  `<head><style>html,body{margin:0;padding:0}svg{display:block;width:100vw;height:100vh}</style></head><body>${svg}</body>`,
);
mkdirSync(path.join(ROOT, "icons"), { recursive: true });

for (const size of [16, 32, 48, 128]) {
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  const buf = await page.screenshot({ omitBackground: true }); // พื้นหลังโปร่งใส
  const out = path.join(ROOT, "icons", `icon${size}.png`);
  writeFileSync(out, buf);
  console.log(`เขียน ${out} (${buf.length} bytes)`);
}
await browser.close();
