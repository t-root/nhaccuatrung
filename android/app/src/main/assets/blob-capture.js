(() => {
  // Chạy trong MỌI khung (kể cả iframe tải của freemp3haven). Trang tải kiểu: fetch -> Blob -> <a download href="blob:..."> .click().
  // WebView không tự tải được blob: nên bắt lại, đọc nội dung và chuyển cho app qua cầu NhacBlob.
  if (window.__nbInstalled) return;
  window.__nbInstalled = true;
  const blobs = new Map();
  const origCreate = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const u = origCreate.apply(URL, arguments);
    try { if (obj instanceof Blob) blobs.set(u, obj); } catch (e) {}
    return u;
  };
  async function send(a) {
    const bridge = window.NhacBlob;
    if (!bridge) return false;
    const href = a.href;
    let blob = blobs.get(href);
    if (!blob) { try { blob = await (await fetch(href)).blob(); } catch (e) { return false; } }
    const id = String(Date.now()) + Math.random().toString(36).slice(2, 6);
    const name = a.getAttribute('download') || 'download';
    bridge.begin(id, name, blob.type || '');
    const CH = 384 * 1024;
    for (let off = 0; off < blob.size; off += CH) {
      const buf = await blob.slice(off, off + CH).arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      bridge.chunk(id, btoa(bin));
    }
    bridge.end(id);
    return true;
  }
  function isBlobDownload(a) {
    return a && a.tagName === 'A' && a.hasAttribute('download') && /^blob:/.test(a.href || '');
  }
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (isBlobDownload(this) && window.NhacBlob) { send(this); return; }
    return origClick.apply(this, arguments);
  };
  document.addEventListener('click', e => {
    const a = e.target && e.target.closest && e.target.closest('a[download]');
    if (isBlobDownload(a) && window.NhacBlob) { e.preventDefault(); e.stopImmediatePropagation(); send(a); }
  }, true);
})();

// ===== Chẩn đoán (hiện toast trong app) để biết nút Download trong iframe dừng ở bước nào =====
(() => {
  if (window.__nbDiag) return;
  window.__nbDiag = true;
  const log = m => { try { window.NhacBlob && window.NhacBlob.log && window.NhacBlob.log(String(m).slice(0, 160)); } catch (e) {} };
  const hostOf = u => { try { return new URL(u, location.href).host; } catch (e) { return String(u).slice(0, 40); } };
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('.fb-dl');
    if (b) log('Đã bấm Download (' + location.host + ')');
  }, true);
  const origOpen = window.open;
  window.open = function (u) {
    log('window.open → ' + (u ? hostOf(u) : 'trống'));
    return origOpen.apply(window, arguments);
  };
  const origFetch = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const p = origFetch.apply(this, arguments);
    if (!/google|doubleclick|gtag|_next|blob:/.test(url)) {
      p.then(r => { if (!r.ok) log('Lỗi ' + r.status + ' từ ' + hostOf(url)); }, err => log('Fetch lỗi ' + hostOf(url) + ': ' + (err && err.message)));
    }
    return p;
  };
})();
(() => {
  if (window.__nbDiag2) return;
  window.__nbDiag2 = true;
  const log = m => { try { window.NhacBlob && window.NhacBlob.log(String(m).slice(0, 140)); } catch (e) {} };
  window.addEventListener('error', e => log('JS lỗi: ' + e.message));
  window.addEventListener('unhandledrejection', e => log('Promise lỗi: ' + (e.reason && (e.reason.message || e.reason))));
  const o = window.open;
  window.open = function () { const r = o.apply(window, arguments); log('open() trả ' + (r ? 'cửa sổ' : 'NULL')); return r; };
  const oc = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    log('a.click ' + (this.hasAttribute('download') ? 'download ' : '') + String(this.href).slice(0, 40));
    return oc.apply(this, arguments);
  };
  log('diag sẵn sàng ' + location.host + (window.NhacBlob ? '' : ' (KHÔNG có cầu)'));
})();
