(() => {
  // Giao diện gọn cho freemp3haven.com (chuyển từ extension "FreeMP3Haven Clean View") + đổi màu theo chủ đề app.
  // Chạy ở mọi khung: trang chính freemp3haven và các iframe nhúng bên trong nó (ytgoconverter / bela.ytapi.cc).
  if (window.__fmhInstalled) return;
  const FMH = /(^|\.)freemp3haven\.com$/i;
  const isMain = window.self === window.top && FMH.test(location.hostname);
  let isInner = false;
  if (window.self !== window.top) {
    try { for (const o of (location.ancestorOrigins || [])) { if (/freemp3haven\.com/i.test(o)) isInner = true; } } catch (e) {}
    if (!isInner && /freemp3haven\.com/i.test(document.referrer || '')) isInner = true;
    if (!isInner && /ytgoconverter\.net$|ytapi\.cc$/i.test(location.hostname)) isInner = true;
  }
  if (!isMain && !isInner) return;
  window.__fmhInstalled = true;

  const accent = /^#[0-9a-f]{6}$/i.test(window.__vzAccent || '') ? window.__vzAccent : '#8ef0d1';
  const rgb = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16)).join(', ');
  const vars = `html.fmh-clean-mode{--fa:${accent};--frgb:${rgb};--fbg:#080b0e;--ftx:#aeb7c2;}`;

  // ===== Trang chính: ẩn mọi thứ trừ khối tìm kiếm + kết quả (giống extension) =====
  const mainCss = `
html.fmh-clean-mode body *:not(section.hero):not(#resultsMount):not(:has(section.hero, #resultsMount)):not(section.hero *):not(#resultsMount *){display:none !important;}
html.fmh-clean-mode section.hero .studio-panel,
html.fmh-clean-mode section.hero .trust-strip,
html.fmh-clean-mode section.hero .hero-kicker,
html.fmh-clean-mode section.hero #heroTitle,
html.fmh-clean-mode section.hero .hero-lead,
html.fmh-clean-mode section.hero #form_text,
html.fmh-clean-mode section.hero .quick-searches,
html.fmh-clean-mode #resultsMount .results-subtitle,
html.fmh-clean-mode .fb-tabs,
html.fmh-clean-mode .result-note{display:none !important;}
html.fmh-clean-mode section.hero .hero-grid{grid-template-columns:1fr !important;}
html.fmh-clean-mode body{padding-top:16px !important;padding-bottom:24px !important;}

/* ===== Chủ đề app: nền tối, một màu chủ đạo, góc vuông, viền mảnh ===== */
html.fmh-clean-mode, html.fmh-clean-mode body{background:var(--fbg) !important;background-image:none !important;color:var(--ftx) !important;}
html.fmh-clean-mode *{box-shadow:none !important;text-shadow:none !important;}
html.fmh-clean-mode .search-panel, html.fmh-clean-mode .results-card, html.fmh-clean-mode .results-shell,
html.fmh-clean-mode .search-box, html.fmh-clean-mode .result-card, html.fmh-clean-mode .embed-card{
  background:transparent !important;background-image:none !important;border:1px solid rgba(var(--frgb),.55) !important;border-radius:0 !important;}
html.fmh-clean-mode .search-panel:before{display:none !important;}
html.fmh-clean-mode .search-input{background:transparent !important;color:#fff !important;border:1px solid rgba(var(--frgb),.55) !important;border-radius:0 !important;}
html.fmh-clean-mode .search-input:focus{border-color:var(--fa) !important;outline:0 !important;}
html.fmh-clean-mode .search-input::placeholder{color:var(--ftx) !important;opacity:.6;}
html.fmh-clean-mode .search-submit, html.fmh-clean-mode .download, html.fmh-clean-mode .player{
  background:rgba(var(--frgb),.18) !important;color:var(--fa) !important;border:1px solid var(--fa) !important;border-radius:0 !important;font-weight:600 !important;}
html.fmh-clean-mode .player{background:transparent !important;}
html.fmh-clean-mode .search-submit:active, html.fmh-clean-mode .download:active, html.fmh-clean-mode .player:active{background:var(--fa) !important;color:var(--fbg) !important;}
html.fmh-clean-mode .results-title, html.fmh-clean-mode h1, html.fmh-clean-mode h2, html.fmh-clean-mode h3{color:var(--fa) !important;}
html.fmh-clean-mode .results-count, html.fmh-clean-mode .result-meta, html.fmh-clean-mode .result-index{color:var(--ftx) !important;}
html.fmh-clean-mode .result-title, html.fmh-clean-mode .embed-card strong{color:#fff !important;}
html.fmh-clean-mode .result-thumb, html.fmh-clean-mode .thumb-fallback, html.fmh-clean-mode .result-thumb img{border-radius:0 !important;border:1px solid rgba(var(--frgb),.55) !important;}
html.fmh-clean-mode .result-card:hover{border-color:var(--fa) !important;}
html.fmh-clean-mode a{color:var(--fa) !important;}
html.fmh-clean-mode ::selection{background:rgba(var(--frgb),.4);}

/* ----- Ô "Đang tìm kiếm" ----- */
html.fmh-clean-mode .loading-box{background:transparent !important;color:var(--fa) !important;border:1px solid rgba(var(--frgb),.55) !important;border-radius:0 !important;padding:10px 12px !important;font-size:14px !important;text-align:center;}
html.fmh-clean-mode .error-card{color:var(--ftx) !important;}

/* ----- Kết quả: gọn, một màu, góc vuông ----- */
html.fmh-clean-mode .results-shell, html.fmh-clean-mode .results-card{border:0 !important;padding:0 !important;background:transparent !important;}
html.fmh-clean-mode .results-head{border-color:rgba(var(--frgb),.35) !important;padding-bottom:10px !important;gap:8px !important;}
html.fmh-clean-mode .results-title{font-size:15px !important;line-height:1.4 !important;font-weight:600 !important;color:var(--fa) !important;}
html.fmh-clean-mode .results-count{background:transparent !important;border:1px solid rgba(var(--frgb),.55) !important;border-radius:0 !important;color:var(--ftx) !important;font-size:12px !important;font-weight:500 !important;min-height:26px !important;padding:0 10px !important;}
html.fmh-clean-mode .results-list{gap:10px !important;}
html.fmh-clean-mode .result-card{grid-template-columns:88px minmax(0,1fr) !important;padding:10px !important;gap:10px !important;align-items:start !important;}
html.fmh-clean-mode .result-index{display:none !important;}
html.fmh-clean-mode .result-title{font-size:14px !important;font-weight:600 !important;line-height:1.35 !important;color:#fff !important;}
html.fmh-clean-mode .result-meta{font-size:12px !important;line-height:1.4 !important;margin-top:4px !important;color:var(--ftx) !important;}
html.fmh-clean-mode .result-actions{grid-column:1 / -1 !important;display:grid !important;grid-template-columns:1fr 1fr !important;gap:8px !important;}
html.fmh-clean-mode .result-actions .download, html.fmh-clean-mode .result-actions .player{min-height:38px !important;font-size:13px !important;}
html.fmh-clean-mode .result-slot{grid-column:1 / -1 !important;}
html.fmh-clean-mode .embed-card{padding:0 !important;border:0 !important;background:transparent !important;}
html.fmh-clean-mode .embed-card iframe{border-radius:0 !important;background:transparent !important;}
html.fmh-clean-mode .embed-card > strong{display:block;margin:6px 0 !important;color:var(--fa) !important;font-size:14px;font-weight:600;}
`;

  // ===== Khung nhúng (bảng tải): ẩn tab Audio/Video + đổi màu =====
  const innerCss = `
html.fmh-clean-mode .fb-tabs{display:none !important;}
html.fmh-clean-mode, html.fmh-clean-mode body{background:var(--fbg) !important;background-image:none !important;color:var(--ftx) !important;}
html.fmh-clean-mode *{box-shadow:none !important;text-shadow:none !important;border-radius:0 !important;}
html.fmh-clean-mode div, html.fmh-clean-mode ul, html.fmh-clean-mode li, html.fmh-clean-mode header, html.fmh-clean-mode section, html.fmh-clean-mode main{background:transparent !important;background-image:none !important;}
html.fmh-clean-mode h1, html.fmh-clean-mode h2, html.fmh-clean-mode h3{color:var(--fa) !important;font-size:15px !important;font-weight:600 !important;}
html.fmh-clean-mode .fb-item{border:1px solid rgba(var(--frgb),.35) !important;margin-bottom:8px !important;}
html.fmh-clean-mode .fb-item.fb-open{border-color:var(--fa) !important;}
html.fmh-clean-mode .fb-list{padding:0 !important;margin:0 !important;list-style:none;}
html.fmh-clean-mode .fb-qn{color:#fff !important;}
html.fmh-clean-mode .fb-sub, html.fmh-clean-mode .fb-sr, html.fmh-clean-mode .fb-desc, html.fmh-clean-mode .fb-dur, html.fmh-clean-mode .fb-tk span, html.fmh-clean-mode .fb-chip{color:var(--ftx) !important;}
html.fmh-clean-mode .fb-tile{background:transparent !important;border:1px solid rgba(var(--frgb),.55) !important;color:var(--fa) !important;}
html.fmh-clean-mode .fb-tile svg, html.fmh-clean-mode .fb-tile svg path{stroke:var(--fa) !important;}
html.fmh-clean-mode .fb-m i{background:rgba(var(--frgb),.25) !important;}
html.fmh-clean-mode .fb-m i.on{background:var(--fa) !important;}
html.fmh-clean-mode .fb-fill{background:rgba(var(--frgb),.18) !important;}
html.fmh-clean-mode .fb-line{background:var(--fa) !important;}
html.fmh-clean-mode .fb-kick, html.fmh-clean-mode .fb-kick *{color:var(--fa) !important;stroke:var(--fa) !important;}
html.fmh-clean-mode .fb-fs, html.fmh-clean-mode .fb-fsel{color:var(--fa) !important;background:transparent !important;border:0 !important;}
html.fmh-clean-mode .fb-fs svg, html.fmh-clean-mode .fb-fs svg path{stroke:var(--fa) !important;}
html.fmh-clean-mode .fb-btn{background:transparent !important;color:var(--fa) !important;border:1px solid var(--fa) !important;}
html.fmh-clean-mode .fb-btn.fb-ok, html.fmh-clean-mode .fb-btn.fb-dl, html.fmh-clean-mode .fb-btn.fb-go{background:rgba(var(--frgb),.18) !important;}
html.fmh-clean-mode .fb-btn:active{background:var(--fa) !important;color:var(--fbg) !important;}
html.fmh-clean-mode .fb-btn svg, html.fmh-clean-mode .fb-btn svg path, html.fmh-clean-mode .fb-btn svg circle{stroke:currentColor !important;}
html.fmh-clean-mode .fb-trk{background:transparent !important;border:1px solid rgba(var(--frgb),.35) !important;}
html.fmh-clean-mode .fb-sel{background:rgba(var(--frgb),.25) !important;border-color:var(--fa) !important;}
html.fmh-clean-mode .fb-h{background:var(--fa) !important;}
html.fmh-clean-mode .fb-tp{background:var(--fa) !important;color:var(--fbg) !important;}
html.fmh-clean-mode .fb-rul i{background:rgba(var(--frgb),.45) !important;}
html.fmh-clean-mode .fb-fd{border:1px solid rgba(var(--frgb),.55) !important;background:transparent !important;}
html.fmh-clean-mode .fb-fd span, html.fmh-clean-mode .fb-fd svg{color:var(--ftx) !important;stroke:var(--ftx) !important;}
html.fmh-clean-mode .fb-fd input, html.fmh-clean-mode .fb-fd select{color:#fff !important;background:transparent !important;border:0 !important;}
html.fmh-clean-mode .fb-fd select option{background:#080b0e !important;color:#fff !important;}
html.fmh-clean-mode .fb-item::before, html.fmh-clean-mode .fb-item::after, html.fmh-clean-mode .fb-row::before, html.fmh-clean-mode .fb-row::after, html.fmh-clean-mode .fb-drw::before, html.fmh-clean-mode .fb-drw::after{background:var(--fa) !important;border-color:var(--fa) !important;}
html.fmh-clean-mode .fb-th, html.fmh-clean-mode .fb-drw{border-color:rgba(var(--frgb),.25) !important;}
`;

  // ===== Co giãn chiều cao khung tải (trang gốc cố định 540px nên phần Trim bị cắt, không cuộn được) =====
  // bela.ytapi.cc đo chiều cao nội dung -> báo cho ytgoconverter.net -> chuyển tiếp lên freemp3haven -> đặt lại chiều cao iframe.
  if (isInner) {
    const host = location.hostname;
    if (/ytapi\.cc$/i.test(host)) {
      let lastH = 0;
      const measure = () => {
        const b = document.body;
        if (!b) return;
        let max = 0;
        const base = window.scrollY || 0;
        b.querySelectorAll('*').forEach(e => { const r = e.getBoundingClientRect(); if (r.height && r.bottom + base > max) max = r.bottom + base; });
        const h = Math.ceil(max) + 12;
        if (Math.abs(h - lastH) > 3) { lastH = h; try { window.parent.postMessage({ fmhH: h }, '*'); } catch (e) {} }
      };
      setInterval(measure, 400);
      window.addEventListener('load', measure);
    } else if (/ytgoconverter\.net$/i.test(host)) {
      window.addEventListener('message', e => {
        if (e.data && typeof e.data.fmhH === 'number') { try { window.parent.postMessage({ fmhH: e.data.fmhH }, '*'); } catch (x) {} }
      });
    }
  }
  if (isMain) {
    window.addEventListener('message', e => {
      if (!e.data || typeof e.data.fmhH !== 'number') return;
      document.querySelectorAll('.embed-card iframe').forEach(f => {
        if (f.contentWindow === e.source) { f.style.setProperty('height', Math.max(200, e.data.fmhH) + 'px', 'important'); f.setAttribute('scrolling', 'no'); }
      });
    });
  }

  const css = vars + (isMain ? mainCss : innerCss);
  let style = null;
  function ensure() {
    const el = document.documentElement;
    if (!el) return false;
    if (!style || !style.isConnected) {
      style = style || document.createElement('style');
      style.textContent = css;
      (document.head || el).appendChild(style);
    }
    if (!el.classList.contains('fmh-clean-mode')) el.classList.add('fmh-clean-mode');
    return true;
  }

  // ===== Việt hóa chữ (như extension) =====
  function setProp(id, prop, val) {
    const el = document.getElementById(id);
    if (el && el[prop] !== val) el[prop] = val;
  }
  function texts() {
    if (!isMain) return;
    setProp('load', 'textContent', 'Đang tìm kiếm');
    setProp('button', 'textContent', 'Tìm kiếm');
    setProp('query', 'placeholder', 'Nhập tên bài hát');
    const t = document.querySelector('#resultsMount .results-title');
    if (t) { const n = t.textContent.replace(/^Results for\s+/i, 'Kết quả cho '); if (n !== t.textContent) t.textContent = n; }
    const c = document.querySelector('#resultsMount .results-count');
    if (c) { const n = c.textContent.replace(/^(\d+)\s+found$/i, 'Tìm thấy $1 kết quả'); if (n !== c.textContent) c.textContent = n; }
  }


  // ===== Quét màu: phần tử nào trang tô màu rực (xanh lá, xanh dương...) thì đổi sang màu chủ đạo =====
  function sat(c) {
    const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+))?/.exec(c || '');
    if (!m) return null;
    const r = +m[1], g = +m[2], b = +m[3], a = m[4] === undefined ? 1 : +m[4];
    if (a < 0.05) return null;
    return { r, g, b, a, s: Math.max(r, g, b) - Math.min(r, g, b) };
  }
  const ar = parseInt(accent.slice(1, 3), 16), ag = parseInt(accent.slice(3, 5), 16), ab = parseInt(accent.slice(5, 7), 16);
  const isAccent = k => Math.abs(k.r - ar) < 30 && Math.abs(k.g - ag) < 30 && Math.abs(k.b - ab) < 30;
  function recolor() {
    document.querySelectorAll('body *').forEach(el => {
      const cs = getComputedStyle(el);
      let k = sat(cs.color);
      if (k && k.s > 35 && !isAccent(k)) el.style.setProperty('color', 'var(--fa)', 'important');
      k = sat(cs.backgroundColor);
      if (k && k.s > 35 && !isAccent(k)) el.style.setProperty('background-color', 'rgba(var(--frgb),' + (k.a > 0.8 ? 0.45 : 0.25) + ')', 'important');
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        k = sat(cs['border' + side + 'Color']);
        if (k && k.s > 35 && !isAccent(k) && parseFloat(cs['border' + side + 'Width']) > 0) el.style.setProperty('border-' + side.toLowerCase() + '-color', 'var(--fa)', 'important');
      }
      if (el instanceof SVGElement) {
        k = sat(cs.stroke); if (k && k.s > 35 && !isAccent(k)) el.style.setProperty('stroke', 'var(--fa)', 'important');
        k = sat(cs.fill); if (k && k.s > 35 && !isAccent(k)) el.style.setProperty('fill', 'var(--fa)', 'important');
      }
    });
  }

  let scheduled = false;
  function run() { scheduled = false; if (ensure()) { texts(); if (!isMain) { try { recolor(); } catch (e) {} } } }
  function schedule() { if (scheduled) return; scheduled = true; requestAnimationFrame(run); }
  function boot() {
    if (!ensure()) { setTimeout(boot, 5); return; }
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    schedule();
  }
  boot();
  document.addEventListener('DOMContentLoaded', schedule);
  window.addEventListener('load', schedule);
  setInterval(run, 700); // lưới an toàn: trang gỡ class/style thì cài lại
})();
