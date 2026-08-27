/* pot-interceptor.js — รันใน MAIN world ก่อนหน้าโหลดเสร็จ
 * หน้าที่: ดัก XHR/fetch ที่ YouTube ยิงเอง แล้วดูด param `pot` (po_token)
 * ออกมาส่งให้ content script ผ่าน CustomEvent + postMessage (สองทาง กันโลกจิตวิญญาณ isolation)
 */
(() => {
  if (window.__dubPotInstalled) return;
  window.__dubPotInstalled = true;

  let lastToken = null;

  const emit = (token) => {
    if (!token || token === lastToken) return;
    lastToken = token;
    try {
      window.dispatchEvent(new CustomEvent("dub:pot", { detail: token }));
    } catch (e) { /* ไม่มีอะไรต้องทำ */ }
    try {
      window.postMessage({ source: "dub-pot-interceptor", pot: token }, location.origin);
    } catch (e) { /* ไม่มีอะไรต้องทำ */ }
  };

  const sniff = (url) => {
    if (typeof url !== "string" || !url) return;
    try {
      const pot = new URL(url, location.origin).searchParams.get("pot");
      if (pot) emit(pot);
    } catch (e) { /* URL แปลกๆ ข้ามไป */ }
  };

  // ดัก XMLHttpRequest (YouTube ยิง timedtext ผ่าน XHR)
  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    sniff(url);
    return xhrOpen.call(this, method, url, ...rest);
  };

  // ดัก fetch ด้วย เผื่อ YouTube เปลี่ยนไปใช้ fetch
  const origFetch = window.fetch;
  window.fetch = function (input, ...rest) {
    if (typeof input === "string") sniff(input);
    else if (input && typeof input.url === "string") sniff(input.url);
    return origFetch.call(this, input, ...rest);
  };
})();
