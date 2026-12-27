/* ONE-FILE: file này chạy 2 vai.
   - Trong trang web (có `document`)  -> chạy app nhạc như bình thường.
   - Trong service worker (không có `document`) -> chỉ xử lý nút "Lưu bài" trên thông báo.
   Nhờ vậy không cần thêm file sw.js riêng. */
if (typeof document === 'undefined') {
  const APP_CACHE = 'nhac-cua-trung-shell-v26'; // đổi số này mỗi khi sửa CSS/HTML để máy đã cài SW lấy bản mới
  const AUDIO_CACHE = 'nhac-cua-trung-audio-v1';
  const APP_ASSETS = ['./', './index.html', './styles.css', './app.js', './logo.png', './manifest.webmanifest'];
  // Chạy trong APK (origin localhost) thì SW không cần: asset đã nằm sẵn trong app, còn SW cache-first
  // sẽ giữ bản app.js/index.html cũ. Máy nào lỡ có SW cũ thì tự hủy: xóa cache, gỡ đăng ký, nạp lại trang.
  // Các listener này đăng ký trước và stopImmediatePropagation để phần SW của bản web bên dưới không chạy.
  if (self.location.hostname === 'localhost') {
    self.addEventListener('install', event => { event.stopImmediatePropagation(); event.waitUntil(self.skipWaiting()); });
    self.addEventListener('activate', event => {
      event.stopImmediatePropagation();
      event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.map(key => caches.delete(key)));
        await self.registration.unregister();
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach(client => client.navigate(client.url).catch(() => {}));
      })());
    });
    self.addEventListener('fetch', event => event.stopImmediatePropagation());
  }
  self.addEventListener('install', event => {
    event.waitUntil(
      caches.open(APP_CACHE)
        .then(cache => cache.addAll(APP_ASSETS))
        .catch(() => {})
        .then(() => self.skipWaiting())
    );
  });
  self.addEventListener('activate', event => event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('nhac-cua-trung-shell-') && key !== APP_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  ));
  self.addEventListener('message', event => {
    if (event.data?.type !== 'prefetch-audio') return;
    const urls = [...new Set(event.data.urls || [])].filter(url => /^https?:/i.test(url));
    event.waitUntil(caches.open(AUDIO_CACHE).then(async cache => {
      // Tải tuần tự từng URL một (không Promise.all song song), để chỉ bài
      // sắp nghe được chuẩn bị trước, không dồn tải cả loạt bài cùng lúc.
      for (const url of urls) {
        if (await cache.match(url)) continue;
        try {
          const response = await fetch(url, { cache: 'force-cache' });
          if (response.ok && response.status !== 206) await cache.put(url, response.clone()).catch(() => {});
        } catch { /* page-side IndexedDB remains the fallback */ }
      }
    }));
  });
  self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;
    if (request.destination === 'audio' && new URL(request.url).origin !== self.location.origin) {
      event.respondWith(caches.open(AUDIO_CACHE).then(cache => cache.match(request).then(cached => cached || fetch(request).then(response => {
        // Range requests từ thẻ <audio> trả về 206 Partial Content, mà Cache API không cho lưu
        // response dạng partial (cache.put sẽ throw "Partial response (status code 206) is unsupported").
        if (response.ok && response.status !== 206) cache.put(request, response.clone()).catch(() => {});
        return response;
      }))));
      return;
    }
    if (new URL(request.url).origin !== self.location.origin) return;
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok && response.status !== 206) caches.open(APP_CACHE).then(cache => cache.put(request, response.clone()).catch(() => {}));
        return response;
      }).catch(() => caches.match(request).then(cached => cached || Response.error()))
    );
  });
  self.addEventListener('notificationclick', event => {
    const action = event.action;          // '' = bấm thân thông báo, 'favorite' = bấm nút Lưu bài
    event.notification.close();
    event.waitUntil((async () => {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      list.forEach(client => client.postMessage({ type: 'notification-action', action }));
      if (!action) {
        const target = list.find(client => 'focus' in client);
        if (target) await target.focus();
        else await self.clients.openWindow('./');
      }
    })());
  });
} else {
const audio = document.querySelector('#audio');
audio.crossOrigin = 'anonymous';
const visualizerCanvas = document.querySelector('#audioVisualizer');
const visualizerState = document.querySelector('#visualizerState');
let audioContext = null;
let analyser = null;
let audioSource = null;
let frequencyData = null;
let waveformData = null;
let visualizerFrame = 0;
let visualizerPulse = 0;
let visualizerPeaks = [];
let visualizerVals = [];
let vizBassAvg = 0, vizLastBeat = 0, vizPrevT = 0, vizSpin = 0;
const vizShockwaves = [];
const vizBursts = [];
const visualizerParticles = Array.from({ length: 64 }, () => ({
  angle: Math.random() * Math.PI * 2,
  radius: 0.4 + Math.random() * 1.4,
  speed: 0.03 + Math.random() * 0.18,
  size: 1 + Math.random() * 2,
  phase: Math.random() * Math.PI * 2,
  type: Math.random() > 0.7 ? 'diamond' : 'dot'
}));
const els = {
  trackList: document.querySelector('#trackList'), empty: document.querySelector('#emptyState'),
  artistList: document.querySelector('#artistList'), playlistList: document.querySelector('#playlistList'), queueList: document.querySelector('#queueList'),
  search: document.querySelector('#searchInput'), sort: document.querySelector('#sortSelect'),
  pageTitle: document.querySelector('#pageTitle'), sectionTitle: document.querySelector('#sectionTitle'),
  stats: document.querySelector('#stats'), nowTitle: document.querySelector('#nowTitle'), nowArtist: document.querySelector('#nowArtist'),
  play: document.querySelector('#playButton'), progress: document.querySelector('#progress'), currentTime: document.querySelector('#currentTime'), duration: document.querySelector('#duration'),
  favorite: document.querySelector('#favoriteButton'), toast: document.querySelector('#toast')
};
/* Hồ sơ (profile): 'main' dùng kho gốc; các hồ sơ khác dùng kho riêng trong users/<tên>/ (bài, playlist, màu, trạng thái nghe đều tách riêng).
   Mật khẩu chỉ lưu dạng MD5. PWA đã cài thì nhớ hồ sơ trong localStorage của máy; trình duyệt thường chỉ nhớ trong phiên (sessionStorage). */
const PROFILES = {
  main: { root: '', brand: 'Nhạc Của Trung', color: '#8ef0d1', hash: 'b225d1363839928f646920ac9d1353b6' },
  bao: { root: 'users/bao/', brand: 'Nhạc Của Bảo', color: '#8ef0d1' },
  huan: { root: 'users/huan/', brand: 'Nhạc Của Huấn', color: '#8ef0d1' },
  nhu: { root: 'users/nhu/', brand: 'Nhạc Của Như', color: '#8ef0d1' }
};
// Trang con (/bao/, /huan/ - PWA riêng) đặt window.FORCE_PROFILE (và APP_BASE = '../'); APK từng nhãn cũng đặt FORCE_PROFILE trong index.html riêng: chỉ nhận mật khẩu của hồ sơ đó, và trang gốc thì chỉ nhận mật khẩu hồ sơ gốc.
const forcedProfile = window.FORCE_PROFILE && PROFILES[window.FORCE_PROFILE] ? window.FORCE_PROFILE : null;
const allowedProfiles = forcedProfile ? [] : ['main'];
const profileStorageKey = forcedProfile ? `giai-dieu-profile-${forcedProfile}` : 'giai-dieu-profile';
const isInstalledPwa = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isNativeApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const profileStore = isInstalledPwa ? localStorage : sessionStorage;
const savedProfile = isNativeApp ? 'main' : profileStore.getItem(profileStorageKey);
const hasSavedProfile = Boolean(savedProfile && allowedProfiles.includes(savedProfile));
const activeProfile = forcedProfile || (hasSavedProfile ? savedProfile : 'main');
const profileRoot = PROFILES[activeProfile].root;
const profileRootDepth = profileRoot.split('/').filter(Boolean).length;
document.title = PROFILES[activeProfile].brand;
document.querySelectorAll('.brand span:last-child').forEach(node => { node.textContent = PROFILES[activeProfile].brand; });
const profileSuffix = activeProfile === 'main' ? '' : `:${activeProfile}`;
const stateKey = 'giai-dieu-state-v1' + profileSuffix;
const libraryCacheKey = 'giai-dieu-library-cache-v1' + profileSuffix;
const themeColorKey = 'giai-dieu-theme-color-v1' + profileSuffix;
const defaultThemeColor = PROFILES[activeProfile].color;
// Khóa APK Nhạc Của Trung: lần đầu mở app hỏi mật khẩu (cùng mật khẩu với web), đúng thì nhớ vĩnh viễn trên máy. Chỉ áp dụng cho APK hồ sơ chính; web và các APK khác không đổi.
(function setupApkPasswordGate() {
  if (!isNativeApp || activeProfile !== 'main' || forcedProfile) return;
  const gateKey = 'nct-apk-unlocked-v1';
  const expected = PROFILES.main.hash;
  if (localStorage.getItem(gateKey) === expected) return;
  const accent = localStorage.getItem(themeColorKey) || defaultThemeColor;
  const gate = document.createElement('div');
  gate.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#080b0e;padding:24px;box-sizing:border-box';
  gate.innerHTML = '<form style="width:100%;max-width:320px;display:flex;flex-direction:column;gap:14px;text-align:center" autocomplete="off">'
    + '<input type="password" placeholder="Mật khẩu" autocomplete="off" style="width:100%;box-sizing:border-box;padding:13px 14px;font-size:16px;color:#fff;background:transparent;border:1px solid ' + accent + ';border-radius:0;outline:0;text-align:center">'
    + '<p style="margin:0;min-height:18px;font-size:13px;color:#ff6b6b"></p>'
    + '<button type="submit" style="padding:13px;font-size:16px;font-weight:700;color:#080b0e;background:' + accent + ';border:0;border-radius:0">OK</button></form>';
  document.body.appendChild(gate);
  const input = gate.querySelector('input'), error = gate.querySelector('p');
  setTimeout(() => input.focus(), 200);
  gate.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    if (md5(input.value) === expected) { localStorage.setItem(gateKey, expected); gate.remove(); return; }
    error.textContent = 'Mật khẩu không đúng.'; input.value = ''; input.focus();
  });
})();
const audioExtensions = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac']);
const colors = ['coral', 'blue', 'gold'];
let seedTracks = [];
let artistKeeps = []; // nghệ sĩ có file giữ chỗ .gitkeep (tạo ra mà chưa/không có bài)
let currentTrack = null;
let view = { type: 'all', value: '' };
let queue = [];
let queueIndex = -1;
let queueRepeatLimit = 0;
let queueRepeatRemaining = 0;
let repeatMode = 'off';
let playlistRepeat = true;
let playbackSource = 'none';
let playGeneration = 0;
function sourceForView() { return view.type === 'playlist' ? 'playlist' : view.type === 'folder' ? 'artist' : 'collection'; }
function repeatsBySource(source) { return source === 'playlist' || source === 'artist'; }
let audioErrorGeneration = 0;
let shuffle = false;
let canWrite = false;
let state = readState();
let toastTimer;
let uploadFolderResolve = null;
let pendingArtistUpload = '';
const durationPromises = new Map();
const audioSourceCache = new Map();
const prefetchPromises = new Map();
let audioDbPromise = null;
const playRetryDelays = [0, 700, 1800];
let githubRepo = null;
let githubBranch = 'main';
let libraryFromCache = false;   // true khi danh sách đang hiển thị là bản đã lưu (do chưa có mạng)
// fetch có giới hạn thời gian: mạng yếu/treo thì bỏ sớm để rơi về danh sách đã lưu thay vì chờ mãi.
function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}
let thirdPat = '';
function readState() {
  // artistOrder: { tênNghệSĩ: [tênFile.mp3, ...] } — thứ tự bài của từng nghệ sĩ; artistOrderPending: nghệ sĩ đã đổi thứ tự ở máy nhưng chưa đẩy lên GitHub xong.
  try { return Object.assign({ hidden: [], favorites: [], recent: [], playlists: [], artistOrder: {}, artistOrderPending: [] }, JSON.parse(localStorage.getItem(stateKey) || '{}')); }
  catch { return { hidden: [], favorites: [], recent: [], playlists: [], artistOrder: {}, artistOrderPending: [] }; }
}
function saveState() { localStorage.setItem(stateKey, JSON.stringify(state)); }
/* ============================================================
   KHÔI PHỤC PHÁT NHẠC SAU KHI TAB BỊ "ĐÁNH THỨC LẠI"
   ------------------------------------------------------------
   Trình duyệt mobile (đặc biệt Android Chrome/iOS Safari) có thể âm thầm
   dỡ (reload) tab đã đứng yên/tạm dừng quá lâu ở nền để giải phóng bộ nhớ,
   xoá sạch toàn bộ biến JS (queue, currentTrack...) trong khi thông báo
   media (lock screen / thanh thông báo) vẫn còn hiển thị bài cũ. Lúc đó
   bấm Play/Next/Previous trên thông báo sẽ không có tác dụng gì vì queue
   rỗng và audio.src trống. Lưu lại vị trí + hàng đợi để nạp lại (không tự
   phát) ngay khi trang tải xong, giúp các nút đó hoạt động trở lại. */
const playbackStateKey = 'giai-dieu-playback-v1' + profileSuffix;
function savePlaybackState() {
  try {
    localStorage.setItem(playbackStateKey, JSON.stringify({
      trackId: currentTrack ? currentTrack.id : null,
      queueIds: queue.map(item => item.id),
      queueIndex,
      position: audio.currentTime || 0,
      playbackSource, repeatMode, shuffle, playlistRepeat
    }));
  } catch { /* bỏ qua nếu localStorage đầy/bị chặn */ }
}
function readPlaybackState() {
  try { return JSON.parse(localStorage.getItem(playbackStateKey) || 'null'); }
  catch { return null; }
}
async function restorePlaybackState() {
  const saved = readPlaybackState();
  if (!saved?.trackId) return;
  const track = seedTracks.find(item => item.id === saved.trackId);
  if (!track) return;
  const restoredQueue = (saved.queueIds || []).map(id => seedTracks.find(item => item.id === id)).filter(Boolean);
  queue = restoredQueue.length ? restoredQueue : [track];
  queueIndex = Math.max(0, queue.findIndex(item => item.id === track.id));
  currentTrack = track;
  playbackSource = saved.playbackSource || playbackSource;
  repeatMode = saved.repeatMode || repeatMode;
  shuffle = Boolean(saved.shuffle);
  updateShuffleIndicator();
  playlistRepeat = saved.playlistRepeat !== false;
  try {
    audio.src = await fileUrl(track);
    audio.preload = 'auto';
    audio.load();
    const restorePosition = () => {
      if (Number.isFinite(saved.position) && saved.position > 0) audio.currentTime = saved.position;
      audio.removeEventListener('loadedmetadata', restorePosition);
    };
    audio.addEventListener('loadedmetadata', restorePosition);
  } catch { /* không tải được nguồn phát ngay, bấm Play sẽ tự tải lại qua playTrack */ }
  syncMediaSession();
  updatePlayer();
  renderAll();
}
function saveLibraryCache() {
  try { localStorage.setItem(libraryCacheKey, JSON.stringify({ seedTracks, artistKeeps, githubRepo, githubBranch })); }
  catch { /* bỏ qua nếu bộ nhớ đầy */ }
}
function readLibraryCache() {
  try { return JSON.parse(localStorage.getItem(libraryCacheKey) || 'null'); }
  catch { return null; }
}
function normalizeThemeColor(value) {
  const raw = String(value || '').trim().replace(/^#/, '');
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return '';
  const expanded = raw.length === 3 ? raw.split('').map(char => char + char).join('') : raw;
  return `#${expanded.toLowerCase()}`;
}
function themeColorRgb(color) {
  const hex = color.slice(1);
  return `${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)}`;
}
function accentRgba(alpha) {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim() || '142, 240, 209';
  return `rgba(${rgb}, ${alpha})`;
}
function applyThemeColor(color, persist = true) {
  const normalized = normalizeThemeColor(color) || defaultThemeColor;
  const root = document.documentElement;
  root.style.setProperty('--coral', normalized);
  root.style.setProperty('--blue', normalized);
  root.style.setProperty('--peach', normalized);
  root.style.setProperty('--accent-rgb', themeColorRgb(normalized));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', normalized);
  if (persist) localStorage.setItem(themeColorKey, normalized);
  return normalized;
}
applyThemeColor(localStorage.getItem(themeColorKey) || defaultThemeColor, false);
async function syncThemeColorToGitHub(color) {
  if (!canWrite) throw new Error('Mở quyền chỉnh sửa để lưu màu lên GitHub.');
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const tokenValue = getGitHubToken();
  if (!tokenValue) throw new Error('Chưa có quyền chỉnh sửa để lưu màu.');
  const path = `${profileRoot}theme.json`;
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const endpoint = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${encodedPath}`;
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${tokenValue}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const existing = await fetch(`${endpoint}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
  let sha;
  if (existing.ok) sha = (await existing.json()).sha;
  else if (existing.status !== 404) throw new Error('Không đọc được cấu hình màu.');
  const content = JSON.stringify({ color }, null, 2);
  const body = { message: `Update theme color: ${color}`, content: base64FromBytes(new TextEncoder().encode(content)), branch: githubBranch };
  if (sha) body.sha = sha;
  const response = await fetch(endpoint, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error('Không lưu được màu chủ đạo.');
}
async function squashDefaultBranchHistory() {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  if (!thirdPat) throw new Error('Chưa tải được khóa GitHub để dọn lịch sử.');
  const token = getGitHubToken();
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `token ${token}`,
    'X-GitHub-Api-Version': '2022-11-28'
  };
  const api = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}`;
  const getJson = async (url, failureMessage) => {
    const response = await fetch(url, { headers, cache: 'no-store' });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json()).message || ''; } catch {}
      throw new Error(detail ? `${failureMessage} (${detail})` : failureMessage);
    }
    return response.json();
  };

  const repository = await getJson(api, 'Không đọc được thông tin repository GitHub.');
  const defaultBranch = repository.default_branch;
  if (!defaultBranch) throw new Error('Không xác định được nhánh mặc định GitHub.');
  githubBranch = defaultBranch;
  const encodedBranch = defaultBranch.split('/').map(encodeURIComponent).join('/');
  const ref = await getJson(`${api}/git/ref/heads/${encodedBranch}`, 'Không đọc được đầu nhánh mặc định.');
  if (!ref.object?.sha) throw new Error('Nhánh mặc định không có commit hợp lệ.');
  if (!ref.url) throw new Error('GitHub không trả về URL ref để cập nhật nhánh.');
  const currentCommit = await getJson(`${api}/git/commits/${encodeURIComponent(ref.object.sha)}`, 'Không đọc được commit hiện tại.');
  if (!currentCommit.tree?.sha) throw new Error('Commit hiện tại không có tree hợp lệ.');

  const commitResponse = await fetch(`${api}/git/commits`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Clear history (new root commit)',
      tree: currentCommit.tree.sha,
      parents: []
    })
  });
  if (!commitResponse.ok) {
    let detail = '';
    try { detail = (await commitResponse.json()).message || ''; } catch {}
    throw new Error(detail ? `Không tạo được commit gốc mới (${detail})` : 'Không tạo được commit gốc mới.');
  }
  const newCommit = await commitResponse.json();
  if (!newCommit.sha) throw new Error('GitHub không trả về mã commit mới.');

  const updateResponse = await fetch(ref.url, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: newCommit.sha, force: true })
  });
  if (!updateResponse.ok) {
    let detail = '';
    try { detail = (await updateResponse.json()).message || ''; } catch {}
    if (updateResponse.status === 404) {
      throw new Error(`GitHub trả 404 khi cập nhật nhánh "${defaultBranch}". Hãy kiểm tra token GitHub có quyền Contents: write và được cấp quyền với repository này${detail ? ` (${detail})` : ''}. Commit mới đã được tạo nhưng chưa gắn vào nhánh.`);
    }
    throw new Error(detail ? `Không cập nhật được nhánh mặc định (HTTP ${updateResponse.status}: ${detail})` : `Không cập nhật được nhánh mặc định (HTTP ${updateResponse.status}).`);
  }
}
async function saveThemeColor(color) {
  try {
    await syncThemeColorToGitHub(color);
    showToast(`Đã lưu màu ${color}.`);
  } catch (error) {
    showToast(`Đã lưu màu trên thiết bị: ${error.message}`);
  }
}

/* ============================================================
   THÔNG BÁO KHI PHÁT NỀN: nút Trước / Phát-Dừng / Tiếp + nút Lưu bài
   ------------------------------------------------------------
   1) Media Session API  -> nút Trước / Phát-Dừng / Tiếp + thanh tiến trình
      (thanh thông báo Android, màn hình khóa, tai nghe Bluetooth, Windows/macOS)
   2) Web KHÔNG cho thêm nút tùy ý vào thông báo media, nên nút "Lưu bài"
      (= Yêu thích) được đặt trong 1 thông báo nhỏ đi kèm, gửi qua chính file app.js này (xem đầu file).
   ============================================================ */
let swReg = null;
let lastNotifKey = '';

// Khi chạy trong APK (Capacitor) thì dùng plugin media-session native để phát nền +
// hiện điều khiển ở màn hình khóa/thông báo. Trên web, window.Capacitor không tồn tại
// nên nativeMedia = null và mọi thứ chạy y như cũ bằng Media Session API của trình duyệt.
let nativeMedia = null;
try {
  const cap = window.Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
    if (typeof cap.registerPlugin === 'function') nativeMedia = cap.registerPlugin('MediaSession');
    else if (cap.Plugins && cap.Plugins.MediaSession) nativeMedia = cap.Plugins.MediaSession;
  }
} catch (e) {
  nativeMedia = null;
}

function setupMediaSession() {
  if (nativeMedia) {
    const safeSet = (action, handler) => { try { const r = nativeMedia.setActionHandler({ action }, handler); if (r && r.catch) r.catch(() => {}); } catch (e) { /* bỏ qua, không để hỏng app */ } };
    safeSet('play', () => robustPlay());
    safeSet('pause', () => audio.pause());
    safeSet('previoustrack', () => moveQueue(-1));
    safeSet('nexttrack', () => moveQueue(1));
    safeSet('seekto', details => { if (Number.isFinite(details?.seekTime)) audio.currentTime = details.seekTime; });
    safeSet('stop', () => { audio.pause(); audio.currentTime = 0; });
    return;
  }
  if (!('mediaSession' in navigator)) return;
  const set = (name, handler) => { try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* trình duyệt không hỗ trợ */ } };
  set('play', () => robustPlay());
  set('pause', () => audio.pause());
  set('previoustrack', () => moveQueue(-1));
  set('nexttrack', () => moveQueue(1));
  set('seekto', details => { if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime; });
  set('stop', () => { audio.pause(); audio.currentTime = 0; });
}

function updatePositionState() {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  if (nativeMedia) {
    try {
      const r = nativeMedia.setPositionState({
        duration: audio.duration,
        position: Math.min(audio.currentTime, audio.duration),
        playbackRate: audio.playbackRate || 1
      });
      if (r && r.catch) r.catch(() => {});
    } catch (e) { /* bỏ qua */ }
    return;
  }
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      position: Math.min(audio.currentTime, audio.duration),
      playbackRate: audio.playbackRate || 1
    });
  } catch { /* giá trị chưa hợp lệ, bỏ qua */ }
}

const LOGO_URL = new URL('logo.png', document.baseURI).href;   // logo.png nằm cùng thư mục với index.html

// Ảnh bìa cho thông báo/màn hình khóa trong APK: vẽ logo ra canvas 256x256 rồi lấy data URI (chỉ tạo một lần).
let nativeArtworkPromise = null;
function getNativeArtwork() {
  if (!nativeArtworkPromise) {
    nativeArtworkPromise = new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 256;
          canvas.getContext('2d').drawImage(img, 0, 0, 256, 256);
          resolve(canvas.toDataURL('image/png'));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = LOGO_URL;
    });
  }
  return nativeArtworkPromise;
}

function syncMediaSession() {
  if (nativeMedia) {
    try {
      if (currentTrack) {
        const title = String(currentTrack.title || 'Không rõ tên bài');
        const artist = String(currentTrack.artist || '');
        // Plugin native không tải được https://localhost/... (chỉ có trong WebView) nên gửi ảnh bìa dạng
        // data URI; nếu tạo ảnh lỗi thì gửi mảng rỗng, tuyệt đối không đưa URL http để tránh crash.
        getNativeArtwork().then(art => {
          try {
            const r = nativeMedia.setMetadata({
              title, artist, album: document.title,
              artwork: art ? [{ src: art, sizes: '256x256', type: 'image/png' }] : []
            });
            if (r && r.catch) r.catch(() => {});
          } catch (e) { /* bỏ qua */ }
        });
      }
      const r2 = nativeMedia.setPlaybackState({ playbackState: !currentTrack ? 'none' : (audio.paused ? 'paused' : 'playing') });
      if (r2 && r2.catch) r2.catch(() => {});
    } catch (e) { /* bỏ qua, không để hỏng app */ }
    return; // native đã có notification riêng -> không chạy legacyShowActionNotification (service worker)
  }
  if ('mediaSession' in navigator) {
    if (!currentTrack) navigator.mediaSession.metadata = null;
    else {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: String(currentTrack.title || 'Không rõ tên bài'),
          artist: String(currentTrack.artist || ''),
          album: document.title,
          artwork: [
            { src: LOGO_URL, sizes: '192x192', type: 'image/png' },
            { src: LOGO_URL, sizes: '384x384', type: 'image/png' },
            { src: LOGO_URL, sizes: '512x512', type: 'image/png' }
          ]
        });
      } catch { /* bỏ qua */ }
    }
    navigator.mediaSession.playbackState = !currentTrack ? 'none' : audio.paused ? 'paused' : 'playing';
  }
  legacyShowActionNotification();
}

async function legacyOriginalShowActionNotification() {
  if (!swReg || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!currentTrack) {
    lastNotifKey = '';
    const old = await swReg.getNotifications({ tag: 'now-playing' });
    old.forEach(n => n.close());
    return;
  }
  const liked = state.favorites.includes(currentTrack.id);
  const key = [currentTrack.id, liked, canWrite].join('|');
  if (key === lastNotifKey) return;
  lastNotifKey = key;
  const options = {
    body: currentTrack.artist,
    tag: 'now-playing',   // cùng tag => thay thế thông báo cũ, không bị chồng
    silent: true,
    icon: LOGO_URL,
    requireInteraction: true,
    actions: canWrite ? [{ action: 'favorite', title: liked ? '♥ Bỏ lưu' : '♡ Lưu bài' }] : []
  };
  try { await swReg.showNotification(currentTrack.title, options); } catch { /* bỏ qua */ }
}

async function setupActionNotification() {
  if (!('serviceWorker' in navigator)) return;
  // Trong APK không dùng service worker: nó chặn fetch tới GitHub làm treo việc tải nhạc,
  // còn thông báo media đã do plugin native lo. Gỡ SW + cache đã đăng ký từ trước.
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
      if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); }
    } catch { /* bỏ qua */ }
    return;
  }
  try {
    swReg = await (window.APP_BASE ? navigator.serviceWorker.register(window.APP_BASE + 'app.js', { scope: './' }) : navigator.serviceWorker.register('app.js'));
    navigator.serviceWorker.addEventListener('message', event => {
      const data = event.data || {};
      if (data.type !== 'notification-action') return;
      if (data.action === 'previous') moveQueue(-1);
      if (data.action === 'next') moveQueue(1);
      if (data.action === 'play') audio.play().catch(() => {});
      if (data.action === 'pause') audio.pause();
      if (data.action === 'favorite' && currentTrack) toggleFavorite(currentTrack.id);
      lastNotifKey = '';          // thông báo đã bị đóng sau khi bấm -> vẽ lại
      syncMediaSession();
    });
    // Trình duyệt chỉ cho hỏi quyền thông báo sau một thao tác của người dùng
    if ('Notification' in window && Notification.permission === 'default') {
      document.addEventListener('click', () => {
        if (Notification.permission === 'default') Notification.requestPermission().then(syncMediaSession);
      }, { once: true });
    }
  } catch { /* chạy file:// hoặc không có HTTPS thì bỏ qua, app vẫn chạy bình thường */ }
}

setupMediaSession();
['loadedmetadata', 'seeked', 'play', 'pause', 'ratechange'].forEach(name => audio.addEventListener(name, updatePositionState));
['playing', 'loadedmetadata'].forEach(name => audio.addEventListener(name, syncMediaSession));
setupActionNotification();

// Giữ màn hình sáng khi đang phát nhạc và tab đang hiển thị (trình duyệt tự nhả khóa khi tab bị ẩn)
let wakeLock = null;
async function syncWakeLock() {
  if (!('wakeLock' in navigator)) return;
  const want = !audio.paused && document.visibilityState === 'visible';
  if (want && !wakeLock) {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* bị từ chối (pin yếu, chế độ tiết kiệm...) thì bỏ qua */ }
  } else if (!want && wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}
['play', 'pause', 'ended'].forEach(name => audio.addEventListener(name, syncWakeLock));
document.addEventListener('visibilitychange', syncWakeLock);

function uid(text) { return text.startsWith('local:') ? text : `repo:${text}`; }
function normalizeTrack(track) { return { ...track, id: track.id || uid(track.src), local: Boolean(track.local) }; }
let downloadTracks = [];
const downloadSelection = new Set();
function allTracks() { if (view.type === 'downloads') return downloadTracks; return seedTracks.filter(track => !state.hidden.includes(track.id)); }
const DEFAULT_ARTIST = 'Other';
function artists() { return [DEFAULT_ARTIST, ...new Set([...seedTracks.map(track => track.artist), ...artistKeeps].filter(name => name !== DEFAULT_ARTIST))]; }
function esc(text) { return String(text).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]); }
function formatTime(seconds) { if (!Number.isFinite(seconds)) return '0:00'; return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; }
function showToast(message, ms = 2800) { clearTimeout(toastTimer); els.toast.textContent = message; els.toast.classList.add('visible'); toastTimer = setTimeout(() => els.toast.classList.remove('visible'), ms); }
function durationLabel(tracks) { if (!tracks.length) return '0:00'; if (tracks.some(track => !Number.isFinite(track.duration))) return 'đang tính thời lượng'; return formatTime(tracks.reduce((total, track) => total + track.duration, 0)); }
function loadTrackDuration(track) {
  if (Number.isFinite(track.duration)) return Promise.resolve(track.duration);
  if (durationPromises.has(track.id)) return durationPromises.get(track.id);
  const promise = new Promise(resolve => {
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => { track.duration = probe.duration; probe.src = ''; resolve(track.duration); };
    probe.onerror = () => { probe.src = ''; resolve(0); };
    probe.src = track.src;
  });
  durationPromises.set(track.id, promise);
  return promise;
}
async function ensureDurations(tracks) { await Promise.all(tracks.map(loadTrackDuration)); renderTracks(); renderQueue(); }
function resizeVisualizer() {
  if (!visualizerCanvas) return;
  const rect = visualizerCanvas.getBoundingClientRect();
  // Trần 1.5: máy 3x DPR vẽ gấp 4 lần số điểm ảnh mà mắt gần như không thấy khác
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  visualizerCanvas.width = Math.max(1, Math.floor(rect.width * ratio));
  visualizerCanvas.height = Math.max(1, Math.floor(rect.height * ratio));
  visualizerCanvas.getContext('2d').setTransform(ratio, 0, 0, ratio, 0, 0);
}
// Mở trang bằng index.html?noviz=1 để TẮT hẳn Web Audio + phổ nhạc (dùng để thử xem tiếng rè có do nó không)
const VIZ_AUDIO_ENABLED = !new URLSearchParams(location.search).has('noviz');
// Trong APK: KHÔNG cho âm thanh đi qua Web Audio. Khi app ở nền, Chromium có thể treo AudioContext;
// nếu tiếng phát đi qua nó (createMediaElementSource) thì bấm Play từ thông báo sẽ không ra tiếng.
// Thay vào đó thẻ <audio> phát thẳng ra loa, còn phổ được tính riêng từ PCM đã giải mã (xem nativeAnalyser).
const IN_NATIVE_APP = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// captureStream() trong Android WebView hay trả về luồng im lặng => phổ không nhảy theo nhạc.
// Thay vào đó: giải mã file nhạc ra PCM (mono 44.1kHz) rồi tự tính FFT tại audio.currentTime.
// Đối tượng `nativeAnalyser` có cùng giao diện với AnalyserNode nên phần vẽ không phải sửa.
const VIZ_SR = 44100, VIZ_N = 512;
let vizPcm = null, vizPcmSrc = '', vizDecoding = '';
const vizHann = new Float32Array(VIZ_N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (VIZ_N - 1)));
const vizRe = new Float32Array(VIZ_N), vizIm = new Float32Array(VIZ_N), vizSmooth = new Float32Array(VIZ_N / 2);
function vizFft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const u = i + k, v = i + k + len / 2;
        const tr = re[v] * cr - im[v] * ci, ti = re[v] * ci + im[v] * cr;
        re[v] = re[u] - tr; im[v] = im[u] - ti;
        re[u] += tr; im[u] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
function vizFillWindow() {
  if (!vizPcm || audio.paused) return false;
  const start = Math.floor(audio.currentTime * VIZ_SR) - VIZ_N;
  if (start < 0 || start + VIZ_N > vizPcm.length) return false;
  for (let i = 0; i < VIZ_N; i++) { vizRe[i] = vizPcm[start + i]; vizIm[i] = 0; }
  return true;
}
const nativeAnalyser = {
  fftSize: VIZ_N,
  frequencyBinCount: VIZ_N / 2,
  getByteFrequencyData(out) {
    const have = vizFillWindow();
    if (have) {
      for (let i = 0; i < VIZ_N; i++) vizRe[i] *= vizHann[i];
      vizFft(vizRe, vizIm);
    }
    for (let i = 0; i < out.length; i++) {
      const mag = have ? Math.hypot(vizRe[i], vizIm[i]) / VIZ_N : 0;
      vizSmooth[i] += (mag - vizSmooth[i]) * (mag > vizSmooth[i] ? 0.7 : 0.85);
      const db = 20 * Math.log10(vizSmooth[i] + 1e-9);
      out[i] = Math.max(0, Math.min(255, Math.round((db + 100) / 70 * 255)));
    }
  },
  getByteTimeDomainData(out) {
    const start = vizPcm ? Math.floor(audio.currentTime * VIZ_SR) - out.length : -1;
    const ok = vizPcm && !audio.paused && start >= 0 && start + out.length <= vizPcm.length;
    for (let i = 0; i < out.length; i++) out[i] = ok ? Math.max(0, Math.min(255, 128 + vizPcm[start + i] * 127)) : 128;
  }
};
async function decodeForVisualizer() {
  const src = audio.currentSrc || audio.src;
  if (!src || src === vizPcmSrc || src === vizDecoding) return;
  vizDecoding = src;
  vizPcm = null;
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const decoded = await new OfflineAudioContext(1, 1, VIZ_SR).decodeAudioData(buf);
    if ((audio.currentSrc || audio.src) !== src) return;   // đã chuyển bài trong lúc giải mã
    vizPcm = decoded.getChannelData(0);
    vizPcmSrc = src;
  } catch { /* không giải mã được: phổ chạy hiệu ứng chờ */ }
  finally { if (vizDecoding === src) vizDecoding = ''; }
}
function setupNativeVisualizer() {
  analyser = nativeAnalyser;
  frequencyData = new Uint8Array(analyser.frequencyBinCount);
  waveformData = new Uint8Array(analyser.fftSize);
  ['loadedmetadata', 'playing'].forEach(name => audio.addEventListener(name, decodeForVisualizer));
  decodeForVisualizer();
  resizeVisualizer();
}
function setupVisualizer() {
  if (!VIZ_AUDIO_ENABLED || !visualizerCanvas || analyser) return;
  if (IN_NATIVE_APP) { setupNativeVisualizer(); return; }
  try {
    // latencyHint 'playback': bộ đệm âm thanh lớn hơn => ít bị giật/rè khi máy đang bận vẽ hình
    audioContext = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = .25;
    audioSource = audioContext.createMediaElementSource(audio);
    audioSource.connect(analyser);
    analyser.connect(audioContext.destination);
    frequencyData = new Uint8Array(analyser.frequencyBinCount);
    waveformData = new Uint8Array(analyser.fftSize);
    resizeVisualizer();
  } catch {
    if (visualizerState) visualizerState.textContent = 'VISUALIZER OFFLINE';
  }
}
// Chỉ vẽ khi trang đang hiển thị: app ở nền / tắt màn hình thì dừng hẳn vòng requestAnimationFrame
// (trước đây vẽ liên tục dù ở nền => nóng máy, tốn pin). Âm thanh không phụ thuộc vòng vẽ này.
function scheduleVisualizer() {
  if (visualizerFrame || document.visibilityState !== 'visible') return;
  visualizerFrame = requestAnimationFrame(drawVisualizer);
}
function stopVisualizer() {
  if (visualizerFrame) { cancelAnimationFrame(visualizerFrame); visualizerFrame = 0; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { vizPrevT = 0; scheduleVisualizer(); } else stopVisualizer();
});
let vizLastDrawAt = 0;
function drawVisualizer() {
  visualizerFrame = 0;
  if (!visualizerCanvas) return;
  const ctx = visualizerCanvas.getContext('2d');
  const W = visualizerCanvas.clientWidth;
  const H = visualizerCanvas.clientHeight;
  if (!W || !H) { scheduleVisualizer(); return; }
  const t = performance.now() / 1000;
  // Giới hạn tốc độ vẽ: 30fps khi phát, 12fps khi tạm dừng — canvas nặng vẽ 60fps là nguyên nhân chính làm máy nóng
  if (t - vizLastDrawAt < (audio.paused ? 0.08 : 0.03)) { scheduleVisualizer(); return; }
  vizLastDrawAt = t;
  const dt = Math.min(0.05, Math.max(0.001, t - (vizPrevT || t - 0.016)));
  vizPrevT = t;
  const TAU = Math.PI * 2;
  // ---------- phân tích âm thanh ----------
  let bass = 0.08, mid = 0.08, treble = 0.06, total = 0.1;
  if (analyser) {
    analyser.getByteFrequencyData(frequencyData);
    analyser.getByteTimeDomainData(waveformData);
    const n = frequencyData.length;
    bass = frequencyData.slice(0, 10).reduce((s, v) => s + v, 0) / (10 * 255);
    mid = frequencyData.slice(10, 40).reduce((s, v) => s + v, 0) / (30 * 255);
    treble = frequencyData.slice(40, 80).reduce((s, v) => s + v, 0) / (40 * 255);
    total = frequencyData.reduce((s, v) => s + v, 0) / (n * 255);
  }
  const vol = audio.muted ? 0 : audio.volume;
  const beat = Math.max(bass * 0.65 + vol * 0.22 + 0.04, 0.03);
  visualizerPulse += (beat - visualizerPulse) * (beat > visualizerPulse ? 0.85 : 0.9);   // lên/xuống cực nhanh
  const p = visualizerPulse;
  const playerBar = document.querySelector('#playerBar');
  if (playerBar) {
    playerBar.style.setProperty('--player-beat', p.toFixed(3));
    playerBar.style.setProperty('--player-energy', (audio.muted ? 0 : audio.volume).toFixed(3));
  }
  const g = p * 0.75 + vol * 0.2;
  vizSpin += dt * (0.2 + mid * 1.4);

  const cx = W * 0.5;
  const cy = H * 0.48;
  const R = Math.min(W, H) * 0.195;

  // nhận diện nhịp (beat) -> sóng xung kích + hạt bắn ra
  vizBassAvg += (bass - vizBassAvg) * 0.06;
  const isBeat = analyser && !audio.paused && bass > 0.32 && bass > vizBassAvg * 1.45 && t - vizLastBeat > 0.28;
  if (isBeat) {
    vizLastBeat = t;
    vizShockwaves.push({ r: R * 0.3, a: 0.6 });
    for (let k = 0; k < 18; k++) {
      vizBursts.push({ ang: Math.random() * TAU, dist: R * 2.25, v: 30 + Math.random() * 90, life: 1, size: 1 + Math.random() * 2 });
    }
  }
  const flash = Math.max(0, 1 - (t - vizLastBeat) * 3.2); // 1 -> 0 sau mỗi nhịp

  // ---------- nền ----------
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(6, 9, 12, 0.35)';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = accentRgba(0.035);
  for (let y = 12; y < H; y += 22) {
    for (let x = 12 + ((y / 22) % 2) * 11; x < W; x += 22) ctx.fillRect(x, y, 1.1, 1.1);
  }

  // vầng sáng đối xứng (nhấp nháy theo nhịp)
  const glowGrad = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R * 2.7);
  glowGrad.addColorStop(0, accentRgba(0.06 + p * 0.1 + flash * 0.06));
  glowGrad.addColorStop(0.5, accentRgba(0.02 + p * 0.035));
  glowGrad.addColorStop(1, accentRgba(0));
  ctx.fillStyle = glowGrad;
  ctx.beginPath(); ctx.arc(cx, cy, R * 2.7, 0, TAU); ctx.fill();

  // ---------- [FX 1] Phổ sàn đối xứng ở đáy ----------
  const floorBars = 72, floorY = H * 0.9;
  const fbw = W / floorBars;
  for (let i = 0; i < floorBars; i++) {
    const k = i < floorBars / 2 ? i : floorBars - 1 - i;      // đối xứng trái/phải
    const mm = k / (floorBars / 2);
    const v = frequencyData ? frequencyData[Math.floor(Math.pow(mm, 0.9) * frequencyData.length * 0.6)] / 255 : 0.04;
    const h = 3 + v * H * 0.08;
    ctx.fillStyle = accentRgba(0.05 + v * 0.22);
    ctx.fillRect(i * fbw + 1, floorY - h, Math.max(1, fbw - 2), h);
  }

  // ---------- [FX 2] Vòng vạch chia xoay chậm ----------
  for (let i = 0; i < 240; i++) {
    const a = (i / 240) * TAU + vizSpin * 0.04;
    const r1 = R * 2.3, r2 = r1 + (i % 5 === 0 ? 6 : 3);
    ctx.strokeStyle = accentRgba(i % 5 === 0 ? 0.22 : 0.09);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
  }

  // ---------- [FX 3] Cung xoay ngược chiều, dài ra theo treble ----------
  [[2.4, 1, 0.9], [2.4, -1.3, 0.5], [2.4, 0.7, 0.35]].forEach(([sc, dir, len], i) => {
    const a0 = vizSpin * dir * 0.7 + i * 2.1;
    ctx.beginPath();
    ctx.arc(cx, cy, R * sc, a0, a0 + len * (0.5 + treble * 1.1));
    ctx.strokeStyle = accentRgba(0.15 + treble * 0.28);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });

  // ---------- thanh tần số (đối xứng hoàn toàn trái = phải) ----------
  const bands = 56;
  const gapRatio = 0.16;
  const inner = R * 1.18;
  const maxLen = R * 0.92;
  if (visualizerPeaks.length !== bands) visualizerPeaks = new Array(bands).fill(0);
  if (visualizerVals.length !== bands) visualizerVals = new Array(bands).fill(0.05);
  const binCount = frequencyData ? Math.floor(frequencyData.length * 0.72) : 0;
  const half = bands / 2;
  const target = new Array(bands);
  for (let i = 0; i < bands; i++) {
    const k = i < half ? i : bands - 1 - i;
    const m = (k + 0.5) / half;                                  // 0 = 12h, 1 = 6h
    const fi = Math.min(binCount - 1, Math.floor(Math.pow(m, 0.85) * binCount));
    const rawIn = frequencyData ? frequencyData[Math.max(0, fi)] / 255 : 0.06 + Math.sin(t * 2 + k * 0.3) * 0.02;
    const raw = Math.pow(rawIn, 0.78) * 0.85;                     // giảm khuếch đại để có headroom
    const boost = 1 + m * 0.35;                                   // bù treble nhẹ
    target[i] = Math.min(1, Math.max(0.04, (p * 0.32 + raw * 0.78) * boost));
  }
  for (let i = 0; i < bands; i++) {                              // phản ứng gần như tức thì, thu lại cực nhanh
    visualizerVals[i] += (target[i] - visualizerVals[i]) * (target[i] > visualizerVals[i] ? 0.95 : 0.92);
  }
  const vals = visualizerVals.map((v, i, a) => a[(i + bands - 1) % bands] * 0.15 + v * 0.70 + a[(i + 1) % bands] * 0.15); // mượt nhẹ hơn
  const tips = [];
  for (let i = 0; i < bands; i++) {
    const k = i < half ? i : bands - 1 - i;
    const m = (k + 0.5) / half;
    const a0 = (i / bands) * TAU - Math.PI / 2;
    const a1 = ((i + 1 - gapRatio) / bands) * TAU - Math.PI / 2;
    const am = (a0 + a1) / 2;
    const val = vals[i];
    const outer = inner + 4 + val * maxLen;
    const bright = Math.min(1, val * 1.1);
    const grad = ctx.createLinearGradient(cx + Math.cos(am) * inner, cy + Math.sin(am) * inner, cx + Math.cos(am) * outer, cy + Math.sin(am) * outer);
    grad.addColorStop(0, accentRgba(0.25 + bright * 0.35));
    grad.addColorStop(1, accentRgba(0.35 + bright * 0.6));
    ctx.beginPath();
    ctx.arc(cx, cy, outer, a0, a1);
    ctx.arc(cx, cy, inner, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    // phản chiếu bên trong
    const refl = inner - 3 - val * R * 0.16;
    ctx.beginPath();
    ctx.arc(cx, cy, inner - 3, a0, a1);
    ctx.arc(cx, cy, refl, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = accentRgba(0.06 + val * 0.2);
    ctx.fill();
    // chấm đỉnh rơi dần
    visualizerPeaks[i] = Math.max(val, visualizerPeaks[i] * 0.78 - 0.04);  // rơi cực nhanh đồng bộ khi âm thanh nhỏ
    const pr = inner + 8 + visualizerPeaks[i] * maxLen;
    ctx.fillStyle = accentRgba(0.35 + visualizerPeaks[i] * 0.55);
    ctx.fillRect(cx + Math.cos(am) * pr - 1.5, cy + Math.sin(am) * pr - 1.5, 3, 3);
    tips.push([cx + Math.cos(am) * (outer + 3), cy + Math.sin(am) * (outer + 3)]);
  }

  // ---------- [FX 4] Dải viền phát sáng nối đỉnh các thanh ----------
  ctx.beginPath();
  for (let i = 0; i < tips.length; i++) {
    const a = tips[i], b = tips[(i + 1) % tips.length];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my); else ctx.quadraticCurveTo(a[0], a[1], mx, my);
  }
  ctx.closePath();
  ctx.shadowColor = accentRgba(0.9);
  ctx.shadowBlur = 10 + flash * 10;
  ctx.strokeStyle = accentRgba(0.35 + p * 0.4);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // ---------- [FX 5] Vòng dao động (oscilloscope) đối xứng ----------
  const scopeN = 120;
  ctx.beginPath();
  for (let i = 0; i <= scopeN; i++) {
    const idx = i % scopeN;
    const k = idx < scopeN / 2 ? idx : scopeN - 1 - idx;
    const mm = k / (scopeN / 2);
    const wv = waveformData ? (waveformData[Math.floor(mm * (waveformData.length - 1) * 0.5)] - 128) / 128 : Math.sin(t * 3 + mm * 9) * 0.05;
    const r = R * 0.98 + wv * R * (0.18 + p * 0.30);
    const a = (idx / scopeN) * TAU - Math.PI / 2;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = accentRgba(0.4 + p * 0.4);
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // ---------- vòng đồng tâm ----------
  [0.22, 0.38, 0.54, 0.70, 0.88, 1.08].forEach((scale, i) => {
    ctx.beginPath();
    ctx.arc(cx, cy, R * scale + p * 2.5, 0, TAU);
    ctx.strokeStyle = accentRgba(i === 3 ? 0.32 + g * 0.12 : 0.14 + g * 0.08);
    ctx.lineWidth = i === 3 ? 1.6 : (i % 2 === 0 ? 1.1 : 0.75);
    ctx.stroke();
  });
  ctx.setLineDash([3, 6]);
  [1.55, 1.82, 2.08].forEach(scale => {
    ctx.beginPath();
    ctx.arc(cx, cy, R * scale + p * 2, 0, TAU);
    ctx.strokeStyle = accentRgba(0.07 + g * 0.05);
    ctx.lineWidth = 1;
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // ---------- [FX 6] Sóng xung kích khi có nhịp trống ----------
  for (let i = vizShockwaves.length - 1; i >= 0; i--) {
    const w = vizShockwaves[i];
    w.r += dt * R * 3.2;
    w.a -= dt * 0.75;
    if (w.a <= 0 || w.r > R * 2.7) { vizShockwaves.splice(i, 1); continue; }
    ctx.beginPath();
    ctx.arc(cx, cy, w.r, 0, TAU);
    ctx.strokeStyle = accentRgba(w.a);
    ctx.lineWidth = 1 + w.a * 2.2;
    ctx.stroke();
  }

  // ---------- lục giác (2 lớp quay ngược chiều) ----------
  function drawHex(radius, rot, alpha, lineW) {
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = rot + (i / 6) * TAU;
      const x = cx + Math.cos(a) * radius, y = cy + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = accentRgba(alpha);
    ctx.lineWidth = lineW;
    ctx.stroke();
  }
  const hexR = R * 0.58 + p * 3;
  drawHex(hexR, t * 0.2, 0.22 + g * 0.12, 1.1);
  drawHex(hexR, t * 0.2 + Math.PI / 6, 0.1 + g * 0.06, 0.7);
  drawHex(hexR * 0.72, -t * 0.35, 0.16 + g * 0.1, 0.8);

  // ---------- [FX 7] Tia laser trong lõi, dài theo treble ----------
  for (let i = 0; i < 12; i++) {
    const a = -vizSpin * 0.5 + (i / 12) * TAU;
    const len = R * (0.34 + treble * 0.55 * (0.6 + 0.4 * Math.sin(t * 3 + i)));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.3, cy + Math.sin(a) * R * 0.3);
    ctx.lineTo(cx + Math.cos(a) * (R * 0.3 + len * 0.6), cy + Math.sin(a) * (R * 0.3 + len * 0.6));
    ctx.strokeStyle = accentRgba(0.08 + treble * 0.4);
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // ---------- quét radar ----------
  const sweepA = t * 1.05;
  try {
    const sweepGrad = ctx.createConicGradient(sweepA, cx, cy);
    sweepGrad.addColorStop(0, accentRgba(0));
    sweepGrad.addColorStop(0.88, accentRgba(0));
    sweepGrad.addColorStop(0.97, accentRgba(0.1 + p * 0.14));
    sweepGrad.addColorStop(1, accentRgba(0));
    ctx.fillStyle = sweepGrad;
    ctx.beginPath(); ctx.arc(cx, cy, R * 2.15, 0, TAU); ctx.fill();
  } catch (_) {}

  // ---------- lõi ----------
  const coreG = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.42);
  coreG.addColorStop(0, accentRgba(0.18 + p * 0.28 + flash * 0.2));
  coreG.addColorStop(0.55, accentRgba(0.05 + p * 0.08));
  coreG.addColorStop(1, accentRgba(0));
  ctx.fillStyle = coreG;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.42 + p * 2.5, 0, TAU); ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.26 + p * 1.5, 0, TAU);
  ctx.strokeStyle = accentRgba(0.55 + g * 0.25);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 3 + p * 1.8 + flash * 2, 0, TAU);
  ctx.fillStyle = accentRgba(0.75 + p * 0.25);
  ctx.fill();

  const br = R * 0.48 + p * 2.5, bs = 9;
  ctx.strokeStyle = accentRgba(0.28 + g * 0.18);
  ctx.lineWidth = 1.2;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(cx + sx * br, cy + sy * (br - bs));
    ctx.lineTo(cx + sx * br, cy + sy * br);
    ctx.lineTo(cx + sx * (br - bs), cy + sy * br);
    ctx.stroke();
  });

  // ---------- [FX 8] Vệ tinh có đuôi sao chổi ----------
  [[0.54, 1.0, 0], [0.88, -0.75, 2.1], [1.08, 1.4, 4.2], [2.4, -0.5, 1.2]].forEach(([sc, spd, off]) => {
    const a = t * spd * (0.8 + mid * 1.5) + off;
    const rr = R * sc + p * 2.5;
    for (let j = 0; j < 14; j++) {
      const aj = a - Math.sign(spd) * j * 0.05;
      ctx.fillStyle = accentRgba((1 - j / 14) * 0.55);
      ctx.fillRect(cx + Math.cos(aj) * rr - 1, cy + Math.sin(aj) * rr - 1, 2, 2);
    }
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.6 + p * 1.5, 0, TAU);
    ctx.fillStyle = accentRgba(0.95);
    ctx.shadowColor = accentRgba(1); ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;
  });

  // ---------- hạt trôi ----------
  visualizerParticles.forEach(pt => {
    const ang = pt.angle + t * pt.speed;
    const dist = R * (1.0 + pt.radius * 0.9) + Math.sin(t * 1.6 + pt.phase) * (2 + p * 6);
    const x = cx + Math.cos(ang) * dist, y = cy + Math.sin(ang) * dist;
    const alpha = 0.12 + Math.max(0, Math.sin(t * 2 + pt.phase)) * 0.45 + total * 0.28 + vol * 0.12;
    ctx.fillStyle = accentRgba(Math.min(0.9, alpha));
    if (pt.type === 'diamond') {
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      ctx.fillRect(-pt.size / 2, -pt.size / 2, pt.size, pt.size);
      ctx.restore();
    } else {
      ctx.fillRect(x - pt.size / 2, y - pt.size / 2, pt.size, pt.size);
    }
  });

  // ---------- [FX 9] Hạt bắn ra khi có nhịp ----------
  for (let i = vizBursts.length - 1; i >= 0; i--) {
    const b = vizBursts[i];
    b.dist += b.v * dt;
    b.life -= dt * 0.9;
    if (b.life <= 0) { vizBursts.splice(i, 1); continue; }
    ctx.fillStyle = accentRgba(b.life * 0.85);
    ctx.fillRect(cx + Math.cos(b.ang) * b.dist, cy + Math.sin(b.ang) * b.dist, b.size, b.size);
  }

  // ---------- [FX 10] Thanh bên ĐỐI XỨNG trái = phải ----------
  const sideBins = 32;
  for (let i = 0; i < sideBins; i++) {
    const bin = frequencyData ? frequencyData[Math.floor(i * frequencyData.length * 0.6 / sideBins)] / 255 : 0.05;
    const len = 2 + Math.min(28, bin * 18);
    const y = cy - sideBins * 2.6 + i * 5.2;
    ctx.fillStyle = accentRgba(0.14 + Math.min(1, bin * 1.4) * 0.7);
    ctx.fillRect(14, y, len, 2.6);
    ctx.fillRect(W - 14 - len, y, len, 2.6);
  }

  // ---------- [FX 11] Đồng hồ BASS / MID / HI ở góc dưới ----------
  ctx.font = '9px "Square VN"';
  ctx.textBaseline = 'middle';
  [['BASS', bass], ['MID', mid], ['HI', treble]].forEach(([label, v], i) => {
    const y = H - 62 + i * 12;
    const lv = Math.min(1, v * 1.35);
    ctx.fillStyle = accentRgba(0.6);
    ctx.textAlign = 'left';
    ctx.fillText(label, 16, y);
    ctx.fillStyle = accentRgba(0.12);
    ctx.fillRect(48, y - 2, 60, 4);
    ctx.fillStyle = accentRgba(0.85);
    ctx.fillRect(48, y - 2, 60 * lv, 4);
    // bên phải: gương của bên trái
    ctx.textAlign = 'right';
    ctx.fillStyle = accentRgba(0.6);
    ctx.fillText(label, W - 16, y);
    ctx.fillStyle = accentRgba(0.12);
    ctx.fillRect(W - 108, y - 2, 60, 4);
    ctx.fillStyle = accentRgba(0.85);
    ctx.fillRect(W - 48 - 60 * lv, y - 2, 60 * lv, 4);
  });
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

  // ---------- sóng âm đáy (kèm bóng phản chiếu) ----------
  const wn = waveformData?.length || 64;
  [[1, 0.45 + p * 0.4, 1.2], [-1, 0.12 + p * 0.1, 1]].forEach(([dir, alpha, lw]) => {
    ctx.beginPath();
    for (let i = 0; i < wn; i++) {
      const x = (i / (wn - 1)) * W;
      const v = waveformData ? waveformData[i] / 255 : 0.5 + Math.sin(t * 3 + i * 0.12) * 0.05;
      const y = H * 0.9 + dir * (v - 0.5) * (8 + p * 22 + vol * 8) + (dir < 0 ? 6 : 0);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = accentRgba(alpha);
    ctx.lineWidth = lw;
    ctx.stroke();
  });
  ctx.strokeStyle = accentRgba(0.07);
  ctx.beginPath(); ctx.moveTo(0, H * 0.9); ctx.lineTo(W, H * 0.9); ctx.stroke();

  scheduleVisualizer();
}

window.addEventListener('resize', resizeVisualizer);
// F11 (fullscreen trình duyệt, ẩn thanh địa chỉ/tab) không bắn ra sự kiện Fullscreen
// API nào cả, nên phải đoán qua việc kích thước cửa sổ khớp kích thước màn hình.
function checkBrowserFullscreen() {
  // Trong APK, WebView luôn chiếm đúng cả màn hình nên phép đoán theo kích thước sẽ luôn "đúng"
  // và ẩn hết giao diện (chỉ còn visualizer). Chỉ áp dụng phép đoán này trên trình duyệt.
  const inNativeApp = Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const isFull = Boolean(document.fullscreenElement) ||
    (!inNativeApp && Math.abs(window.innerWidth - screen.width) < 2 && Math.abs(window.innerHeight - screen.height) < 2);
  document.body.classList.toggle('is-browser-fullscreen', isFull);
  resizeVisualizer();
}
window.addEventListener('resize', checkBrowserFullscreen);
document.addEventListener('fullscreenchange', checkBrowserFullscreen);
// Chặn hành động mặc định của F11 và tự bật/tắt fullscreen bằng Fullscreen API,
// để hiện live spectrum toàn màn hình mà không bị F11 của trình duyệt chen vào.
document.addEventListener('keydown', event => {
  if (event.key !== 'F11') return;
  event.preventDefault();
  if (event.repeat) return;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    document.documentElement.requestFullscreen().catch(() => {});
  }
});
checkBrowserFullscreen();
resizeVisualizer();
drawVisualizer();
function md5(input) {
  const bytes = Array.from(new TextEncoder().encode(input));
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let index = 0; index < 8; index += 1) bytes.push((bitLength / 2 ** (8 * index)) & 0xff);
  let a0 = 0x67452301; let b0 = 0xefcdab89; let c0 = 0x98badcfe; let d0 = 0x10325476;
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const rotate = (value, amount) => (value << amount) | (value >>> (32 - amount));
  for (let offset = 0; offset < bytes.length; offset += 64) {
    const words = [];
    for (let index = 0; index < 16; index += 1) words[index] = bytes[offset + index * 4] | (bytes[offset + index * 4 + 1] << 8) | (bytes[offset + index * 4 + 2] << 16) | (bytes[offset + index * 4 + 3] << 24);
    let a = a0; let b = b0; let c = c0; let d = d0;
    for (let index = 0; index < 64; index += 1) {
      let functionValue; let wordIndex;
      if (index < 16) { functionValue = (b & c) | (~b & d); wordIndex = index; }
      else if (index < 32) { functionValue = (d & b) | (~d & c); wordIndex = (5 * index + 1) % 16; }
      else if (index < 48) { functionValue = b ^ c ^ d; wordIndex = (3 * index + 5) % 16; }
      else { functionValue = c ^ (b | ~d); wordIndex = (7 * index) % 16; }
      const shift = shifts[(index % 4) + (index < 16 ? 0 : index < 32 ? 4 : index < 48 ? 8 : 12)];
      const constant = Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32);
      const next = (a + functionValue + constant + words[wordIndex]) | 0;
      a = d; d = c; c = b; b = (b + rotate(next, shift)) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  return [a0, b0, c0, d0].map(value => Array.from({ length: 4 }, (_, index) => (value >>> (index * 8)) & 0xff).map(byte => byte.toString(16).padStart(2, '0')).join('')).join('');
}
function setWriteAccess(enabled) {
  canWrite = enabled;
  if (enabled) sessionStorage.setItem('giai-dieu-admin-session', '1');
  else sessionStorage.removeItem('giai-dieu-admin-session');
  document.body.classList.toggle('read-only', !enabled);
  // Nút đăng xuất chỉ hiện khi đã đăng nhập (đã mở quyền); APK và trang riêng không có đăng xuất.
  const logout = document.querySelector('#logoutButton');
  if (logout) logout.hidden = isNativeApp || Boolean(forcedProfile) || !enabled;
}
function openAudioDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('nhac-cua-trung-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function getAudioDb() {
  if (!audioDbPromise) audioDbPromise = openAudioDb().catch(() => null);
  return audioDbPromise;
}
function readAudioRecord(id) {
  return getAudioDb().then(db => new Promise(resolve => {
    if (!db) return resolve(null);
    const request = db.transaction('tracks', 'readonly').objectStore('tracks').get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  }));
}
function writeAudioRecord(record) {
  return getAudioDb().then(db => new Promise(resolve => {
    if (!db) return resolve();
    const request = db.transaction('tracks', 'readwrite').objectStore('tracks').put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
  }));
}
async function cachedAudioUrl(track) {
  const record = await readAudioRecord(track.id);
  if (!record || record.src !== track.src || !(record.blob instanceof Blob)) return null;
  const url = URL.createObjectURL(record.blob);
  audioSourceCache.set(track.id, url);
  return url;
}
async function fileUrl(track) {
  const cached = audioSourceCache.get(track.id);
  if (cached) return cached;
  if (track.downloaded) {
    const blob = await (await fetch(track.src)).blob();
    const url = URL.createObjectURL(blob);
    audioSourceCache.set(track.id, url);
    return url;
  }
  const pending = prefetchPromises.get(track.id);
  if (pending) {
    try { return await pending; } catch { /* fall back to the remote URL */ }
  }
  try {
    const stored = await cachedAudioUrl(track);
    if (stored) return stored;
  } catch { /* fall back to the remote URL */ }
  return track.src;
}

// Sau khi đã thay đổi thành công trên GitHub: làm mới app để nhận trạng thái mới. Đang phát nhạc thì không reload (tránh ngắt bài), chỉ giữ dữ liệu vừa tải lại.
let suppressGitRefresh = false;
function refreshAfterGitChange() {
  if (suppressGitRefresh) return;
  if (currentTrack && !audio.paused) return;
  savePlaybackState();
  setTimeout(() => location.reload(), 1500);
}
async function loadLibrary() {
  try {
    const repo = getGitHubRepo();
    if (!repo) throw new Error('GitHub Pages URL required');
    githubRepo = repo;
    const apiHeaders = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${getGitHubToken()}` };
    const repoResponse = await fetchWithTimeout(`https://api.github.com/repos/${repo.owner}/${repo.name}`, { headers: apiHeaders, cache: 'no-store' });
    if (!repoResponse.ok) {
      if (repoResponse.status === 403) throw new Error('GitHub API từ chối truy cập hoặc đã hết rate limit.');
      if (repoResponse.status === 404) throw new Error('Không tìm thấy repository GitHub.');
      throw new Error('GitHub API unavailable');
    }
    const repository = await repoResponse.json();
    githubBranch = repository.default_branch;
    const treeResponse = await fetchWithTimeout(`https://api.github.com/repos/${repo.owner}/${repo.name}/git/trees/${encodeURIComponent(githubBranch)}?recursive=1&_=${Date.now()}`, { headers: apiHeaders, cache: 'no-store' }, 15000);
    if (!treeResponse.ok) {
      if (treeResponse.status === 403) throw new Error('GitHub API từ chối truy cập hoặc đã hết rate limit.');
      throw new Error('GitHub API unavailable');
    }
    const tree = await treeResponse.json();
    const remoteTheme = tree.tree.find(item => item.type === 'blob' && item.path === `${profileRoot}theme.json`);
    if (remoteTheme) {
      try {
        const encodedPath = remoteTheme.path.split('/').map(encodeURIComponent).join('/');
        const themeResponse = await fetch(`https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${repository.default_branch}/${encodedPath}?t=${Date.now()}`);
        const theme = await themeResponse.json();
        const remoteColor = normalizeThemeColor(theme.color);
        if (remoteColor) applyThemeColor(remoteColor);
      } catch { /* dùng màu đã lưu trên thiết bị nếu cấu hình GitHub không hợp lệ */ }
    }
    seedTracks = tree.tree.filter(item => item.type === 'blob' && item.path.startsWith(profileRoot) && /^artist\/[^/]+\/.+$/i.test(item.path.slice(profileRoot.length)) && audioExtensions.has(getExtension(item.path))).map(item => {
      const parts = item.path.split('/').slice(profileRootDepth);
      const artist = parts[0].toLowerCase() === 'artist' && parts.length > 2 ? parts[1] : (parts.length > 1 ? parts[0] : 'Nhạc gốc');
      const title = parts.at(-1).replace(/\.[^.]+$/, '');
      const encodedPath = item.path.split('/').map(encodeURIComponent).join('/');
      // ID giữ theo URL gốc (yêu thích/nghe gần đây không đổi); URL phát gắn ?v=<sha> để khi file bị ghi đè (cùng tên, nội dung mới)
      // thì cache IndexedDB / service worker / CDN raw không trả lại bản cũ.
      const baseSrc = `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${repository.default_branch}/${encodedPath}`;
      return normalizeTrack({ id: uid(baseSrc), title, artist, path: item.path, sha: item.sha, src: `${baseSrc}?v=${String(item.sha || '').slice(0, 12)}` });
    });
    // Thứ tự bài theo từng nghệ sĩ nằm trong artist/order.json. Nghệ sĩ đã đổi thứ tự ở máy mà chưa đẩy lên được (pending) thì giữ bản ở máy.
    if (tree.tree.some(item => item.type === 'blob' && item.path === orderFilePath)) {
      const remote = await readRemoteArtistOrder();
      if (remote) {
        const local = state.artistOrder || {};
        state.artistOrder = { ...remote.orders };
        (state.artistOrderPending || []).forEach(name => { if (local[name]) state.artistOrder[name] = local[name]; });
      }
    }
    artistKeeps = tree.tree.filter(item => item.type === 'blob' && item.path.startsWith(profileRoot)).map(item => /^artist\/([^/]+)\/\.gitkeep$/i.exec(item.path.slice(profileRoot.length))?.[1]).filter(Boolean);
    seedTracks = applyArtistOrder(seedTracks);
    const playlistFiles = tree.tree.filter(item => item.type === 'blob' && item.path.startsWith(profileRoot) && /^playlist\/[^/]+\/playlist\.json$/i.test(item.path.slice(profileRoot.length)));
    // Đọc theo blob sha lấy từ cây thư mục vừa tải: luôn đúng bản mới nhất (raw.githubusercontent.com cache vài phút nên có thể trả playlist cũ sau khi vừa đổi).
    const remotePlaylists = await Promise.all(playlistFiles.map(async item => {
      try { return await (await fetch(`https://api.github.com/repos/${repo.owner}/${repo.name}/git/blobs/${item.sha}`, { headers: { ...apiHeaders, Accept: 'application/vnd.github.raw+json' } })).json(); } catch { return null; }
    }));
    const loadedPlaylists = remotePlaylists.filter(Boolean);
    const remoteNames = new Set(loadedPlaylists.map(remote => String(remote.name).toLocaleLowerCase()));
    // Chỉ xoá khỏi máy những playlist ĐÃ từng đồng bộ lên GitHub thành công mà giờ
    // không còn thấy trên đó nữa (bị xoá từ nơi khác). Playlist vừa tạo/sửa ở máy
    // này mà chưa kịp đồng bộ (synced === false, ví dụ do mất mạng, chưa cấu hình
    // quyền GitHub...) thì giữ nguyên, không xoá, để không bị mất khi tải lại trang.
    state.playlists = state.playlists.filter(item => remoteNames.has(item.name.toLocaleLowerCase()) || item.synced === false);
    loadedPlaylists.forEach(remote => {
      const tracks = (remote.tracks || []).map(path => seedTracks.find(track => track.path === path)?.id).filter(Boolean);
      const existing = state.playlists.find(item => item.name.toLocaleLowerCase() === String(remote.name).toLocaleLowerCase());
      if (existing) { if (existing.synced !== false) { existing.trackIds = tracks; existing.synced = true; } }
      else state.playlists.push({ id: `playlist:${Date.now()}-${remote.name}`, name: remote.name, trackIds: tracks, synced: true });
    });
    saveState();
    saveLibraryCache();
    libraryFromCache = false;
    retryUnsyncedPlaylists();
  } catch (error) {
    const cached = readLibraryCache();
    if (cached && Array.isArray(cached.seedTracks) && cached.seedTracks.length) {
      libraryFromCache = true;
      seedTracks = applyArtistOrder(cached.seedTracks.map(normalizeTrack));
      artistKeeps = Array.isArray(cached.artistKeeps) ? cached.artistKeeps : [];
      githubRepo = cached.githubRepo || githubRepo;
      githubBranch = cached.githubBranch || githubBranch;
      showToast('Không có mạng. Đang dùng danh sách nhạc đã lưu trên máy.');
    } else {
      seedTracks = [];
      showToast(error.message === 'GitHub Pages URL required' ? 'Hãy mở app từ địa chỉ web của Nhạc Của Trung để đọc thư viện nhạc.' : 'Không tải được thư viện nhạc. Kiểm tra mạng và thử lại.');
    }
  }
  renderAll();
  ensureDurations(seedTracks);
  prefetchAllForOffline();
}
function prefetchAllForOffline() {
  // Âm thầm gửi toàn bộ URL bài hát cho service worker để nó tải dần về cache,
  // theo cùng cơ chế tuần tự đã dùng cho bài đang phát/bài kế tiếp (xem
  // preloadNextTrack). Bài nào đã có trong cache rồi thì service worker tự bỏ
  // qua, nên gọi lại hàm này mỗi lần mở app không tốn thêm băng thông.
  if (!('serviceWorker' in navigator)) return;
  const urls = seedTracks.map(track => track.src).filter(src => /^https?:/i.test(src));
  if (!urls.length) return;
  navigator.serviceWorker.ready.then(registration => {
    registration.active?.postMessage({ type: 'prefetch-audio', urls });
  }).catch(() => {});
}
function getExtension(path) { return `.${path.split('.').pop().toLowerCase()}`; }
function getGitHubRepo() {
  const queryRepo = new URLSearchParams(location.search).get('repo');
  const host = location.hostname.toLowerCase();
  const pathParts = location.pathname.split('/').filter(Boolean);
  if (queryRepo?.includes('/')) { const [owner, name] = queryRepo.split('/'); return { owner, name }; }
  // Trong APK (Capacitor) origin là https://localhost -> không suy ra repo từ URL được,
  // nên trỏ cố định tới repo nhạc trên GitHub để vẫn tải được danh sách bài hát.
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
    return { owner: 't-root', name: 'nhaccuatrung' };
  }
  if (!host.endsWith('.github.io')) return null;
  const owner = host.replace('.github.io', '');
  return { owner, name: pathParts[0] || `${owner}.github.io` };
}

function getVisibleTracks() {
  if (reorderMatchesView()) return reorder.ids.map(id => allTracks().find(track => track.id === id)).filter(Boolean);
  let tracks = allTracks();
  if (view.type === 'recent') tracks = state.recent.map(id => tracks.find(track => track.id === id)).filter(Boolean);
  if (view.type === 'favorites') tracks = tracks.filter(track => state.favorites.includes(track.id));
  if (view.type === 'folder') tracks = tracks.filter(track => track.artist === view.value);
  // Playlist hiển thị đúng thứ tự đã lưu trong playlist.json (trackIds), không theo thứ tự thư viện.
  if (view.type === 'playlist') { const playlist = state.playlists.find(item => item.id === view.value); tracks = playlist ? playlist.trackIds.map(id => tracks.find(track => track.id === id)).filter(Boolean) : []; }
  const query = els.search.value.trim().toLocaleLowerCase('vi');
  if (query) tracks = tracks.filter(track => `${track.title} ${track.artist}`.toLocaleLowerCase('vi').includes(query));
  const sort = els.sort.value;
  if (sort === 'title') tracks.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  if (sort === 'artist') tracks.sort((a, b) => a.artist.localeCompare(b.artist, 'vi') || a.title.localeCompare(b.title, 'vi'));
  return tracks;
}
function viewName() {
  if (view.type === 'folder') return view.value;
  if (view.type === 'playlist') return state.playlists.find(item => item.id === view.value)?.name || 'Playlist';
  return { all: 'Tất cả bài hát', recent: 'Nghe gần đây', favorites: 'Yêu thích', downloads: 'Upload' }[view.type];
}
function updateSidebarSections() { const hide = ['recent', 'favorites', 'downloads'].includes(view.type); document.querySelectorAll('.sidebar-section').forEach(section => section.classList.toggle('section-view-hidden', hide)); }
function renderAll() { if (view.type !== 'all' && els.search.value) els.search.value = ''; updateSidebarSections(); if (typeof updateDownloadToolbar === 'function') updateDownloadToolbar(); if (reorder && !reorderMatchesView()) { reorder = null; showToast('Đã hủy thay đổi thứ tự chưa lưu.'); } updateReorderUi(); renderPlaylists(); renderTracks(); renderQueue(); updatePlayer(); const addTracksButton = document.querySelector('#addTracksButton'); if (addTracksButton) addTracksButton.hidden = view.type !== 'playlist'; updatePlaylistRepeatButton(); updateClearCurrentCollectionButton(); }
function updateClearCurrentCollectionButton() {
  const button = document.querySelector('#clearCurrentCollectionButton');
  const renameButton = document.querySelector('#renameCurrentCollectionButton');
  if (!button || !renameButton) return;
  const playlist = view.type === 'playlist' ? state.playlists.find(item => item.id === view.value) : null;
  const tracks = view.type === 'folder' ? artistTracks(view.value) : playlist?.trackIds || [];
  const inCollection = view.type === 'folder' || view.type === 'playlist';
  const label = view.type === 'folder' ? 'nghệ sĩ' : 'playlist';
  renameButton.hidden = !inCollection;
  const reorderButton = document.querySelector('#reorderButton');
  if (reorderButton) { reorderButton.hidden = !inCollection; reorderButton.disabled = !canWrite || (view.type === 'playlist' && !playlist) || getVisibleTracks().length < 2; reorderButton.title = `Sắp xếp vị trí bài hát trong ${label} này`; }
  renameButton.disabled = !canWrite || (view.type === 'playlist' ? !playlist : !tracks.length);
  renameButton.title = `Đổi tên ${label} này`;
  renameButton.innerHTML = `<span>✎</span> Đổi tên ${label}`;
  button.hidden = !inCollection;
  button.disabled = !canWrite || (view.type === 'playlist' ? !playlist : !tracks.length);
  button.title = `Xóa ${label} này`;
  button.innerHTML = `<span>×</span> Xóa ${label}`;
}
/* ============================================================
   Sắp xếp vị trí bài hát trong playlist / nghệ sĩ.
   Chỉnh xong tất cả rồi bấm "Lưu thứ tự" mới đẩy lên GitHub, đúng 1 lần cho mỗi danh sách
   (không lưu từng lần di chuyển).
   - Playlist: lưu trong playlist/<tên>/playlist.json (mảng tracks đã có thứ tự).
   - Nghệ sĩ: lưu trong artist/order.json dạng { "Tên nghệ sĩ": ["file1.mp3", ...] } (chỉ lưu tên file nên đổi tên nghệ sĩ không mất thứ tự).
   ============================================================ */
let reorder = null; // { kind: 'playlist' | 'folder', key, ids: [trackId], original: [trackId] }
const orderFilePath = `${profileRoot}artist/order.json`;
function trackFileName(track) { return String((track && track.path) || '').split('/').pop(); }
function reorderMatchesView() { return Boolean(reorder) && reorder.kind === view.type && reorder.key === view.value; }
// Áp dụng artistOrder lên danh sách bài: sắp lại bài trong từng nghệ sĩ, giữ nguyên thứ tự giữa các nghệ sĩ; bài chưa có trong order.json xếp sau.
function applyArtistOrder(list) {
  const orders = state.artistOrder || {};
  const firstIndex = new Map();
  list.forEach((track, index) => { if (!firstIndex.has(track.artist)) firstIndex.set(track.artist, index); });
  const rank = new Map(list.map((track, index) => {
    const order = orders[track.artist];
    const position = order ? order.indexOf(trackFileName(track)) : -1;
    return [track, position >= 0 ? position : order ? order.length + index : index];
  }));
  return [...list].sort((a, b) => firstIndex.get(a.artist) - firstIndex.get(b.artist) || rank.get(a) - rank.get(b));
}
function baseTracksForReorder() {
  if (view.type === 'playlist') {
    const playlist = state.playlists.find(item => item.id === view.value);
    return playlist ? playlist.trackIds.map(id => allTracks().find(track => track.id === id)).filter(Boolean) : [];
  }
  return allTracks().filter(track => track.artist === view.value);
}
function startReorder() {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  if (view.type !== 'playlist' && view.type !== 'folder') return;
  const ids = baseTracksForReorder().map(track => track.id);
  if (ids.length < 2) return showToast('Cần ít nhất 2 bài hát để sắp xếp.');
  reorder = { kind: view.type, key: view.value, ids, original: [...ids] };
  renderAll();
}
function cancelReorder(silent = false) {
  if (!reorder) return;
  reorder = null;
  renderAll();
  if (!silent) showToast('Đã hủy sắp xếp, thứ tự giữ nguyên.');
}
function updateReorderUi() {
  const active = reorderMatchesView();
  document.body.classList.toggle('is-reordering', active);
  const bar = document.querySelector('#reorderBar');
  if (bar) bar.hidden = !active;
}
function reorderRowHtml(track, index, total) {
  const id = esc(track.id);
  return `<article class="track-row reorder-row" draggable="true" data-track-id="${id}"><span class="track-index">${String(index + 1).padStart(2, '0')}</span><div class="track-main"><div class="track-art ${colors[index % colors.length]}">≡</div><div class="track-name"><strong>${esc(track.title)}</strong><span>${esc(track.artist)}</span></div></div><span class="track-album">${esc(track.artist)}</span><span class="track-duration">${track.duration ? formatTime(track.duration) : '--:--'}</span><div class="row-actions reorder-actions"><button class="row-button" data-move="top" title="Lên đầu danh sách"${index === 0 ? ' disabled' : ''}>⤒</button><button class="row-button" data-move="up" title="Lên 1 vị trí"${index === 0 ? ' disabled' : ''}>▲</button><button class="row-button" data-move="down" title="Xuống 1 vị trí"${index === total - 1 ? ' disabled' : ''}>▼</button></div></article>`;
}
function moveInReorder(id, how) {
  if (!reorder) return;
  const from = reorder.ids.indexOf(id);
  if (from < 0) return;
  const to = how === 'top' ? 0 : how === 'up' ? from - 1 : how === 'down' ? from + 1 : from;
  if (to < 0 || to >= reorder.ids.length || to === from) return;
  const scroll = window.scrollY;
  reorder.ids.splice(to, 0, reorder.ids.splice(from, 1)[0]);
  renderTracks();
  window.scrollTo(0, scroll);
}
// Kéo thả (chuột trên máy tính; màn hình cảm ứng dùng ▲ ▼).
let reorderDragId = null;
els.trackList.addEventListener('dragstart', event => {
  const row = event.target.closest('.reorder-row');
  if (!row || !reorderMatchesView()) return;
  reorderDragId = row.dataset.trackId;
  row.classList.add('is-dragging');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', reorderDragId);
});
els.trackList.addEventListener('dragend', () => { reorderDragId = null; els.trackList.querySelectorAll('.is-dragging, .drag-over').forEach(row => row.classList.remove('is-dragging', 'drag-over')); });
els.trackList.addEventListener('dragover', event => {
  const row = event.target.closest('.reorder-row');
  if (!row || !reorderDragId || !reorderMatchesView()) return;
  event.preventDefault();
  els.trackList.querySelectorAll('.drag-over').forEach(item => { if (item !== row) item.classList.remove('drag-over'); });
  row.classList.add('drag-over');
});
els.trackList.addEventListener('drop', event => {
  const row = event.target.closest('.reorder-row');
  if (!row || !reorderDragId || !reorderMatchesView()) return;
  event.preventDefault();
  const from = reorder.ids.indexOf(reorderDragId);
  const to = reorder.ids.indexOf(row.dataset.trackId);
  reorderDragId = null;
  if (from < 0 || to < 0 || from === to) return renderTracks();
  reorder.ids.splice(to, 0, reorder.ids.splice(from, 1)[0]);
  renderTracks();
});
function bytesFromBase64(text) { const binary = atob(String(text).replace(/\s/g, '')); return Uint8Array.from(binary, char => char.charCodeAt(0)); }
function githubContentsEndpoint(path) { return `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${githubPath(path)}`; }
// Đọc artist/order.json mới nhất qua Contents API (không qua CDN raw vì nó cache vài phút). Trả null nếu lỗi.
async function readRemoteArtistOrder() {
  try {
    const token = getGitHubToken();
    const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-GitHub-Api-Version': '2022-11-28' };
    const response = await fetch(`${githubContentsEndpoint(orderFilePath)}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
    if (response.status === 404) return { orders: {}, sha: undefined };
    if (!response.ok) return null;
    const file = await response.json();
    const parsed = JSON.parse(new TextDecoder().decode(bytesFromBase64(file.content)));
    return { orders: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}, sha: file.sha };
  } catch { return null; }
}
// Đẩy thứ tự của MỌI nghệ sĩ đang chờ (pending) lên GitHub trong 1 lần ghi duy nhất.
async function syncArtistOrderToGitHub() {
  const pending = [...(state.artistOrderPending || [])];
  if (!pending.length) return;
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const token = getGitHubToken();
  if (!token) throw new Error('Chưa có quyền chỉnh sửa để lưu thứ tự.');
  const remote = await readRemoteArtistOrder();
  if (!remote) throw new Error('Không đọc được thứ tự hiện có.');
  const merged = { ...remote.orders };
  pending.forEach(name => { if (state.artistOrder[name]) merged[name] = state.artistOrder[name]; });
  // Dọn thứ tự của nghệ sĩ không còn tồn tại (đã xóa/đổi tên); chỉ dọn khi thư viện đã tải được.
  if (seedTracks.length) { const existing = new Set(seedTracks.map(track => track.artist)); Object.keys(merged).forEach(name => { if (!existing.has(name) && !pending.includes(name)) delete merged[name]; }); }
  const body = { message: `Update artist order: ${pending.join(', ')}`, content: base64FromBytes(new TextEncoder().encode(JSON.stringify(merged, null, 2))), branch: githubBranch };
  if (remote.sha) body.sha = remote.sha;
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  const response = await fetch(githubContentsEndpoint(orderFilePath), { method: 'PUT', headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error('Không lưu được thứ tự nghệ sĩ.');
  state.artistOrderPending = (state.artistOrderPending || []).filter(name => !pending.includes(name));
  saveState();
}
async function saveReorder() {
  if (!reorderMatchesView()) return;
  const current = reorder;
  if (current.ids.join('\n') === current.original.join('\n')) { reorder = null; renderAll(); return showToast('Thứ tự không thay đổi.'); }
  if (current.kind === 'playlist') {
    const playlist = state.playlists.find(item => item.id === current.key);
    if (!playlist) { reorder = null; renderAll(); return showToast('Không tìm thấy playlist.'); }
    // Bài không nằm trong danh sách đang sắp xếp (ví dụ bài đã ẩn) giữ nguyên, xếp sau cùng.
    playlist.trackIds = [...current.ids, ...playlist.trackIds.filter(id => !current.ids.includes(id))];
    playlist.synced = false;
    saveState();
    reorder = null;
    renderAll();
    try { await syncPlaylistToGitHub(playlist); showToast(`Đã lưu thứ tự playlist “${playlist.name}”.`); }
    catch (error) { showToast(`Đã lưu thứ tự cục bộ: ${error.message}`); }
    return;
  }
  const name = current.key;
  state.artistOrder = { ...state.artistOrder, [name]: current.ids.map(id => trackFileName(allTracks().find(track => track.id === id))).filter(Boolean) };
  state.artistOrderPending = [...new Set([...(state.artistOrderPending || []), name])];
  saveState();
  seedTracks = applyArtistOrder(seedTracks);
  saveLibraryCache();
  reorder = null;
  renderAll();
  try { await syncArtistOrderToGitHub(); showToast(`Đã lưu thứ tự bài hát của “${name}”.`); }
  catch (error) { showToast(`Đã lưu thứ tự cục bộ: ${error.message}`); }
}
document.querySelector('#reorderButton').addEventListener('click', startReorder);
document.querySelector('#saveReorderButton').addEventListener('click', saveReorder);
document.querySelector('#cancelReorderButton').addEventListener('click', () => cancelReorder());
function renderPlaylists() {
  const folders = artists().map(artist => `<button class="playlist-item artist-item ${view.type === 'folder' && view.value === artist ? 'active' : ''}" data-folder="${esc(artist)}"><span>▱</span><span class="artist-name">${esc(artist)}</span>${artist === DEFAULT_ARTIST ? '' : `<span class="artist-actions"><i data-edit-artist="${esc(artist)}" title="Đổi tên nghệ sĩ">✎</i><i data-delete-artist="${esc(artist)}" title="Xóa nghệ sĩ">×</i></span>`}</button>`).join('');
  const custom = state.playlists.map(item => `<button class="playlist-item ${view.type === 'playlist' && view.value === item.id ? 'active' : ''}" data-playlist="${esc(item.id)}"><span>▤</span><span class="artist-name" title="${esc(item.name)}">${esc(item.name)}</span><span class="artist-actions"><i data-edit-playlist="${esc(item.id)}" title="Đổi tên playlist">✎</i><i class="playlist-delete" data-delete-playlist="${esc(item.id)}" title="Xóa playlist">×</i></span></button>`).join('');
  els.artistList.innerHTML = folders || '<p class="sidebar-note">Chưa có nghệ sĩ</p>';
  els.playlistList.innerHTML = custom || '<p class="sidebar-note">Chưa có playlist</p>';
}
function renderTracks() {
  const tracks = getVisibleTracks();
  const title = viewName();
  els.pageTitle.textContent = title; els.sectionTitle.textContent = title;
  els.stats.textContent = `${tracks.length} bài hát${view.type === 'all' ? ` · ${artists().length} nghệ sĩ` : ''} · ${durationLabel(tracks)}`;
  els.empty.hidden = tracks.length > 0; els.trackList.innerHTML = tracks.map((track, index) => {
    if (reorderMatchesView()) return reorderRowHtml(track, index, tracks.length);
    const liked = state.favorites.includes(track.id);
    const playing = currentTrack?.id === track.id;
    return `<article class="track-row${playing ? ' is-playing' : ''}" data-track-id="${esc(track.id)}"><span class="track-index">${playing && !audio.paused ? '♫' : String(index + 1).padStart(2, '0')}</span><div class="track-main"><div class="track-art ${colors[index % colors.length]}">${playing ? '♫' : '♪'}</div><div class="track-name"><strong>${esc(track.title)}</strong><span>${esc(track.artist)}${track.local ? ' · đã tải lên' : ''}</span></div></div><span class="track-album">${esc(track.artist)}</span><span class="track-duration">${track.duration ? formatTime(track.duration) : '--:--'}</span><div class="row-actions">${view.type === 'downloads' ? `<button class="row-button play-row" data-play="${esc(track.id)}" title="Phát">▶</button><button class="row-button${downloadSelection.has(track.id) ? ' active' : ''}" data-select-dl="${esc(track.id)}" title="Chọn để đẩy lên GitHub" aria-pressed="${downloadSelection.has(track.id)}">${downloadSelection.has(track.id) ? '☑' : '☐'}</button>` : `<button class="row-button play-row" data-play="${esc(track.id)}" title="Phát">▶</button><button class="row-button" data-favorite="${esc(track.id)}" title="${liked ? 'Bỏ yêu thích' : 'Yêu thích'}">${liked ? '♥' : '♡'}</button><button class="row-button" data-add-queue="${esc(track.id)}" title="Thêm vào hàng đợi">≡+</button><button class="row-button" data-add="${esc(track.id)}" title="Thêm vào playlist">+</button>${track.local ? '' : `<button class="row-button edit-row" data-edit-track="${esc(track.id)}" title="Sửa tên bài hát">✎</button><button class="row-button" data-move-artist="${esc(track.id)}" title="Chuyển sang nghệ sĩ khác">⇄</button><button class="row-button" data-save-local="${esc(track.id)}" title="Tải về máy">⬇</button>`}${view.type === 'playlist' ? `<button class="row-button remove-from-playlist" data-remove-from-playlist="${esc(track.id)}" title="Xóa khỏi playlist (bài hát vẫn còn trong thư viện)">−</button>` : `<button class="row-button delete-row" data-delete="${esc(track.id)}" title="Xóa hẳn khỏi thư viện">×</button>`}`}</div></article>`;
  }).join('');
}
function renderQueue() { const total = document.querySelector('#queueTotal'); if (total) total.textContent = `${queue.length} bài · ${durationLabel(queue)}`; updateQueueRepeatButton(); els.queueList.innerHTML = queue.length ? queue.map((track, index) => { const playing = currentTrack?.id === track.id; return `<div class="queue-item${playing ? ' is-current' : ''}"><div class="track-art ${colors[index % colors.length]}">${playing && !audio.paused ? '♫' : '♪'}</div><div class="queue-item-copy"><strong>${esc(track.title)}</strong><span>${esc(track.artist)} · ${Number.isFinite(track.duration) ? formatTime(track.duration) : '--:--'}${playing ? ' · đang phát' : ''}</span></div><button class="queue-item-play" data-queue-play="${esc(track.id)}" title="Phát bài này">▶</button></div>`; }).join('') : '<p class="empty-state">Hàng đợi đang trống.</p>'; }
function addToQueue(id) { const track = allTracks().find(item => item.id === id); if (!track) return; if (queue.some(item => item.id === id)) return showToast('Bài hát đã có trong hàng đợi.'); queue.push(track); if (queueIndex < 0) queueIndex = 0; renderQueue(); ensureDurations([track]); showToast(`Đã thêm “${track.title}” vào hàng đợi.`); }
function playQueue() { if (!queue.length) return showToast('Hàng đợi đang trống.'); playbackSource = 'queue'; queueRepeatRemaining = queueRepeatLimit; playTrack(queue[0], queue); }

async function legacyPlayTrack(track, nextQueue = null) {
  if (!track) return;
  if (nextQueue && playbackSource !== 'queue' && view.type === 'playlist') playbackSource = 'playlist';
  try {
    const src = await fileUrl(track);
    if (nextQueue) { queue = [...nextQueue]; queueIndex = queue.findIndex(item => item.id === track.id); }
    else if (!queue.some(item => item.id === track.id)) { queue = [track]; queueIndex = 0; }
    currentTrack = track; syncMediaSession(); audio.src = src; audio.load();
    await audio.play();
    state.recent = [track.id, ...state.recent.filter(id => id !== track.id)].slice(0, 20); saveState();
    renderAll();
  } catch { showToast('Không thể phát file này. Kiểm tra đường dẫn hoặc định dạng.'); }
}
// Fisher–Yates: xáo trộn đều, khác với sort(() => Math.random() - .5) bị lệch.
function shuffledCopy(list) { const copy = [...list]; for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; } return copy; }
// Nút "Phát ngẫu nhiên" (forceShuffle === true) luôn xáo. "Phát tất cả" theo chế độ hiện tại: đang bật phát ngẫu nhiên (shuffle) thì xáo, chưa bật thì phát đúng thứ tự danh sách.
// So sánh === true vì nút "Phát tất cả" truyền thẳng hàm này làm handler click (tham số là event, luôn truthy).
function playCurrentList(forceShuffle = false) { const tracks = getVisibleTracks(); if (!tracks.length) return showToast('Danh sách này chưa có bài hát.'); playbackSource = sourceForView(); const shouldShuffle = forceShuffle === true || shuffle; const ordered = shouldShuffle ? shuffledCopy(tracks) : tracks; playTrack(ordered[0], ordered, true, shouldShuffle); }
// Nút ⤨ trên thanh điều khiển chỉ là đèn báo: đang phát ngẫu nhiên hay theo thứ tự.
function updateShuffleIndicator() {
  // Chỉ "Phát ngẫu nhiên" mới sáng, và chỉ khi chế độ ngẫu nhiên đang bật; "Phát tất cả" là nút thường nên không bao giờ sáng.
  document.querySelector('#shuffleAllButton')?.classList.toggle('active', shuffle);
  const indicator = document.querySelector('#shuffleButton'); if (!indicator) return; indicator.classList.toggle('active', shuffle); indicator.title = shuffle ? 'Đang phát ngẫu nhiên' : 'Đang phát theo thứ tự'; indicator.setAttribute('aria-label', shuffle ? 'Phát ngẫu nhiên: bật' : 'Phát ngẫu nhiên: tắt'); }
function toggleFavorite(id) { if (!canWrite) return showToast('Chế độ chỉ nghe.'); state.favorites = state.favorites.includes(id) ? state.favorites.filter(item => item !== id) : [id, ...state.favorites]; saveState(); renderAll(); }
async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
async function pushFilesToGitHub(files, artistName, isFolderUpload) {
  const changes = files.map(file => ({
    path: (isFolderUpload ? `${profileRoot}artist/${file.webkitRelativePath}` : `${profileRoot}artist/${artistName}/${file.name}`).split('/').filter(Boolean).join('/'),
    read: () => fileToBase64(file)
  }));
  // Toàn bộ file trong 1 lần thêm = 1 commit duy nhất.
  await commitChanges(files.length === 1 ? `Add music: ${changes[0].path}` : `Add music: ${files.length} files`, changes);
  return true;
}
function base64FromBytes(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
async function syncPlaylistToGitHub(playlist) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const token = getGitHubToken();
  if (!token) throw new Error('Chưa có quyền chỉnh sửa để lưu playlist.');
  const safeName = playlist.name.replace(/[<>:"/\\|?*]/g, '-').trim();
  const path = `${profileRoot}playlist/${safeName}/playlist.json`;
  const content = JSON.stringify({ name: playlist.name, tracks: playlist.trackIds.map(id => allTracks().find(track => track.id === id)?.path).filter(Boolean) }, null, 2);
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const endpoint = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${encodedPath}`;
  const existing = await fetch(`${endpoint}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
  let sha;
  if (existing.ok) sha = (await existing.json()).sha;
  else if (existing.status !== 404) throw rejectedError('Không đọc được playlist.');
  const body = { message: `Update playlist: ${playlist.name}`, content: base64FromBytes(new TextEncoder().encode(content)), branch: githubBranch };
  if (sha) body.sha = sha;
  const response = await fetch(endpoint, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    const detail = await response.json().then(data => data?.message, () => '');
    throw rejectedError(`Không lưu được playlist (HTTP ${response.status}${detail ? ': ' + detail : ''}).`);
  }
  playlist.synced = true;
  saveState();
}
// Lỗi do GitHub chủ động từ chối (khác với mất mạng): không giữ thay đổi ở máy.
function rejectedError(message) { const error = new Error(message); error.rejected = true; return error; }
// Chụp trạng thái playlist trước khi sửa để hoàn tác nếu GitHub từ chối.
function snapshotPlaylist(playlist) { return { trackIds: [...playlist.trackIds], synced: playlist.synced }; }
function restorePlaylist(playlist, snapshot) {
  playlist.trackIds = snapshot.trackIds;
  playlist.synced = snapshot.synced;
  saveState();
  renderAll();
}
async function retryUnsyncedPlaylists() {
  if ((state.artistOrderPending || []).length) { try { await syncArtistOrderToGitHub(); } catch { /* vẫn giữ ở máy, thử lại sau */ } }
  const pending = state.playlists.filter(item => item.synced === false);
  for (const playlist of pending) {
    try { await syncPlaylistToGitHub(playlist); } catch { /* vẫn giữ ở máy, thử lại lần tải trang sau */ }
  }
}
// Mỗi khi mở xem 1 playlist, lấy thẳng playlist.json mới nhất từ GitHub để hiển thị,
// thay vì tin vào bản lưu cục bộ (tránh tình trạng các tab/máy khác nhau thấy khác nhau).
// Dùng GitHub Contents API (api.github.com) thay vì raw.githubusercontent.com, vì
// raw.githubusercontent.com chạy qua CDN riêng và cache nội dung vài phút — thêm
// query string né cache không ăn thua với CDN đó. Contents API trả dữ liệu mới ngay.
// Nếu playlist đang có thay đổi CHƯA kịp đồng bộ (synced === false) thì bỏ qua, không
// ghi đè, để không làm mất bài vừa thêm/xóa ở máy này.
async function refreshPlaylistFromGitHub(playlistId) {
  if (!githubRepo) return;
  const playlist = state.playlists.find(item => item.id === playlistId);
  if (!playlist || playlist.synced === false) return;
  try {
    const safeName = playlist.name.replace(/[<>:"/\\|?*]/g, '-').trim();
    const encodedPath = `${profileRoot}playlist/${safeName}/playlist.json`.split('/').map(encodeURIComponent).join('/');
    const token = getGitHubToken();
    const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const response = await fetch(`https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${encodedPath}?ref=${encodeURIComponent(githubBranch)}&t=${Date.now()}`, { headers, cache: 'no-store' });
    if (!response.ok) return;
    const file = await response.json();
    const bytes = Uint8Array.from(atob(file.content.replace(/\n/g, '')), char => char.charCodeAt(0));
    const remote = JSON.parse(new TextDecoder().decode(bytes));
    const tracks = (remote.tracks || []).map(path => seedTracks.find(track => track.path === path)?.id).filter(Boolean);
    playlist.trackIds = tracks;
    playlist.synced = true;
    saveState();
    if (view.type === 'playlist' && view.value === playlistId) renderAll();
  } catch { /* mạng lỗi hoặc chưa có file trên GitHub thì cứ giữ bản đang có */ }
}
function chooseUploadFolder(title = 'Chọn nghệ sĩ', exclude = '') {
  const folders = [...new Set(artists())].filter(name => name !== exclude);
  document.querySelector('#uploadDialogTitle').textContent = title;
  const dialog = document.querySelector('#uploadDialog');
  const select = document.querySelector('#uploadFolderSelect');
  select.replaceChildren(...folders.map(folder => new Option(folder, folder)));
  select.value = folders.includes(DEFAULT_ARTIST) ? DEFAULT_ARTIST : (folders[0] || '');
  select.hidden = !folders.length;
  document.querySelector('#uploadNewArtist').value = '';
  document.querySelector('#uploadNewArtist').hidden = true;
  document.querySelector('#uploadNewArtistBtn').hidden = false;
  dialog.showModal();
  return new Promise(resolve => { uploadFolderResolve = resolve; });
}
async function uploadFiles(files, targetFolder = '') {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const audioFiles = [...files].filter(file => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(file.name));
  if (!audioFiles.length) return showToast('Thư mục không có file nhạc hợp lệ.');
  let folder = targetFolder.trim();
  const isFolderUpload = audioFiles.some(file => file.webkitRelativePath);
  if (!folder && !isFolderUpload) {
    folder = await chooseUploadFolder();
    if (!folder) return;
  }
  try {
    await pushFilesToGitHub(audioFiles, folder, isFolderUpload);
    await loadLibrary(); refreshAfterGitChange();
    showToast(`Đã thêm ${audioFiles.length} bài hát vào thư viện.`);
    return true;
  } catch (error) { showToast(error.message); return false; }
}
async function collectDirectoryFiles(directoryHandle, parentPath = directoryHandle.name) {
  const files = [];
  for await (const entry of directoryHandle.values()) {
    const entryPath = `${parentPath}/${entry.name}`;
    if (entry.kind === 'directory') {
      files.push(...await collectDirectoryFiles(entry, entryPath));
      continue;
    }
    const file = await entry.getFile();
    Object.defineProperty(file, 'webkitRelativePath', { configurable: true, value: entryPath });
    files.push(file);
  }
  return files;
}
let pendingFolderFiles = null;
async function chooseFolderUpload() {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  if (window.isSecureContext && typeof window.showDirectoryPicker === 'function') {
    try {
      const directory = await window.showDirectoryPicker({ mode: 'read' });
      await uploadFiles(await collectDirectoryFiles(directory));
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Không thể đọc thư mục đã chọn.');
    }
    return;
  }
  // Trình duyệt không có showDirectoryPicker: dùng input thư mục, nếu không hỗ trợ thì chọn nhiều file rồi đặt tên nghệ sĩ.
  document.querySelector('#folderInput').click();
}
async function handleFolderInput(event) {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length) return;
  if (files.some(file => file.webkitRelativePath)) return uploadFiles(files);
  pendingFolderFiles = files;
  openCreateArtistDialog();
}
function updatePlayer() { const playerBar = document.querySelector('#playerBar'); const live = Boolean(currentTrack && !audio.paused); els.nowTitle.textContent = currentTrack?.title || 'Chưa chọn bài hát'; els.nowArtist.textContent = currentTrack?.artist || 'Chọn một bài để bắt đầu'; els.play.textContent = live ? 'Ⅱ' : '▶'; els.favorite.classList.toggle('active', Boolean(currentTrack && state.favorites.includes(currentTrack.id))); els.favorite.textContent = currentTrack && state.favorites.includes(currentTrack.id) ? '♥' : '♡'; playerBar?.classList.toggle('is-live', live); playerBar?.style.setProperty('--player-energy', (audio.muted ? 0 : audio.volume).toFixed(3)); updateRepeatButton(); syncMediaSession(); }
function updateRepeatButton() { const button = document.querySelector('#repeatButton'); const labels = { off: 'Tắt lặp', one: 'Lặp bài vô hạn' }; button.classList.toggle('active', repeatMode !== 'off'); button.title = labels[repeatMode]; button.textContent = repeatMode === 'one' ? '↻∞' : '↻'; }
function updatePlaylistRepeatButton() { const button = document.querySelector('#repeatPlaylistButton'); if (!button) return; button.hidden = view.type !== 'playlist' && view.type !== 'folder'; const label = view.type === 'folder' ? 'Nghệ sĩ' : 'Playlist'; button.classList.toggle('active', playlistRepeat); button.textContent = playlistRepeat ? `↻ ${label}` : `↻ Lặp ${label.toLocaleLowerCase('vi')}`; button.title = playlistRepeat ? `Tắt lặp ${label.toLocaleLowerCase('vi')}` : `Lặp ${label.toLocaleLowerCase('vi')} vô hạn`; }
function updateQueueRepeatButton() { const button = document.querySelector('#repeatQueueButton'); if (!button) return; button.textContent = queueRepeatLimit ? `↻${queueRepeatLimit}` : '↻'; button.title = queueRepeatLimit ? `Lặp hàng đợi ${queueRepeatLimit} lần` : 'Không lặp hàng đợi'; button.classList.toggle('active', queueRepeatLimit > 0); }
function moveQueue(direction) {
  if (!queue.length) return;
  const next = queueIndex + direction;
  if (next < 0 || next >= queue.length) {
    if (repeatMode === 'one') return playTrack(currentTrack);
    if (repeatsBySource(playbackSource) && playlistRepeat) {
      queueIndex = direction > 0 ? 0 : queue.length - 1;
      return playTrack(queue[queueIndex]);
    }
    if (queueRepeatRemaining > 0 && direction > 0) {
      queueRepeatRemaining -= 1;
      queueIndex = 0;
      return playTrack(queue[0]);
    }
    return;
  }
  queueIndex = next;
  playTrack(queue[queueIndex]);
}

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { view = { type: button.dataset.view, value: '' }; document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === button)); renderAll(); }));
els.artistList.addEventListener('click', event => { const edit = event.target.closest('[data-edit-artist]'); if (edit) return openArtistDialog(edit.dataset.editArtist); const remove = event.target.closest('[data-delete-artist]'); if (remove) return deleteArtist(remove.dataset.deleteArtist); const folder = event.target.closest('[data-folder]'); if (!folder) return; view = { type: 'folder', value: folder.dataset.folder }; document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active')); renderAll(); });
els.playlistList.addEventListener('click', event => { const edit = event.target.closest('[data-edit-playlist]'); if (edit) return openPlaylistDialog('rename', edit.dataset.editPlaylist); const remove = event.target.closest('[data-delete-playlist]'); if (remove) return deletePlaylist(remove.dataset.deletePlaylist); const playlist = event.target.closest('[data-playlist]'); if (playlist) { view = { type: 'playlist', value: playlist.dataset.playlist }; document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active')); renderAll(); refreshPlaylistFromGitHub(playlist.dataset.playlist); } });
els.trackList.addEventListener('click', event => { const row = event.target.closest('[data-track-id]'); if (!row) return; const id = row.dataset.trackId; if (reorderMatchesView()) { const move = event.target.closest('[data-move]'); if (move) moveInReorder(id, move.dataset.move); return; } const track = allTracks().find(item => item.id === id); if (event.target.closest('[data-select-dl]')) { if (downloadSelection.has(id)) downloadSelection.delete(id); else downloadSelection.add(id); renderTracks(); return updateDownloadToolbar(); }
  if (event.target.closest('[data-play]')) { playbackSource = sourceForView(); return playTrack(track, getVisibleTracks()); } if (event.target.closest('[data-favorite]')) return toggleFavorite(id); if (event.target.closest('[data-add-queue]')) return addToQueue(id); if (event.target.closest('[data-add]')) return addToPlaylist(id); if (event.target.closest('[data-edit-track]')) return openTrackDialog(id); if (event.target.closest('[data-move-artist]')) return moveTrackToArtist(id); if (event.target.closest('[data-save-local]')) return saveTrackLocal(id); if (event.target.closest('[data-remove-from-playlist]')) return removeTrackFromPlaylist(id); if (event.target.closest('[data-delete]')) return deleteTrack(id); if (!event.target.closest('button')) { playbackSource = sourceForView(); playTrack(track, getVisibleTracks()); } });
els.queueList.addEventListener('click', event => { const id = event.target.dataset.queuePlay; if (id) { const track = queue.find(item => item.id === id); if (track) playTrack(track); } });
document.querySelector('#createPlaylist').addEventListener('click', createPlaylist);
document.querySelector('#renameCurrentCollectionButton').addEventListener('click', () => { if (view.type === 'folder') openArtistDialog(view.value); if (view.type === 'playlist') openPlaylistDialog('rename', view.value); });
document.querySelector('#clearCurrentCollectionButton').addEventListener('click', clearCurrentCollection);
// Chuyển đường dẫn file nội bộ thành URL hợp lệ (encode #, ?, % để không bị cắt URL khi fetch).
function nativeFileUrl(filePath) {
  const encoded = String(filePath || '').split('/').map(seg => encodeURIComponent(seg)).join('/');
  return window.Capacitor.convertFileSrc('file://' + encoded);
}
// Mục "Upload": liệt kê nhạc trong Download/nhaccuatrung (chỉ APK). File gốc bị xóa sau khi đẩy lên GitHub thành công.
async function loadDownloadTracks() {
  const plugin = window.Capacitor?.Plugins?.Downloader || window.Capacitor?.registerPlugin?.('Downloader');
  if (!plugin) return showToast('Cần cài bản APK mới để dùng mục này.');
  try {
    const { files } = await plugin.list();
    downloadTracks = files.map(file => normalizeTrack({
      id: 'dl:' + file.name,
      title: file.name.replace(/\.[^.]+$/, ''),
      artist: 'Upload',
      path: String(file.path || '').replace(/^.*?\/Download\//, 'Download/'),
      src: nativeFileUrl(file.path),
      local: true,
      downloaded: true
    }));
    for (const id of [...downloadSelection]) if (!downloadTracks.some(track => track.id === id)) downloadSelection.delete(id);
    renderAll();
    ensureDurations(downloadTracks);
  } catch (error) { showToast(String(error?.message || error)); }
}
function updateDownloadToolbar() {
  const inDownloads = view.type === 'downloads';
  document.body.classList.toggle('view-downloads', inDownloads);
  const selectAll = document.querySelector('#selectAllDownloadsButton');
  const push = document.querySelector('#pushSelectedButton');
  if (!selectAll || !push) return;
  selectAll.hidden = !inDownloads || !downloadTracks.length;
  push.hidden = !inDownloads;
  const all = downloadTracks.length > 0 && downloadTracks.every(track => downloadSelection.has(track.id));
  selectAll.textContent = all ? '☐ Bỏ chọn tất cả' : '☑ Chọn tất cả';
  push.textContent = `⇪ Đẩy lên nghệ sĩ (${downloadSelection.size})`;
  push.disabled = downloadSelection.size === 0;
}
function toggleSelectAllDownloads() {
  const all = downloadTracks.every(track => downloadSelection.has(track.id));
  downloadSelection.clear();
  if (!all) downloadTracks.forEach(track => downloadSelection.add(track.id));
  renderTracks(); updateDownloadToolbar();
}
// Đẩy danh sách bài lên GitHub một lần: hỏi nghệ sĩ 1 lần (mặc định Other); đẩy thành công thì xóa file gốc trong Download/nhaccuatrung.
async function pushDownloadTracks(chosen) {
  if (!chosen.length) return showToast('Hãy chọn ít nhất một bài.');
  const button = document.querySelector('#pushSelectedButton');
  try {
    if (button) button.disabled = true;
    showToast(`Đang đọc ${chosen.length} bài...`);
    const files = [];
    for (const track of chosen) {
      const resp = await fetch(track.src);
      if (!resp.ok) throw new Error(`Không đọc được file “${track.title}” (HTTP ${resp.status}).`);
      const blob = await resp.blob();
      if (!blob.size) throw new Error(`File “${track.title}” bị rỗng.`);
      files.push(new File([blob], track.path.split('/').pop(), { type: blob.type || 'audio/mpeg' }));
    }
    // Chỉ xóa file trên điện thoại khi đã đẩy lên GitHub thành công (uploadFiles trả true).
    const uploaded = await uploadFiles(files);
    downloadSelection.clear();
    if (uploaded === true) {
      const plugin = window.Capacitor?.Plugins?.Downloader || window.Capacitor?.registerPlugin?.('Downloader');
      try {
        const result = await plugin.delete({ names: chosen.map(track => track.path.split('/').pop()) });
        const failed = result?.failed?.length || 0;
        showToast(failed ? `Đã thêm bài hát, còn ${failed} file chưa dọn được khỏi máy.` : `Đã thêm ${result.deleted.length} bài hát vào thư viện.`);
      } catch { showToast('Đã thêm bài hát nhưng chưa dọn được file trên máy (hãy cài APK bản mới).'); }
      await loadDownloadTracks();
    } else renderTracks();
  } catch (error) { showToast('Lỗi: ' + String(error?.message || error)); }
  finally { updateDownloadToolbar(); }
}
function pushSelectedDownloads() { return pushDownloadTracks(downloadTracks.filter(track => downloadSelection.has(track.id))); }
// Tải nhạc mới đi thẳng qua GitHub Actions -> push trực tiếp lên repo (không còn bước trung gian tải về máy rồi đẩy lại).
document.querySelector('#selectAllDownloadsButton')?.addEventListener('click', toggleSelectAllDownloads);
document.querySelector('#pushSelectedButton')?.addEventListener('click', pushSelectedDownloads);
// APK không dùng tải lên thủ công: bài đi qua nút Download (tự xử lý) hoặc tab Upload.
if (isNativeApp) document.querySelectorAll('#fileUploadButton, #folderUploadButton').forEach(el => { el.hidden = true; el.style.display = 'none'; });
// Hẹn giờ: 2 chế độ — "Hẹn giờ tắt" (tắt vào giờ cố định) và "Đếm ngược tắt" (tắt sau N giờ/phút). Chỉ dùng trong APK.
(function setupSleepTimer() {
  const KEY = 'nhac-cua-trung-sleep-timer';
  const button = document.querySelector('#sleepTimerButton');
  const dialog = document.querySelector('#sleepTimerDialog');
  const chip = document.querySelector('#sleepTimerChip');
  if (!button || !dialog || !chip) return;
  if (!isNativeApp) { button.hidden = true; chip.hidden = true; return; }
  button.hidden = false;
  const $ = id => document.querySelector(id);
  const status = $('#sleepTimerStatus'), clockInput = $('#sleepTimerClock');
  const pad = n => String(n).padStart(2, '0');
  const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  let mode = 'clock', active = null, timeoutId = 0, tickId = 0;
  function setMode(next) {
    mode = next;
    $('#modeClock').classList.toggle('active', mode === 'clock');
    $('#modeCountdown').classList.toggle('active', mode === 'countdown');
    $('#paneClock').hidden = mode !== 'clock';
    $('#paneCountdown').hidden = mode !== 'countdown';
  }
  const countdownText = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`; };
  function refresh() {
    const on = !!active && active.endAt > Date.now();
    button.classList.toggle('timer-active', on);
    chip.hidden = !on;
    if (!on) { button.title = 'Hẹn giờ'; status.textContent = 'Chưa đặt hẹn giờ.'; return; }
    const left = active.endAt - Date.now();
    chip.textContent = active.mode === 'clock' ? `Tắt ${hhmm(new Date(active.endAt))}` : countdownText(left);
    status.textContent = active.mode === 'clock' ? `Nhạc sẽ tắt lúc ${hhmm(new Date(active.endAt))} (còn ${countdownText(left)}).` : `Nhạc sẽ tắt sau ${countdownText(left)}.`;
    button.title = status.textContent;
  }
  function clear() {
    clearTimeout(timeoutId); clearInterval(tickId); active = null;
    try { localStorage.removeItem(KEY); } catch {}
    refresh();
  }
  function fire() { clear(); audio.pause(); try { showToast('Đã tắt nhạc theo hẹn giờ.'); } catch {} }
  function start(m, endAt) {
    clear();
    active = { mode: m, endAt };
    try { localStorage.setItem(KEY, JSON.stringify(active)); } catch {}
    timeoutId = setTimeout(fire, Math.max(0, endAt - Date.now()));
    tickId = setInterval(() => { if (Date.now() >= endAt) fire(); else refresh(); }, 1000);
    refresh();
  }
  function resetInputs() {
    clockInput.value = hhmm(new Date(Date.now() + 3600000));
    $('#sleepTimerHours').value = 1; $('#sleepTimerMinutes').value = 0;
  }
  resetInputs();
  try { const saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved?.endAt > Date.now()) start(saved.mode, saved.endAt); else localStorage.removeItem(KEY); } catch {}
  const open = () => { if (active) setMode(active.mode); else resetInputs(); refresh(); dialog.showModal(); };
  button.addEventListener('click', open);
  chip.addEventListener('click', open);
  $('#modeClock').addEventListener('click', () => setMode('clock'));
  $('#modeCountdown').addEventListener('click', () => setMode('countdown'));
  $('#cancelSleepTimer').addEventListener('click', () => dialog.close());
  $('#clearSleepTimer').addEventListener('click', () => { clear(); dialog.close(); });
  $('#startSleepTimer').addEventListener('click', () => {
    if (mode === 'clock') {
      const [h, m] = (clockInput.value || '').split(':').map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) { status.textContent = 'Hãy chọn giờ tắt.'; return; }
      const t = new Date(); t.setHours(h, m, 0, 0);
      if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1); // giờ đã qua -> hôm sau
      start('clock', t.getTime());
    } else {
      const total = Math.min((Number($('#sleepTimerHours').value) || 0) * 60 + (Number($('#sleepTimerMinutes').value) || 0), 24 * 60);
      if (total <= 0) { status.textContent = 'Hãy nhập số giờ hoặc phút lớn hơn 0.'; return; }
      start('countdown', Date.now() + total * 60000);
    }
    dialog.close();
  });
})();
(function setupDownloadsNav() {
  const button = document.querySelector('#downloadsNav');
  if (!button) return;
  if (!isNativeApp) { button.hidden = true; return; }
  button.addEventListener('click', loadDownloadTracks);
})();
document.querySelector('#fileInput').addEventListener('change', event => { uploadFiles(event.target.files); event.target.value = ''; });
document.querySelector('#artistFileInput').addEventListener('change', event => { const artistName = pendingArtistUpload; pendingArtistUpload = ''; uploadFiles(event.target.files, artistName); event.target.value = ''; });
document.querySelector('#folderUploadButton').addEventListener('click', chooseFolderUpload);
document.querySelector('#fileUploadButton').addEventListener('click', () => document.querySelector('#fileInput').click());
document.querySelector('#folderInput').addEventListener('change', handleFolderInput);
// Nút Download: mở hộp thoại Tải nhạc ngay trong layout app & web (tìm từ YouTube + MP3, gọi GitHub Actions tải thẳng vào thư viện).
(function setupDownloadMusicDialog() {
  const button = document.querySelector('#downloadButton');
  const dialog = document.querySelector('#downloadMusicDialog');
  const queryInput = document.querySelector('#downloadQueryInput');
  const searchBtn = document.querySelector('#downloadSearchBtn');
  const sourceTabs = document.querySelector('#downloadSourceTabs');
  const resultsList = document.querySelector('#downloadResultsList');
  const linkPreviewBox = document.querySelector('#downloadLinkPreview');
  const directTitleWrap = document.querySelector('#downloadDirectTitleWrap');
  const titleInput = document.querySelector('#downloadTitleInput');
  const artistSelect = document.querySelector('#downloadArtistSelect');
  const newArtistBtn = document.querySelector('#downloadNewArtistBtn');
  const newArtistInput = document.querySelector('#downloadNewArtistInput');
  const statusText = document.querySelector('#downloadStatusText');
  const cancelBtn = document.querySelector('#cancelDownloadMusic');
  const confirmBtn = document.querySelector('#confirmDownloadMusic');
  if (!button || !dialog) return;

  let searchSource = 'all';
  let searchResults = [];
  let lastSearchQuery = '';
  const fetchedSources = new Set();
  let selectedResult = null;
  let previewingId = null;
  let previewRange = null; // { start, end } hoặc null khi nghe cả bài
  let directTrimStart = '';
  let directTrimEnd = '';
  let searchToken = 0;

  function syncDirectControls(showDirect) {
    if (directTitleWrap) directTitleWrap.hidden = !showDirect;
    if (confirmBtn) confirmBtn.hidden = !showDirect;
  }

  // Trạng thái nguồn do workflow "Check Sources" tự kiểm tra từ GitHub Actions (sources.json). Chưa có thông tin = coi như tải được.
  let sourceStatus = null;
  const SOURCE_NAMES = { zing: 'Zing MP3', sc: 'SoundCloud', yt: 'YouTube' };
  function sourceUsable(src) {
    const ok = key => !sourceStatus || sourceStatus[key]?.ok !== false;
    // Trên trình duyệt web, Zing/SoundCloud bị chặn CORS nên chỉ tìm được trong APK (vẫn dán link trực tiếp được)
    if (src === 'zing') return isNativeApp && ok('zing');
    if (src === 'sc') return isNativeApp && ok('sc');
    if (src === 'yt') return ok('yt');
    return false;
  }
  function visibleSources() {
    return ['zing', 'sc', 'yt'].filter(sourceUsable);
  }
  function applySourceTabs() {
    if (!sourceTabs) return;
    sourceTabs.querySelectorAll('[data-dl-source]').forEach(btn => {
      const src = btn.dataset.dlSource;
      btn.hidden = src !== 'all' && !sourceUsable(src);
    });
    updateLinkHint();
    if (searchSource !== 'all' && !sourceUsable(searchSource)) {
      searchSource = 'all';
      sourceTabs.querySelectorAll('[data-dl-source]').forEach(b => b.classList.toggle('active', b.dataset.dlSource === 'all'));
    }
  }
  // Link dán trực tiếp: chỉ nhận nguồn đang tải được (theo sources.json)
  const LINK_NAMES = { zing: 'Zing MP3', sc: 'SoundCloud', yt: 'YouTube', spotify: 'Spotify', nct: 'NCT', tiktok: 'TikTok' };
  function linkSource(url) {
    const u = String(url || '').toLowerCase();
    if (/youtube\.com|youtu\.be/.test(u)) return 'yt';
    if (/soundcloud\.com/.test(u)) return 'sc';
    if (/zingmp3\.vn|mp3\.zing\.vn/.test(u)) return 'zing';
    if (/spotify\.com/.test(u)) return 'spotify';
    if (/nhaccuatui\.com/.test(u)) return 'nct';
    if (/tiktok\.com/.test(u)) return 'tiktok';
    return '';
  }
  function linkUsable(key) {
    return !key || !sourceStatus || sourceStatus[key]?.ok !== false;
  }
  function blockedLinkMessage(url) {
    const key = linkSource(url);
    if (linkUsable(key)) return '';
    return `Link ${LINK_NAMES[key]} hiện không tải được (${sourceStatus[key]?.detail ? 'bị chặn trên máy chủ tải' : 'nguồn đang lỗi'}). Hãy dùng nguồn khác.`;
  }
  function updateLinkHint() {
    const label = document.querySelector('label[for="downloadQueryInput"]');
    if (!label) return;
    // Chỉ ghi những nguồn có tab (tìm và tải được); link nguồn khác vẫn dán được
    const names = visibleSources().map(k => SOURCE_NAMES[k]);
    label.textContent = names.length ? `Tên bài hát hoặc link (${names.join(', ')})` : 'Tên bài hát hoặc link nhạc';
  }
  function blockedSourcesNote() {
    if (!sourceStatus) return '';
    const off = ['zing', 'sc', 'yt'].filter(k => sourceStatus[k]?.ok === false).map(k => SOURCE_NAMES[k]);
    return off.length ? `Đang ẩn nguồn không tải được: ${off.join(', ')}.` : '';
  }
  async function loadSourceStatus() {
    if (!githubRepo) return;
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${githubRepo.owner}/${githubRepo.name}/${githubBranch}/sources.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.sources === 'object') sourceStatus = data.sources;
    } catch { /* không đọc được thì giữ nguyên: hiện mọi tab */ }
    applySourceTabs();
    if (!statusText.textContent) setStatus(blockedSourcesNote());
  }
  applySourceTabs();

  function setStatus(msg) {
    statusText.textContent = msg || '';
    statusText.hidden = !msg;
  }

  function cleanSongTitle(raw) {
    return String(raw || '')
      .replace(/[\(\[][^\)\]]*(official|mv|music video|lyric|audio|4k|hd|video)[^\)\]]*[\)\]]/gi, ' ')
      .replace(/\|[^|]*(official|mv|music video|lyric|audio|4k|hd|video)[^|]*/gi, ' ')
      .replace(/\|/g, ' - ')
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-]+|[\s\-]+$/g, '')
      .trim();
  }

  function updateTabCounts() {
    if (!sourceTabs) return;
    const ytCount = searchResults.filter(i => i.source === 'yt').length;
    const scCount = searchResults.filter(i => i.source === 'sc').length;
    const zingCount = searchResults.filter(i => i.source === 'zing').length;
    const labels = {
      all: searchResults.length ? `Tất cả (${searchResults.length})` : 'Tất cả',
      zing: zingCount ? `Zing (${zingCount})` : 'Zing MP3',
      yt: ytCount ? `YT (${ytCount})` : 'YouTube',
      sc: scCount ? `SC (${scCount})` : 'SoundCloud'
    };
    sourceTabs.querySelectorAll('[data-dl-source]').forEach(btn => {
      btn.textContent = labels[btn.dataset.dlSource] || btn.textContent;
    });
  }

  function closePreview() {
    previewingId = null;
    previewRange = null;
    resultsList.querySelectorAll('.download-inline-preview').forEach(el => el.remove());
    resultsList.querySelectorAll('.download-preview-btn.is-playing').forEach(btn => {
      btn.classList.remove('is-playing');
      btn.textContent = '▶';
      btn.title = 'Nghe thử';
    });
    if (linkPreviewBox) { linkPreviewBox.hidden = true; linkPreviewBox.innerHTML = ''; }
  }

  function extractYtVideoId(url) {
    const m = /(?:[?&]v=|youtu\.be\/|youtube\.com\/(?:shorts|embed)\/)([a-zA-Z0-9_-]{6,})/i.exec(String(url || ''));
    return m ? m[1] : '';
  }

  function isSoundCloudUrl(url) {
    return /^https?:\/\/(m\.|www\.)?soundcloud\.com\/.+/i.test(String(url || '').trim());
  }

  function ytEmbedUrl(videoId, range) {
    let u = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&enablejsapi=1`;
    if (range && Number.isFinite(range.start) && range.start > 0) u += `&start=${Math.floor(range.start)}`;
    if (range && Number.isFinite(range.end) && range.end > 0) u += `&end=${Math.ceil(range.end)}`;
    return u;
  }

  function scEmbedUrl(trackUrl) {
    return `https://w.soundcloud.com/player/?url=${encodeURIComponent(trackUrl)}&color=%238ef0d1&auto_play=true&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false`;
  }

  function ytCmd(iframe, func) {
    try { iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: '' }), '*'); } catch {}
  }

  const SVG_PAUSE = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9"/><rect x="7" y="1.5" width="3" height="9"/></svg>';
  const SVG_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><polygon points="2.5,1.5 10.5,6 2.5,10.5"/></svg>';

  function trimBarHtml(duration, hasTrimPlay, startRaw = '', endRaw = '') {
    const maxSec = duration > 5 ? Math.floor(duration) : 600;
    const parsedStart = parseTrimSeconds(startRaw);
    const sVal = Math.max(0, Math.min(maxSec - 1, Number.isFinite(parsedStart) && parsedStart !== null ? Math.floor(parsedStart) : 0));
    const parsedEnd = parseTrimSeconds(endRaw);
    const eVal = Math.max(sVal + 1, Math.min(maxSec, Number.isFinite(parsedEnd) && parsedEnd !== null ? Math.floor(parsedEnd) : maxSec));
    const leftPct = (sVal / maxSec * 100).toFixed(2);
    const widthPct = ((eVal - sVal) / maxSec * 100).toFixed(2);
    return `<div class="download-inline-trim" data-trim-max="${maxSec}">`
      + `<div class="trim-head">`
      + `<span class="trim-time-readout">Cắt: <strong data-trim-label>${formatTime(sVal)} → ${formatTime(eVal)}</strong> <span data-trim-len>(${formatTime(eVal - sVal)})</span></span>`
      + `<span class="trim-actions">`
      + `<button type="button" class="secondary-button" data-trim-reset title="Đặt lại nguyên bài">↺</button>`
      + (hasTrimPlay ? `<button type="button" class="secondary-button" data-trim-toggle title="Tạm dừng / Phát">${SVG_PAUSE}</button><button type="button" class="secondary-button" data-trim-play>${SVG_PLAY}<span>Đoạn cắt</span></button>` : '')
      + `</span></div>`
      + `<div class="trim-slider">`
      + `<div class="trim-rail"><div class="trim-fill" data-trim-fill style="left:${leftPct}%;width:${widthPct}%"></div></div>`
      + `<input type="range" min="0" max="${maxSec}" step="1" value="${sVal}" data-trim-start aria-label="Điểm bắt đầu cắt">`
      + `<input type="range" min="0" max="${maxSec}" step="1" value="${eVal}" data-trim-end aria-label="Điểm kết thúc cắt">`
      + `</div>`
      + `<div class="trim-scale"><span>0:00</span><span>${formatTime(Math.floor(maxSec / 2))}</span><span>${formatTime(maxSec)}</span></div>`
      + `</div>`;
  }

  function inlinePreviewHtml(item) {
    let media = '';
    if (item.videoId) {
      media = `<iframe src="${ytEmbedUrl(item.videoId, previewRange)}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
    } else if (item.source === 'sc' && isSoundCloudUrl(item.query)) {
      media = `<iframe class="download-sc-frame" src="${scEmbedUrl(item.query)}" allow="autoplay"></iframe>`;
    } else if (item.previewUrl) {
      media = `<audio controls autoplay src="${esc(item.previewUrl)}"></audio>`;
    }
    const canTrimPlay = Boolean(item.videoId || (item.source !== 'sc' && item.previewUrl));
    return `<div class="download-inline-preview">${media}${trimBarHtml(item.duration, canTrimPlay, item.trimStart || '', item.trimEnd || '')}</div>`;
  }

  function normalizeTrimInput(raw) {
    return String(raw || '').trim().replace(/;/g, ':');
  }

  function parseTrimSeconds(raw) {
    const v = normalizeTrimInput(raw);
    if (!v) return null;
    if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(v)) return NaN;
    return v.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
  }

  function bindTrimBar(container, onPlayRange, onTrimChange) {
    if (!container) return;
    const bar = container.querySelector('.download-inline-trim');
    if (!bar) return;
    const maxSec = Number(bar.dataset.trimMax) || 600;
    const sIn = bar.querySelector('[data-trim-start]');
    const eIn = bar.querySelector('[data-trim-end]');
    const fill = bar.querySelector('[data-trim-fill]');
    const label = bar.querySelector('[data-trim-label]');
    const lenEl = bar.querySelector('[data-trim-len]');
    const resetBtn = bar.querySelector('[data-trim-reset]');
    const toggleBtn = bar.querySelector('[data-trim-toggle]');
    const pBtn = bar.querySelector('[data-trim-play]');
    let ytPaused = false;

    const previewAudio = container.querySelector('audio');
    if (previewAudio) {
      previewAudio.addEventListener('timeupdate', () => {
        if (previewRange && Number.isFinite(previewRange.end) && previewAudio.currentTime >= previewRange.end) {
          previewAudio.pause();
        }
      });
    }

    toggleBtn?.addEventListener('click', e => {
      e.stopPropagation();
      const iframe = container.querySelector('iframe');
      if (iframe) {
        ytPaused = !ytPaused;
        ytCmd(iframe, ytPaused ? 'pauseVideo' : 'playVideo');
        toggleBtn.innerHTML = ytPaused ? SVG_PLAY : SVG_PAUSE;
        return;
      }
      if (previewAudio) {
        if (previewAudio.paused) { previewAudio.play().catch(() => {}); toggleBtn.innerHTML = SVG_PAUSE; }
        else { previewAudio.pause(); toggleBtn.innerHTML = SVG_PLAY; }
      }
    });

    function sync(activeHandle) {
      let s = Number(sIn.value);
      let e = Number(eIn.value);
      if (s >= e) {
        if (activeHandle === 'start') { s = Math.max(0, e - 1); sIn.value = s; }
        else { e = Math.min(maxSec, s + 1); eIn.value = e; }
      }
      // Đưa thanh đang kéo lên trên để không bị kẹt khi 2 đầu gần nhau
      sIn.style.zIndex = s > maxSec - 10 ? '4' : '2';
      eIn.style.zIndex = '3';
      fill.style.left = `${(s / maxSec * 100).toFixed(2)}%`;
      fill.style.width = `${((e - s) / maxSec * 100).toFixed(2)}%`;
      label.textContent = `${formatTime(s)} → ${formatTime(e)}`;
      lenEl.textContent = `(${formatTime(e - s)})`;
      if (onTrimChange) onTrimChange(s > 0 ? formatTime(s) : '', e < maxSec ? formatTime(e) : '');
    }

    sIn?.addEventListener('input', () => sync('start'));
    eIn?.addEventListener('input', () => sync('end'));
    resetBtn?.addEventListener('click', e => {
      e.stopPropagation();
      const hadRange = Boolean(previewRange);
      sIn.value = 0;
      eIn.value = maxSec;
      previewRange = null;
      sync('start');
      setStatus('Đã đặt lại nguyên bài.');
      if (hadRange && onPlayRange) onPlayRange();
    });
    pBtn?.addEventListener('click', e => {
      e.stopPropagation();
      const s = Number(sIn.value);
      const en = Number(eIn.value);
      if (!audio.paused) audio.pause();
      ytPaused = false;
      if (toggleBtn) toggleBtn.innerHTML = SVG_PAUSE;
      previewRange = (s > 0 || en < maxSec) ? { start: s, end: en < maxSec ? en : null } : null;
      setStatus(`Đang nghe thử đoạn cắt: ${formatTime(s)} → ${formatTime(en)}`);
      if (previewAudio) {
        previewAudio.currentTime = s;
        previewAudio.play().catch(() => {});
        return;
      }
      if (onPlayRange) onPlayRange();
    });
  }

  function renderDirectLinkPanel(url) {
    if (!linkPreviewBox) return;
    if (!/^https?:\/\//i.test(url)) {
      linkPreviewBox.hidden = true;
      linkPreviewBox.innerHTML = '';
      return;
    }
    const vid = extractYtVideoId(url);
    const isSc = !vid && isSoundCloudUrl(url);
    const media = vid
      ? `<iframe src="${ytEmbedUrl(vid, previewRange)}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media" allowfullscreen></iframe>`
      : (isSc ? `<iframe class="download-sc-frame" src="${scEmbedUrl(url)}" allow="autoplay"></iframe>` : '');
    linkPreviewBox.innerHTML = `${media}${trimBarHtml(0, Boolean(vid), directTrimStart, directTrimEnd)}`;
    linkPreviewBox.hidden = false;
    syncDirectControls(true);
    bindTrimBar(linkPreviewBox, () => {
      const iframe = linkPreviewBox.querySelector('iframe');
      if (iframe && vid) iframe.src = ytEmbedUrl(vid, previewRange);
    }, (s, e) => { directTrimStart = s; directTrimEnd = e; });
  }

  function renderSearchResults() {
    updateTabCounts();
    const filtered = searchSource === 'all' ? searchResults : searchResults.filter(item => item.source === searchSource);
    resultsList.hidden = false;
    if (!filtered.length) {
      const msg = 'Không tìm thấy kết quả phù hợp. Bạn vẫn có thể bấm “Tải về thư viện” để tải trực tiếp.';
      resultsList.innerHTML = `<div class="download-results-empty">${msg}</div>`;
      syncDirectControls(true);
      return;
    }
    syncDirectControls(false);
    resultsList.innerHTML = filtered.map((item, idx) => {
      if (typeof item.customTitle !== 'string') item.customTitle = cleanSongTitle(item.title) || item.title;
      const active = selectedResult && selectedResult.id === item.id;
      const isPrev = previewingId === item.id;
      const meta = [item.author, item.duration ? formatTime(item.duration) : ''].filter(Boolean).join(' · ');
      const canPreview = Boolean(item.videoId || item.previewUrl || item.zingId || (item.source === 'sc' && isSoundCloudUrl(item.query)));
      return `<div class="download-result-wrap" data-dl-wrap="${idx}">`
        + `<div class="download-result-item${active ? ' is-selected' : ''}" role="button" tabindex="0" data-dl-idx="${idx}">`
        + `<img class="download-result-thumb" src="${esc(item.thumb || LOGO_URL)}" alt="" loading="lazy">`
        + `<div class="download-result-body">`
        + `<input type="text" class="download-result-title-input" data-dl-title="${idx}" value="${esc(item.customTitle)}" title="${esc(item.title)}" placeholder="Tên bài muốn lưu..." maxlength="120" autocomplete="off">`
        + `<div class="download-result-sub">`
        + `<span class="download-result-meta">${esc(meta || item.sourceLabel)}</span>`
        + `<span class="download-result-right">`
        + `<span class="download-result-badge">${esc(item.sourceLabel)}</span>`
        + (canPreview ? `<button type="button" class="download-preview-btn${isPrev ? ' is-playing' : ''}" data-dl-preview="${idx}" title="${isPrev ? 'Đóng nghe thử' : 'Nghe thử'}">${isPrev ? '■' : '▶'}</button>` : '')
        + `<button type="button" class="download-item-btn" data-dl-download="${idx}" title="Tải bản này">↓ Tải</button>`
        + `</span></div></div></div>`
        + (isPrev ? inlinePreviewHtml(item) : '')
        + `</div>`;
    }).join('');
    resultsList.querySelectorAll('[data-dl-title]').forEach(input => {
      const idx = Number(input.dataset.dlTitle);
      const picked = filtered[idx];
      input.addEventListener('click', e => e.stopPropagation());
      input.addEventListener('input', () => {
        if (picked) picked.customTitle = input.value;
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const dlBtn = resultsList.querySelector(`[data-dl-download="${idx}"]`);
          if (picked) submitDownload(picked, dlBtn);
        }
      });
    });
    resultsList.querySelectorAll('[data-dl-download]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const idx = Number(btn.dataset.dlDownload);
        const picked = filtered[idx];
        if (!picked) return;
        selectedResult = picked;
        submitDownload(picked, btn);
      });
    });
    resultsList.querySelectorAll('[data-dl-idx]').forEach(el => {
      el.addEventListener('click', e => {
        if (e.target.closest('[data-dl-title], [data-dl-download]')) return;
        const previewBtn = e.target.closest('[data-dl-preview]');
        const idx = Number(el.dataset.dlIdx);
        const picked = filtered[idx];
        if (!picked) return;
        const switched = !selectedResult || selectedResult.id !== picked.id;
        selectedResult = picked;
        // Zing: lấy link nghe thử khi cần (link có hạn nên không lấy sẵn cho mọi kết quả)
        if (picked.zingId && !picked.previewUrl && (previewBtn || switched) && previewingId !== picked.id) {
          setStatus('Đang lấy bản nghe thử từ Zing...');
          zingPreviewUrl(picked.zingId).then(url => {
            if (!url) return setStatus('Không lấy được bản nghe thử Zing (vẫn bấm “↓ Tải” được).');
            picked.previewUrl = url;
            if (!audio.paused) audio.pause();
            previewRange = null;
            previewingId = picked.id;
            renderSearchResults();
            setStatus(`Đã chọn (${picked.sourceLabel}): ${picked.title}`);
          });
          return;
        }
        if (switched) previewRange = null;
        if (previewBtn) {
          if (previewingId === picked.id) {
            previewingId = null;
            previewRange = null;
          } else {
            if (!audio.paused) audio.pause();
            const sSec = parseTrimSeconds(picked.trimStart);
            const eSec = parseTrimSeconds(picked.trimEnd);
            previewRange = (!Number.isNaN(sSec) && !Number.isNaN(eSec) && (sSec !== null || eSec !== null) && (sSec === null || eSec === null || eSec > sSec))
              ? { start: sSec, end: eSec } : null;
            previewingId = picked.id;
          }
        } else if (switched) {
          previewingId = picked.id;
          if (!audio.paused && (picked.videoId || picked.previewUrl || picked.source === 'sc')) audio.pause();
        }
        renderSearchResults();
        setStatus(`Đã chọn (${picked.sourceLabel}): ${picked.title}`);
        if (previewingId === picked.id) {
          const wrap = resultsList.querySelector(`[data-dl-wrap="${idx}"]`);
          wrap?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    });
    const openWrap = resultsList.querySelector('.download-inline-preview');
    if (openWrap) {
      const openItem = filtered.find(i => i.id === previewingId);
      bindTrimBar(openWrap, () => {
        const iframe = openWrap.querySelector('iframe');
        if (iframe && openItem?.videoId) iframe.src = ytEmbedUrl(openItem.videoId, previewRange);
      }, (s, e) => {
        if (openItem) { openItem.trimStart = s; openItem.trimEnd = e; }
      });
    }
  }

  async function searchPiped(q, filter, source, sourceLabel, timeoutMs = 9000) {
    try {
      const res = await fetchWithTimeout(`https://api.piped.private.coffee/search?q=${encodeURIComponent(q)}&filter=${filter}`, {}, timeoutMs);
      if (!res.ok) return [];
      const data = await res.json();
      const seen = new Set();
      const out = [];
      for (const item of (data.items || [])) {
        if (item.type !== 'stream' || !item.url || !item.title || seen.has(item.url)) continue;
        seen.add(item.url);
        const vidMatch = /[?&]v=([a-zA-Z0-9_-]{6,})/.exec(item.url);
        out.push({
          id: `${source}:${item.url}`,
          source,
          sourceLabel,
          videoId: vidMatch ? vidMatch[1] : '',
          title: item.title,
          author: item.uploaderName || '',
          duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0,
          thumb: item.thumbnail || '',
          query: 'https://www.youtube.com' + item.url
        });
      }
      return out;
    } catch { return []; }
  }

  function searchYouTube(q) {
    return searchPiped(q, 'videos', 'yt', 'YT');
  }

  function nativeDownloader() {
    return isNativeApp ? (window.Capacitor?.Plugins?.Downloader || window.Capacitor?.registerPlugin?.('Downloader')) : null;
  }

  async function searchZing(q) {
    const plugin = nativeDownloader();
    if (!plugin?.searchZing) return [];
    try {
      const res = await plugin.searchZing({ query: q, limit: 20 });
      return (res?.items || [])
        .filter(item => item.url && item.title)
        .map(item => ({
          id: 'zing:' + item.id,
          source: 'zing',
          sourceLabel: 'Zing',
          zingId: item.id,
          title: item.title,
          author: item.author || '',
          duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0,
          thumb: item.thumb || '',
          query: item.url
        }));
    } catch { return []; }
  }

  async function zingPreviewUrl(id) {
    const plugin = nativeDownloader();
    if (!plugin?.zingStream) return '';
    try { return (await plugin.zingStream({ id }))?.url || ''; } catch { return ''; }
  }

  async function searchSoundCloud(q) {
    if (!isNativeApp) return [];
    const plugin = window.Capacitor?.Plugins?.Downloader || window.Capacitor?.registerPlugin?.('Downloader');
    if (!plugin?.searchSoundCloud) return [];
    try {
      const res = await plugin.searchSoundCloud({ query: q, limit: 30 });
      return (res?.items || [])
        .filter(item => item.url && item.title)
        .map(item => ({
          id: 'sc:' + item.url,
          source: 'sc',
          sourceLabel: 'SC',
          title: item.title,
          author: item.author || '',
          duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0,
          thumb: item.thumb || '',
          query: item.url
        }));
    } catch { return []; }
  }

  async function runSearch(onlyMissing = false) {
    const q = queryInput.value.trim();
    if (!q) { setStatus('Hãy nhập tên bài hát để tìm kiếm.'); queryInput.focus(); return; }
    if (/^https?:\/\//i.test(q)) {
      const blocked = blockedLinkMessage(q);
      if (blocked) { resultsList.hidden = true; if (linkPreviewBox) linkPreviewBox.hidden = true; syncDirectControls(false); setStatus(blocked); return; }
      selectedResult = null;
      resultsList.hidden = true;
      renderDirectLinkPanel(q);
      setStatus('Đã nhận link trực tiếp — bấm “Tải về thư viện” để tải ngay.');
      return;
    }
    const isNewQuery = q !== lastSearchQuery;
    if (isNewQuery) {
      lastSearchQuery = q;
      searchResults = [];
      fetchedSources.clear();
      selectedResult = null;
      closePreview();
    }
    const desired = searchSource === 'all' ? visibleSources() : [searchSource];
    if (!desired.length) { setStatus('Hiện không có nguồn nào tải được. Hãy thử lại sau.'); return; }
    const toFetch = onlyMissing ? desired.filter(s => !fetchedSources.has(s)) : desired;
    if (!toFetch.length) {
      renderSearchResults();
      return;
    }
    const token = ++searchToken;
    if (!onlyMissing) {
      selectedResult = null;
      closePreview();
      searchResults = searchResults.filter(item => !toFetch.includes(item.source));
      toFetch.forEach(s => fetchedSources.delete(s));
    }
    updateTabCounts();
    resultsList.hidden = false;
    const sourceNames = SOURCE_NAMES;
    const loadingText = toFetch.length === 1
      ? `Đang tìm trên ${sourceNames[toFetch[0]]}...`
      : `Đang tìm từ ${toFetch.map(s => sourceNames[s]).join(', ')}...`;
    resultsList.innerHTML = `<div class="download-results-empty">${loadingText}</div>`;
    searchBtn.disabled = true;
    setStatus('');
    try {
      const fetchers = { zing: searchZing, yt: searchYouTube, sc: searchSoundCloud };
      const resultsBySource = {};
      await Promise.all(toFetch.map(async src => {
        resultsBySource[src] = await fetchers[src](q);
      }));
      if (token !== searchToken) return;
      toFetch.forEach(s => fetchedSources.add(s));
      const kept = searchResults.filter(item => !toFetch.includes(item.source));
      const buckets = {
        zing: resultsBySource.zing || kept.filter(i => i.source === 'zing'),
        sc: resultsBySource.sc || kept.filter(i => i.source === 'sc'),
        yt: resultsBySource.yt || kept.filter(i => i.source === 'yt')
      };
      const merged = [];
      const maxLen = Math.max(buckets.zing.length, buckets.sc.length, buckets.yt.length);
      for (let i = 0; i < maxLen; i++) {
        if (buckets.zing[i]) merged.push(buckets.zing[i]);
        if (buckets.sc[i]) merged.push(buckets.sc[i]);
        if (buckets.yt[i]) merged.push(buckets.yt[i]);
      }
      searchResults = merged;
      renderSearchResults();
    } finally {
      if (token === searchToken) searchBtn.disabled = false;
    }
  }

  function openDialog() {
    if (!canWrite) return showToast('Mở quyền chỉnh sửa để tải nhạc vào thư viện.');
    if (!githubRepo) return showToast('Chưa kết nối được thư viện nhạc.');
    const list = artists();
    artistSelect.innerHTML = list.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
    artistSelect.value = view.type === 'folder' && list.includes(view.value) ? view.value : DEFAULT_ARTIST;
    artistSelect.dispatchEvent(new Event('change'));
    queryInput.value = '';
    titleInput.value = '';
    directTrimStart = '';
    directTrimEnd = '';
    newArtistInput.value = '';
    newArtistInput.hidden = true;
    newArtistBtn.hidden = false;
    selectedResult = null;
    searchResults = [];
    lastSearchQuery = '';
    fetchedSources.clear();
    updateTabCounts();
    closePreview();
    resultsList.hidden = true;
    resultsList.innerHTML = '';
    syncDirectControls(false);
    setStatus('');
    confirmBtn.disabled = false;
    applySourceTabs();
    setStatus(blockedSourcesNote());
    loadSourceStatus();
    dialog.showModal();
    setTimeout(() => queryInput.focus(), 60);
  }

  // Đọc lý do lỗi mà workflow ghi bằng ::error:: (annotation) để hiện đúng nguyên nhân cho người dùng
  async function fetchRunFailureReason(run, headers) {
    try {
      const jobsRes = await fetch(`${run.jobs_url}?_=${Date.now()}`, { headers, cache: 'no-store' });
      if (!jobsRes.ok) return '';
      const jobs = (await jobsRes.json()).jobs || [];
      const job = jobs.find(j => j.conclusion === 'failure') || jobs[0];
      if (!job) return '';
      const annRes = await fetch(`https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/check-runs/${job.id}/annotations`, { headers, cache: 'no-store' });
      if (!annRes.ok) return '';
      const notes = await annRes.json();
      const hit = (Array.isArray(notes) ? notes : []).find(a => a.message && !/^Process completed with exit code/i.test(a.message));
      return hit ? String(hit.message).replace(/^ERROR:\s*/i, '').slice(0, 300) : '';
    } catch { return ''; }
  }

  async function watchWorkflowRun(startedAt, label, artist) {
    const token = getGitHubToken();
    if (!token || !githubRepo) return;
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    const runsUrl = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/actions/workflows/download-music.yml/runs?event=workflow_dispatch&per_page=5`;
    let trackedRunId = null;
    for (let i = 0; i < 45; i++) {
      await new Promise(resolve => setTimeout(resolve, i === 0 ? 3500 : 4000));
      try {
        const res = await fetch(`${runsUrl}&_=${Date.now()}`, { headers, cache: 'no-store' });
        if (!res.ok) continue;
        const data = await res.json();
        const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
        let run = trackedRunId ? runs.find(r => r.id === trackedRunId) : runs.find(r => Date.parse(r.created_at) >= startedAt - 15000);
        if (!run) continue;
        trackedRunId = run.id;
        if (run.status === 'completed') {
          if (run.conclusion === 'success') {
            await loadLibrary();
            refreshAfterGitChange();
            showToast(`Đã tải xong “${label}” vào “${artist}”!`);
          } else {
            const reason = await fetchRunFailureReason(run, headers);
            showToast(reason
              ? `Không tải được “${label}”: ${reason}`
              : `Không tải được đúng bản “${label}” (xem chi tiết trong GitHub Actions hoặc thử nguồn SoundCloud).`, reason ? 9000 : 4500);
          }
          return;
        }
      } catch { /* bỏ qua lỗi mạng tạm thời, thử vòng sau */ }
    }
    showToast(`Tải “${label}” mất nhiều thời gian, hãy kiểm tra lại sau vài giây.`);
  }

  async function submitDownload(targetItem = null, triggerBtn = null) {
    const rawQuery = queryInput.value.trim();
    const item = targetItem && typeof targetItem === 'object' && 'query' in targetItem ? targetItem : null;
    const query = item ? item.query : (selectedResult ? selectedResult.query : rawQuery);
    if (!query) { setStatus('Hãy nhập tên bài hát hoặc dán link nhạc.'); queryInput.focus(); return; }
    const blockedLink = /^https?:\/\//i.test(query) ? blockedLinkMessage(query) : '';
    if (blockedLink) { setStatus(blockedLink); return; }
    const rawTitle = item ? (item.customTitle ?? '') : titleInput.value;
    const title = rawTitle.replace(/[\\/:*?"<>|]/g, '').trim();
    const startTime = normalizeTrimInput(item ? item.trimStart : directTrimStart);
    const endTime = normalizeTrimInput(item ? item.trimEnd : directTrimEnd);
    const startSec = parseTrimSeconds(startTime);
    const endSec = parseTrimSeconds(endTime);
    if (Number.isNaN(startSec) || Number.isNaN(endSec)) {
      setStatus('Thời gian cắt không hợp lệ (nhập dạng 0:30 hoặc 1:45).');
      return;
    }
    if (startSec !== null && endSec !== null && endSec <= startSec) {
      setStatus('Thời gian kết thúc cắt phải lớn hơn thời gian bắt đầu.');
      return;
    }
    const createdArtist = newArtistInput.value.replace(/[\\/:*?"<>|]/g, '').trim();
    const artist = createdArtist || artistSelect.value || DEFAULT_ARTIST;
    const token = getGitHubToken();
    if (!token || !githubRepo) { setStatus('Chưa có khóa GitHub để tải nhạc.'); return; }
    // Gửi kèm tên gốc + nghệ sĩ + thời lượng của bản đã chọn để workflow tải đúng phiên bản (không lấy nhầm remix/cover...)
    const picked = item || selectedResult;
    const expect = picked && picked.query === query
      ? JSON.stringify({ title: picked.title || '', artist: picked.author || '', duration: Math.round(Number(picked.duration) || 0) })
      : '';

    confirmBtn.disabled = true;
    if (triggerBtn) triggerBtn.disabled = true;
    setStatus('Đang gửi yêu cầu tải nhạc...');
    const startedAt = Date.now();
    try {
      const endpoint = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/actions/workflows/download-music.yml/dispatches`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ref: githubBranch,
          inputs: { query, artist, title, profile: activeProfile, start_time: startTime, end_time: endTime, expect }
        })
      });
      if (!response.ok) {
        let detail = '';
        try { detail = (await response.json()).message || ''; } catch {}
        if (response.status === 403 || response.status === 404) {
          throw new Error(`Không gọi được GitHub Actions (HTTP ${response.status}). Hãy kiểm tra token đã bật quyền Actions: Read and write${detail ? ` (${detail})` : ''}.`);
        }
        throw new Error(detail || `Lỗi HTTP ${response.status}`);
      }
      const label = title || item?.title || selectedResult?.title || rawQuery;
      closePreview();
      dialog.close();
      showToast(`Đang tải “${label}” vào “${artist}” (khoảng 20–30 giây)...`);
      watchWorkflowRun(startedAt, label, artist);
    } catch (error) {
      setStatus(String(error?.message || error));
    } finally {
      confirmBtn.disabled = false;
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  button.addEventListener('click', openDialog);
  cancelBtn.addEventListener('click', () => { closePreview(); dialog.close(); });
  dialog.addEventListener('close', closePreview);
  searchBtn.addEventListener('click', () => runSearch(false));
  confirmBtn.addEventListener('click', () => submitDownload());
  newArtistBtn.addEventListener('click', () => { newArtistBtn.hidden = true; newArtistInput.hidden = false; newArtistInput.focus(); });
  sourceTabs?.addEventListener('click', e => {
    const tab = e.target.closest('[data-dl-source]');
    if (!tab) return;
    searchSource = tab.dataset.dlSource;
    sourceTabs.querySelectorAll('[data-dl-source]').forEach(b => b.classList.toggle('active', b === tab));
    if (selectedResult && searchSource !== 'all' && selectedResult.source !== searchSource) {
      selectedResult = null;
      closePreview();
      setStatus('');
    }
    const q = queryInput.value.trim();
    if (q && !/^https?:\/\//i.test(q) && lastSearchQuery === q) {
      runSearch(true);
    } else if (searchResults.length) {
      renderSearchResults();
    }
  });
  queryInput.addEventListener('input', () => {
    selectedResult = null;
    lastSearchQuery = '';
    fetchedSources.clear();
    directTrimStart = '';
    directTrimEnd = '';
    const v = queryInput.value.trim();
    if (/^https?:\/\//i.test(v)) {
      resultsList.hidden = true;
      renderDirectLinkPanel(v);
    } else {
      if (linkPreviewBox) {
        linkPreviewBox.hidden = true;
        linkPreviewBox.innerHTML = '';
      }
      syncDirectControls(false);
    }
  });
  queryInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (/^https?:\/\//i.test(queryInput.value.trim())) submitDownload();
      else runSearch();
    }
  });
  titleInput?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitDownload(); } });
  newArtistInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (/^https?:\/\//i.test(queryInput.value.trim())) submitDownload();
      else queryInput.focus();
    }
  });
})();
// Nút Lời bài hát trên player bar: tự tìm lời bài hát đang phát trên mạng (LRCLIB + Lyrics.ovh) và hiện trong popup.
(function setupLyricsDialog() {
  const button = document.querySelector('#lyricsButton');
  const dialog = document.querySelector('#lyricsDialog');
  const titleEl = document.querySelector('#lyricsSongTitle');
  const metaEl = document.querySelector('#lyricsSongMeta');
  const matchesBox = document.querySelector('#lyricsMatches');
  const syncBar = document.querySelector('#lyricsSyncBar');
  const offsetMinusBtn = document.querySelector('#lyricsOffsetMinus');
  const offsetResetBtn = document.querySelector('#lyricsOffsetReset');
  const offsetPlusBtn = document.querySelector('#lyricsOffsetPlus');
  const bodyEl = document.querySelector('#lyricsBody');
  const closeBtn = document.querySelector('#closeLyricsDialog');
  if (!button || !dialog) return;

  const OFFSET_KEY = 'giai-dieu-lyrics-offsets-v1';
  let searchToken = 0;
  let syncedLines = [];
  let activeLineIdx = -1;
  let loadedTrackId = '';
  let currentMatches = [];
  let activeMatchIdx = 0;
  let syncOffset = 0;
  let syncTimer = null;

  function loadOffsets() {
    try { return JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}') || {}; } catch { return {}; }
  }
  function getTrackOffset(trackId) {
    const v = Number(loadOffsets()[trackId]);
    return Number.isFinite(v) ? v : 0;
  }
  function saveTrackOffset(trackId, val) {
    if (!trackId) return;
    const map = loadOffsets();
    if (Math.abs(val) < 0.01) delete map[trackId];
    else map[trackId] = Math.round(val * 10) / 10;
    try { localStorage.setItem(OFFSET_KEY, JSON.stringify(map)); } catch {}
  }
  function updateOffsetUi() {
    if (syncBar) syncBar.hidden = !syncedLines.length;
    if (offsetResetBtn) {
      const sign = syncOffset > 0 ? '+' : '';
      offsetResetBtn.textContent = `${sign}${syncOffset.toFixed(1)}s`;
    }
  }
  function startSyncLoop() {
    if (syncTimer) return;
    syncTimer = setInterval(() => {
      if (!dialog.open || !syncedLines.length) { stopSyncLoop(); return; }
      syncActiveLine(false);
    }, 100);
  }
  function stopSyncLoop() {
    if (!syncTimer) return;
    clearInterval(syncTimer);
    syncTimer = null;
  }

  function cleanLyricsTitle(raw) {
    return String(raw || '')
      .replace(/\.(mp3|wav|m4a|ogg|flac|aac)$/i, '')
      .replace(/[\(\[][^\)\]]*(official|mv|music video|lyric|audio|4k|hd|video|remix|lofi|cover|sped up|speed up|slowed|ver\.?|version|live|acoustic)[^\)\]]*[\)\]]/gi, ' ')
      .replace(/\|.*$/g, ' ')
      .replace(/\b(official|mv|music video|lyrics?|audio|4k|hd|remix|lofi|cover|ft\.?|feat\.?)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-–—]+|[\s\-–—]+$/g, '')
      .trim();
  }

  function stripDiacritics(str) {
    return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  }

  function parseSyncedLyrics(lrc) {
    const out = [];
    const lines = String(lrc || '').split(/\r?\n/);
    const re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    for (const line of lines) {
      const times = [];
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(line)) !== null) {
        const min = Number(m[1]);
        const sec = Number(m[2]);
        const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
        times.push(min * 60 + sec + frac);
      }
      const text = line.replace(re, '').trim();
      for (const t of times) out.push({ time: t, text: text || '♪' });
    }
    return out.sort((a, b) => a.time - b.time);
  }

  function renderMatchChips() {
    if (!matchesBox) return;
    if (currentMatches.length <= 1) {
      matchesBox.hidden = true;
      matchesBox.innerHTML = '';
      return;
    }
    matchesBox.hidden = false;
    matchesBox.innerHTML = currentMatches.map((item, idx) => {
      const label = [item.trackName, item.artistName].filter(Boolean).join(' - ') + (item.syncedLyrics ? ' ♪' : '');
      return `<button type="button" class="secondary-button lyrics-match-chip${idx === activeMatchIdx ? ' active' : ''}" data-lyric-idx="${idx}" title="${esc(label)}">${esc(label)}</button>`;
    }).join('');
    matchesBox.querySelectorAll('[data-lyric-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeMatchIdx = Number(btn.dataset.lyricIdx) || 0;
        renderMatchChips();
        displayLyricsItem(currentMatches[activeMatchIdx]);
      });
    });
  }

  function displayLyricsItem(item) {
    syncedLines = [];
    activeLineIdx = -1;
    stopSyncLoop();
    if (!item) { updateOffsetUi(); return; }
    metaEl.textContent = [item.artistName, item.albumName, item.syncedLyrics ? 'Đồng bộ thời gian thực' : 'Lời văn bản'].filter(Boolean).join(' · ');
    if (item.syncedLyrics) {
      syncedLines = parseSyncedLyrics(item.syncedLyrics);
      if (syncedLines.length) {
        syncOffset = getTrackOffset(loadedTrackId);
        updateOffsetUi();
        bodyEl.innerHTML = syncedLines.map((line, i) =>
          `<div class="lyrics-line" data-lrc-idx="${i}" data-lrc-time="${line.time}">${esc(line.text)}</div>`
        ).join('');
        bodyEl.querySelectorAll('.lyrics-line').forEach(el => {
          el.addEventListener('click', () => {
            const t = Number(el.dataset.lrcTime);
            if (Number.isFinite(t) && audio.src) {
              audio.currentTime = Math.max(0, t - syncOffset);
              syncActiveLine(true);
            }
          });
        });
        syncActiveLine(true);
        startSyncLoop();
        return;
      }
    }
    updateOffsetUi();
    bodyEl.textContent = String(item.plainLyrics || '').trim() || 'Không có lời bài hát.';
    bodyEl.scrollTop = 0;
  }

  function syncActiveLine(forceScroll = false) {
    if (!dialog.open || !syncedLines.length) return;
    const now = (audio.currentTime || 0) + syncOffset;
    let idx = -1;
    for (let i = 0; i < syncedLines.length; i++) {
      if (syncedLines[i].time <= now + 0.05) idx = i;
      else break;
    }
    if (idx === activeLineIdx && !forceScroll) return;
    if (activeLineIdx >= 0) bodyEl.querySelector(`[data-lrc-idx="${activeLineIdx}"]`)?.classList.remove('is-active');
    activeLineIdx = idx;
    if (idx >= 0) {
      const el = bodyEl.querySelector(`[data-lrc-idx="${idx}"]`);
      if (el) {
        el.classList.add('is-active');
        const targetTop = el.offsetTop - bodyEl.clientHeight / 2 + el.clientHeight / 2;
        bodyEl.scrollTo({ top: Math.max(0, targetTop), behavior: forceScroll ? 'auto' : 'smooth' });
      }
    }
  }

  async function fetchLrcLib(q) {
    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {}, 8000);
      if (!res.ok) return [];
      const arr = await res.json();
      return Array.isArray(arr) ? arr.filter(i => i && (i.syncedLyrics || i.plainLyrics)) : [];
    } catch { return []; }
  }

  async function fetchLyricsOvh(artist, title) {
    if (!artist || !title || artist.toLowerCase() === 'other') return null;
    try {
      const res = await fetchWithTimeout(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, {}, 7000);
      if (!res.ok) return null;
      const data = await res.json();
      const text = String(data?.lyrics || '').trim();
      return text ? { trackName: title, artistName: artist, plainLyrics: text, syncedLyrics: '' } : null;
    } catch { return null; }
  }

  async function loadCurrentTrackLyrics() {
    const track = currentTrack;
    if (!track) return;
    const token = ++searchToken;
    loadedTrackId = track.id;

    const cleanedTitle = cleanLyricsTitle(track.title) || track.title || '';
    const artistHint = track.artist && track.artist.toLowerCase() !== 'other' ? track.artist.trim() : '';
    const primaryQuery = artistHint && !cleanedTitle.toLowerCase().includes(artistHint.toLowerCase())
      ? `${cleanedTitle} ${artistHint}`.trim() : cleanedTitle;

    titleEl.textContent = track.title || 'Lời bài hát';
    metaEl.textContent = artistHint || '';
    currentMatches = [];
    activeMatchIdx = 0;
    syncedLines = [];
    activeLineIdx = -1;
    stopSyncLoop();
    updateOffsetUi();
    renderMatchChips();
    bodyEl.innerHTML = '<div class="lyrics-status">Đang tải lời bài hát...</div>';

    if (!primaryQuery) {
      bodyEl.innerHTML = '<div class="lyrics-status">Không có lời bài hát.</div>';
      return;
    }

    const queries = [primaryQuery];
    if (cleanedTitle && cleanedTitle.toLowerCase() !== primaryQuery.toLowerCase()) queries.push(cleanedTitle);
    const noAccent = stripDiacritics(cleanedTitle || primaryQuery);
    if (noAccent && !queries.some(x => x.toLowerCase() === noAccent.toLowerCase())) queries.push(noAccent);

    let found = [];
    for (const q of queries) {
      found = await fetchLrcLib(q);
      if (token !== searchToken) return;
      if (found.length) break;
    }

    if (!found.length && artistHint && cleanedTitle) {
      const ovh = await fetchLyricsOvh(artistHint, cleanedTitle);
      if (token !== searchToken) return;
      if (ovh) found = [ovh];
    }

    if (!found.length) {
      bodyEl.innerHTML = '<div class="lyrics-status">Không có lời bài hát cho bài này.</div>';
      return;
    }

    const dur = Number.isFinite(audio.duration) && audio.duration > 10 ? audio.duration : 0;
    found.sort((a, b) => {
      const syncDiff = (b.syncedLyrics ? 1 : 0) - (a.syncedLyrics ? 1 : 0);
      if (syncDiff !== 0) return syncDiff;
      if (dur && a.duration && b.duration) return Math.abs(a.duration - dur) - Math.abs(b.duration - dur);
      return 0;
    });

    currentMatches = found.slice(0, 6);
    activeMatchIdx = 0;
    renderMatchChips();
    displayLyricsItem(currentMatches[0]);
  }

  function openLyrics() {
    if (!currentTrack) return showToast('Chưa có bài hát đang phát.');
    dialog.showModal();
    if (loadedTrackId !== currentTrack.id || !currentMatches.length) {
      loadCurrentTrackLyrics();
    } else {
      syncActiveLine(true);
      if (syncedLines.length) startSyncLoop();
    }
  }

  function nudgeOffset(delta) {
    syncOffset = Math.max(-30, Math.min(30, Math.round((syncOffset + delta) * 10) / 10));
    saveTrackOffset(loadedTrackId, syncOffset);
    updateOffsetUi();
    syncActiveLine(true);
  }

  button.addEventListener('click', openLyrics);
  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', stopSyncLoop);
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  offsetMinusBtn?.addEventListener('click', () => nudgeOffset(-0.5));
  offsetPlusBtn?.addEventListener('click', () => nudgeOffset(0.5));
  offsetResetBtn?.addEventListener('click', () => { syncOffset = 0; saveTrackOffset(loadedTrackId, 0); updateOffsetUi(); syncActiveLine(true); });
  audio.addEventListener('timeupdate', () => syncActiveLine(false));
  audio.addEventListener('loadedmetadata', () => {
    if (dialog.open && currentTrack && currentTrack.id !== loadedTrackId) loadCurrentTrackLyrics();
  });
})();
document.querySelector('#cancelUpload').addEventListener('click', () => { document.querySelector('#uploadDialog').close(); uploadFolderResolve?.(''); uploadFolderResolve = null; });
document.querySelector('#uploadNewArtistBtn').addEventListener('click', () => { document.querySelector('#uploadNewArtistBtn').hidden = true; const i = document.querySelector('#uploadNewArtist'); i.hidden = false; i.focus(); });
document.querySelector('#confirmUpload').addEventListener('click', () => { const created = document.querySelector('#uploadNewArtist').value.replace(/[\/:*?"<>|]/g, '').trim(); const value = created || document.querySelector('#uploadFolderSelect').value; if (!value) return showToast('Hãy chọn hoặc nhập tên nghệ sĩ.'); document.querySelector('#uploadDialog').close(); uploadFolderResolve?.(value); uploadFolderResolve = null; });
document.querySelector('#playAllButton').addEventListener('click', playCurrentList);
// "Phát ngẫu nhiên": chưa bật -> xáo danh sách và phát (bật chế độ ngẫu nhiên). Đang bật mà bấm lại -> tắt chế độ, trả hàng đợi về thứ tự danh sách từ bài đang phát.
document.querySelector('#shuffleAllButton').addEventListener('click', () => {
  if (!(shuffle && currentTrack)) return playCurrentList(true);
  shuffle = false;
  const ordered = getVisibleTracks();
  if (ordered.some(item => item.id === currentTrack.id)) { queue = [...ordered]; queueIndex = queue.findIndex(item => item.id === currentTrack.id); preloadNextTrack(false); }
  updateShuffleIndicator();
  savePlaybackState();
  showToast('Đã tắt phát ngẫu nhiên.');
});
document.querySelector('#repeatPlaylistButton').addEventListener('click', () => { playlistRepeat = !playlistRepeat; updatePlaylistRepeatButton(); showToast(playlistRepeat ? 'Playlist đang lặp vô hạn.' : 'Đã tắt lặp playlist.'); });
document.querySelector('#queueButton').addEventListener('click', () => document.querySelector('#queuePanel').classList.add('open'));
document.querySelector('#closeQueue').addEventListener('click', () => document.querySelector('#queuePanel').classList.remove('open'));
document.querySelector('#playQueueButton').addEventListener('click', playQueue);
document.querySelector('#repeatQueueButton').addEventListener('click', () => { queueRepeatLimit = queueRepeatLimit >= 3 ? 0 : queueRepeatLimit + 1; queueRepeatRemaining = queueRepeatLimit; updateQueueRepeatButton(); showToast(queueRepeatLimit ? `Hàng đợi sẽ lặp ${queueRepeatLimit} lần.` : 'Đã tắt lặp hàng đợi.'); });
els.search.addEventListener('input', () => {
  if (els.search.value.trim() && view.type !== 'all') {
    view = { type: 'all', value: '' };
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === 'all'));
    renderAll();
  } else renderTracks();
}); els.sort.addEventListener('change', renderTracks);
async function robustPlay() {
  if (!currentTrack) return playCurrentList();
  try {
    audioContext?.resume?.().catch(() => {});
    // Sau khi dừng lâu (nhất là bấm Play từ thông báo khi app đang ở nền), play() có thể treo mãi
    // không resolve hoặc bị chặn; đặt hạn 4 giây rồi tải lại đúng bài đang phát, giữ nguyên vị trí.
    await Promise.race([audio.play(), new Promise((_, reject) => setTimeout(() => reject(new Error('play-timeout')), 4000))]);
    if (audio.paused) throw new Error('still-paused');
  } catch {
    const position = audio.currentTime || 0;
    try {
      await playTrack(currentTrack, null, false);
      if (position > 1 && Math.abs(audio.currentTime - position) > 1) audio.currentTime = position;
    } catch { /* playTrack đã tự báo lỗi */ }
  }
  updatePlayer();
  renderTracks();
}
els.play.addEventListener('click', () => { if (!currentTrack) return playCurrentList(); if (audio.paused) return robustPlay(); audio.pause(); updatePlayer(); renderTracks(); });
document.querySelector('#previousButton').addEventListener('click', () => moveQueue(-1)); document.querySelector('#nextButton').addEventListener('click', () => moveQueue(1));
// Tốc độ phát: 1x ở giữa, chậm hơn bên trái, nhanh hơn bên phải. Giữ khớp với PLAYBACK_RATES của app (storage.ts).
const speedSteps = [0.5, 0.75, 1, 1.25, 1.5, 2];
const speedKey = 'giai-dieu-speed-v1' + profileSuffix;
let playbackSpeed = 1;
try { const saved = Number(localStorage.getItem(speedKey)); if (speedSteps.includes(saved)) playbackSpeed = saved; } catch { /* bỏ qua nếu localStorage bị chặn */ }
function applyPlaybackSpeed() {
  // defaultPlaybackRate cần đặt cùng: mỗi lần đổi bài (audio.load()) trình duyệt đưa playbackRate về giá trị mặc định này.
  audio.defaultPlaybackRate = playbackSpeed;
  audio.playbackRate = playbackSpeed;
  audio.preservesPitch = true;
  const button = document.querySelector('#speedButton');
  button.textContent = `${playbackSpeed}x`;
  button.title = `Tốc độ phát: ${playbackSpeed}x (bấm để đổi)`;
  button.classList.toggle('active', playbackSpeed !== 1);
}
document.querySelector('#speedButton').addEventListener('click', () => {
  playbackSpeed = speedSteps[(speedSteps.indexOf(playbackSpeed) + 1) % speedSteps.length];
  try { localStorage.setItem(speedKey, String(playbackSpeed)); } catch { /* bỏ qua */ }
  applyPlaybackSpeed();
  showToast(playbackSpeed === 1 ? 'Tốc độ phát: bình thường (1x).' : `Tốc độ phát: ${playbackSpeed}x.`);
});
applyPlaybackSpeed();
document.querySelector('#repeatButton').addEventListener('click', () => { repeatMode = repeatMode === 'off' ? 'one' : 'off'; updateRepeatButton(); showToast(repeatMode === 'one' ? 'Bài hát đang lặp vô hạn.' : 'Đã tắt lặp bài hát.'); });
els.favorite.addEventListener('click', () => currentTrack && toggleFavorite(currentTrack.id));
els.progress.addEventListener('input', () => { if (audio.duration) audio.currentTime = audio.duration * (els.progress.value / 100); });
audio.volume = 1;
audio.addEventListener('volumechange', updatePlayer);
audio.addEventListener('loadedmetadata', () => { els.duration.textContent = formatTime(audio.duration); const item = seedTracks.find(track => track.id === currentTrack?.id); if (item) item.duration = audio.duration; renderTracks(); renderQueue(); });
let lastPlaybackSaveAt = 0;
audio.addEventListener('timeupdate', () => {
  els.currentTime.textContent = formatTime(audio.currentTime);
  els.progress.value = audio.duration ? audio.currentTime / audio.duration * 100 : 0;
  const now = Date.now();
  if (currentTrack && now - lastPlaybackSaveAt > 5000) { lastPlaybackSaveAt = now; savePlaybackState(); }
});
audio.addEventListener('play', () => { setupVisualizer(); audioContext?.resume(); scheduleVisualizer(); if (visualizerState) visualizerState.textContent = `LIVE / ${currentTrack?.artist || 'AUDIO'}`; updatePlayer(); renderTracks(); }); audio.addEventListener('pause', () => { if (visualizerState) visualizerState.textContent = 'SIGNAL PAUSED'; updatePlayer(); renderTracks(); savePlaybackState(); });
audio.addEventListener('error', () => {
  if (currentTrack) audioErrorGeneration = playGeneration;
});
audio.addEventListener('ended', () => {
  return advanceQueue();
  if (repeatMode === 'one') return playTrack(currentTrack);
  if (!queue.length) {
    updatePlayer();
    renderTracks();
    return;
  }
  if (queueIndex < queue.length - 1) {
    queueIndex += 1;
    return playTrack(queue[queueIndex]);
  }
  // End of queue — only restart if an explicit loop mode is on
  if (playbackSource === 'playlist' && playlistRepeat) {
    queueIndex = 0;
    return playTrack(queue[0], queue);
  }
  if (queueRepeatRemaining > 0) {
    queueRepeatRemaining -= 1;
    queueIndex = 0;
    return playTrack(queue[0], queue);
  }
  // No loop: stop completely
  audio.pause();
  audio.currentTime = 0;
  updatePlayer();
  renderTracks();
  if (visualizerState) visualizerState.textContent = 'SIGNAL ENDED';
});
const accessDialog = document.querySelector('#accessDialog');
const accessQuestion = document.querySelector('#accessQuestion');
const accessPassword = document.querySelector('#accessPassword');
const accessPass = document.querySelector('#accessPass');
const accessClearHistory = document.querySelector('#accessClearHistory');
const accessError = document.querySelector('#accessError');
const themeColorDialog = document.querySelector('#themeColorDialog');
const themeColorInput = document.querySelector('#themeColorInput');
document.querySelector('#themeColorButton').addEventListener('click', () => {
  themeColorInput.value = localStorage.getItem(themeColorKey) || defaultThemeColor;
  themeColorDialog.showModal();
  themeColorInput.focus();
});
document.querySelector('#cancelThemeColor').addEventListener('click', () => themeColorDialog.close());
document.querySelector('#saveThemeColor').addEventListener('click', () => {
  const color = normalizeThemeColor(themeColorInput.value);
  if (!color) return showToast('Mã màu không hợp lệ. Dùng dạng #RRGGBB.');
  applyThemeColor(color);
  themeColorInput.value = color;
  themeColorDialog.close();
  saveThemeColor(color);
});
document.querySelector('#resetThemeColor').addEventListener('click', () => {
  applyThemeColor(defaultThemeColor);
  themeColorInput.value = defaultThemeColor;
  saveThemeColor(defaultThemeColor);
});
themeColorInput.addEventListener('keydown', event => { if (event.key === 'Enter') document.querySelector('#saveThemeColor').click(); });
document.querySelector('#accessNo').addEventListener('click', () => { setWriteAccess(false); accessDialog.close(); });
document.querySelector('#accessYes').addEventListener('click', () => { accessQuestion.hidden = true; accessPassword.hidden = false; accessPass.focus(); });
document.querySelector('#accessUnlock').addEventListener('click', async event => {
  const enteredHash = md5(accessPass.value);
  const targetProfile = allowedProfiles.find(name => PROFILES[name].hash === enteredHash);
  if (!targetProfile) {
    accessError.textContent = 'Mật khẩu không đúng.';
    return;
  }
  profileStore.setItem(profileStorageKey, targetProfile);
  if (targetProfile !== activeProfile) {
    // Đổi sang kho khác: nạp lại trang để toàn bộ dữ liệu/khóa lưu trữ chuyển theo hồ sơ mới.
    sessionStorage.setItem('giai-dieu-admin-session', '1');
    location.reload();
    return;
  }
  const unlockButton = event.currentTarget;
  unlockButton.disabled = true;
  accessError.textContent = '';
  try {
    if (accessClearHistory.checked) {
      const confirmed = await askConfirmation(
        'Dọn lịch sử GitHub?',
        'Thao tác này sẽ thay toàn bộ lịch sử của nhánh mặc định bằng một commit gốc mới. Nội dung file của commit hiện tại được giữ nguyên; các thay đổi chưa lưu không được đưa vào. Không thể hoàn tác dễ dàng. Các nhánh khác và tag không bị thay đổi.',
        'Dọn lịch sử'
      );
      if (!confirmed) {
        accessError.textContent = 'Đã hủy thao tác. Quyền chỉnh sửa chưa được mở.';
        return;
      }
      await squashDefaultBranchHistory();
      setWriteAccess(true);
      accessDialog.close();
      showToast('Đã dọn lịch sử nhánh mặc định và mở quyền chỉnh sửa.');
      return;
    }
    setWriteAccess(true);
    accessDialog.close();
    showToast('Đã mở quyền chỉnh sửa trong phiên này.');
  } catch (error) {
    accessError.textContent = error.message || 'Không thể dọn lịch sử GitHub.';
  } finally {
    unlockButton.disabled = false;
  }
});
accessPass.addEventListener('keydown', event => { if (event.key === 'Enter') document.querySelector('#accessUnlock').click(); });
const hasAdminSession = sessionStorage.getItem('giai-dieu-admin-session') === '1';
// Trong APK (Capacitor) và các trang riêng /bao/, /huan/ (forcedProfile) -> tự mở quyền, không hỏi mật khẩu; chỉ trang gốc (hồ sơ main) mới có mật khẩu.
// PWA: lần đầu phải nhập mật khẩu để xác định hồ sơ; sau đó hồ sơ được nhớ trên máy nên mở thẳng.
// Nút đăng xuất (icon): xóa hồ sơ + phiên đã nhớ rồi nạp lại để hỏi mật khẩu lại. Không hiện trong APK (APK luôn tự vào).
const logoutButton = document.querySelector('#logoutButton');
logoutButton.addEventListener('click', async () => {
  if (!(await askConfirmation('Đăng xuất', 'Đăng xuất khỏi phiên này? Lần mở sau sẽ phải nhập lại mật khẩu.', 'Đăng xuất'))) return;
  localStorage.removeItem(profileStorageKey);
  sessionStorage.removeItem(profileStorageKey);
  sessionStorage.removeItem('giai-dieu-admin-session');
  location.reload();
});
const hasAccess = hasAdminSession || isNativeApp || Boolean(forcedProfile) || (isInstalledPwa && hasSavedProfile);
setWriteAccess(hasAccess);
if (!hasAccess) accessDialog.showModal();
// Collapsible sidebar sections (Artists / Playlists)
(function setupSectionToggles() {
  const key = 'giai-dieu-section-collapse';
  let collapsed = {};
  try { collapsed = JSON.parse(localStorage.getItem(key) || '{}'); } catch {}
  function applyState(name) {
    const section = document.querySelector(`.sidebar-section[data-section="${name}"]`);
    const btn = document.querySelector(`[data-toggle="${name}"]`);
    if (!section || !btn) return;
    const isCollapsed = Boolean(collapsed[name]);
    section.classList.toggle('is-collapsed', isCollapsed);
    btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
  }
  ['artists', 'playlists'].forEach(applyState);
  document.querySelectorAll('[data-toggle]').forEach(btn => {
    btn.addEventListener('click', event => {
      // don't toggle when clicking the + create button (it's outside)
      event.preventDefault();
      const name = btn.dataset.toggle;
      collapsed[name] = !collapsed[name];
      localStorage.setItem(key, JSON.stringify(collapsed));
      applyState(name);
    });
  });
})();

// Mở app: hiện ngay danh sách đã lưu lần trước (nếu có) cho khỏi trống, rồi loadLibrary() bên dưới
// sẽ tải danh sách mới từ GitHub nếu có mạng; không có mạng thì giữ nguyên danh sách đã lưu.
(function showSavedLibraryFirst() {
  const cached = readLibraryCache();
  if (!cached || !Array.isArray(cached.seedTracks) || !cached.seedTracks.length) return;
  try {
    seedTracks = applyArtistOrder(cached.seedTracks.map(normalizeTrack));
    artistKeeps = Array.isArray(cached.artistKeeps) ? cached.artistKeeps : [];
    githubRepo = cached.githubRepo || githubRepo;
    githubBranch = cached.githubBranch || githubBranch;
    renderAll();
  } catch { /* nếu bản lưu hỏng thì bỏ qua, chờ tải từ mạng */ }
})();
fetch((window.APP_BASE || './') + 'key.txt', { cache: 'no-store' })
  .then(response => response.ok ? response.text() : '')
  .then(value => { thirdPat = value.trim(); })
  .catch(() => {})
  .then(() => loadLibrary())
  .then(restorePlaybackState);
// Nếu lúc thêm bài bị mất mạng/GitHub từ chối, playlist chỉ được lưu ở máy
// (synced: false). Ngay khi có mạng trở lại thì tự thử đẩy lên GitHub luôn,
// không cần đợi người dùng tải lại trang mới đồng bộ.
window.addEventListener('online', retryUnsyncedPlaylists);
// Có mạng lại mà đang hiển thị danh sách đã lưu -> tải danh sách mới luôn, không cần mở lại app.
window.addEventListener('online', () => { if (libraryFromCache) loadLibrary(); });

function openPlaylistDialog(mode, trackId = '') {
  const dialog = document.querySelector('#playlistDialog');
  const select = document.querySelector('#playlistSelect');
  const nameInput = document.querySelector('#playlistNameInput');
  const createMode = mode === 'create';
  const renameMode = mode === 'rename';
  const playlist = renameMode ? state.playlists.find(item => item.id === trackId) : null;
  if (renameMode && !playlist) return showToast('Không tìm thấy playlist.');
  document.querySelector('#playlistDialogTitle').textContent = createMode ? 'Tạo playlist' : renameMode ? 'Đổi tên playlist' : 'Thêm vào playlist';
  document.querySelector('#playlistCreateFields').hidden = !createMode && !renameMode;
  document.querySelector('#playlistSelectFields').hidden = createMode || renameMode;
  document.querySelector('#savePlaylist').textContent = renameMode ? 'Đổi tên' : createMode ? 'Tạo' : 'Lưu';
  nameInput.value = playlist?.name || '';
  // Chỉ cho tạo từ nghệ sĩ khi tạo playlist trống (không phải tạo kèm 1 bài hát cụ thể).
  document.querySelector('#playlistSourceSwitch').hidden = !(createMode && !trackId);
  setPlaylistSource('manual');
  select.replaceChildren(...state.playlists.map(item => new Option(item.name, item.id)));
  dialog.dataset.mode = mode;
  dialog.dataset.trackId = trackId;
  dialog.showModal();
  (createMode || renameMode ? nameInput : select).focus();
}
let playlistSource = 'manual';
function setPlaylistSource(source) {
  playlistSource = source;
  document.querySelectorAll('[data-playlist-source]').forEach(button => button.classList.toggle('active', button.dataset.playlistSource === source));
  document.querySelector('#playlistNameFields').hidden = source === 'artists';
  document.querySelector('#playlistArtistFields').hidden = source !== 'artists';
  if (source === 'artists') renderPlaylistArtistChoices();
}
function selectedPlaylistArtists() {
  return [...document.querySelectorAll('#playlistArtistList [data-playlist-artist]:checked')].map(input => input.dataset.playlistArtist);
}
function playlistTracksFromArtists(names) {
  return allTracks().filter(track => names.includes(track.artist)).map(track => track.id);
}
// Tên tự động = tên các nghệ sĩ đã chọn nối lại bằng " + ", ví dụ "Bray + Dattka".
function playlistNameFromArtists(names) { return names.join(' + '); }
function updatePlaylistArtistPreview() {
  const names = selectedPlaylistArtists();
  const preview = document.querySelector('#playlistArtistPreview');
  preview.textContent = names.length < 2
    ? `Đã chọn ${names.length}/2 nghệ sĩ tối thiểu.`
    : `Tên playlist: ${playlistNameFromArtists(names)} · ${playlistTracksFromArtists(names).length} bài hát`;
}
function renderPlaylistArtistChoices() {
  document.querySelector('#playlistArtistList').innerHTML = artists().map(name =>
    `<label class="add-track-option"><input type="checkbox" data-playlist-artist="${esc(name)}"><span><strong>${esc(name)}</strong><small>${playlistTracksFromArtists([name]).length} bài hát</small></span></label>`).join('')
    || '<p class="empty-state">Chưa có nghệ sĩ nào.</p>';
  updatePlaylistArtistPreview();
}
document.querySelectorAll('[data-playlist-source]').forEach(button => button.addEventListener('click', () => setPlaylistSource(button.dataset.playlistSource)));
document.querySelector('#playlistArtistList').addEventListener('change', updatePlaylistArtistPreview);
async function addToPlaylist(id) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  if (!state.playlists.length) return openPlaylistDialog('create', id);
  openPlaylistDialog('add', id);
}
async function createPlaylist() {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  openPlaylistDialog('create');
}
async function savePlaylistDialog() {
  const dialog = document.querySelector('#playlistDialog');
  const mode = dialog.dataset.mode;
  const trackId = dialog.dataset.trackId;
  let playlist;
  let snapshot = null;
  if (mode === 'create') {
    const fromArtists = playlistSource === 'artists' && !trackId;
    const artistNames = fromArtists ? selectedPlaylistArtists() : [];
    if (fromArtists && artistNames.length < 2) return showToast('Chọn từ 2 nghệ sĩ trở lên.');
    const cleanName = fromArtists ? playlistNameFromArtists(artistNames) : document.querySelector('#playlistNameInput').value.trim();
    if (!cleanName) return showToast('Nhập tên playlist.');
    if (state.playlists.some(item => item.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) return showToast('Playlist này đã tồn tại.');
    const initialTrackIds = fromArtists ? playlistTracksFromArtists(artistNames) : trackId ? [trackId] : [];
    playlist = { id: `playlist:${Date.now()}`, name: cleanName, trackIds: initialTrackIds, synced: false };
    state.playlists.push(playlist);
  } else if (mode === 'rename') {
    const cleanName = document.querySelector('#playlistNameInput').value.trim();
    playlist = state.playlists.find(item => item.id === trackId);
    if (!playlist) return showToast('Không tìm thấy playlist.');
    if (!cleanName) return showToast('Nhập tên playlist.');
    if (cleanName.toLocaleLowerCase() === playlist.name.toLocaleLowerCase()) return dialog.close();
    if (state.playlists.some(item => item.id !== playlist.id && item.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) return showToast('Playlist này đã tồn tại.');
    const oldName = playlist.name;
    playlist.name = cleanName;
    playlist.synced = false;
    dialog.close();
    saveState();
    renderAll();
    try {
      await renameRemotePlaylist(playlist, oldName);
      showToast(`Đã đổi tên playlist thành “${playlist.name}”.`);
    } catch (error) { showToast(`Đã đổi tên cục bộ: ${error.message}`); }
    return;
  } else {
    playlist = state.playlists.find(item => item.id === document.querySelector('#playlistSelect').value);
    if (!playlist) return showToast('Chưa có playlist để chọn.');
    if (playlist.trackIds.includes(trackId)) return showToast('Bài hát đã có trong playlist.');
    snapshot = snapshotPlaylist(playlist);
    playlist.trackIds.push(trackId);
    playlist.synced = false;
  }
  dialog.close();
  saveState();
  renderAll();
  try {
    await syncPlaylistToGitHub(playlist);
    showToast(mode === 'create' ? `Đã tạo playlist “${playlist.name}”.` : `Đã thêm bài hát vào ${playlist.name}.`);
  } catch (error) {
    if (error.rejected) {
      if (snapshot) restorePlaylist(playlist, snapshot);
      else { state.playlists = state.playlists.filter(item => item !== playlist); saveState(); renderAll(); }
      showToast(`Không lưu được: ${error.message}`);
    } else showToast(`Đã lưu playlist cục bộ: ${error.message}`);
  }
}
async function renameRemotePlaylist(playlist, oldName) {
  const token = getGitHubToken();
  if (!token) throw new Error('Chưa cấu hình quyền GitHub để đổi tên playlist.');
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const safeOldName = oldName.replace(/[<>:"/\\|?*]/g, '-').trim();
  const safeNewName = playlist.name.replace(/[<>:"/\\|?*]/g, '-').trim();
  const oldPath = `${profileRoot}playlist/${safeOldName}/playlist.json`;
  const newPath = `${profileRoot}playlist/${safeNewName}/playlist.json`;
  if (oldPath === newPath) return syncPlaylistToGitHub(playlist);
  const endpointFor = path => `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const oldEndpoint = endpointFor(oldPath);
  const newEndpoint = endpointFor(newPath);
  const oldResponse = await fetch(`${oldEndpoint}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
  let oldSha;
  if (oldResponse.ok) oldSha = (await oldResponse.json()).sha;
  else if (oldResponse.status !== 404) throw new Error('Không đọc được playlist cũ trên GitHub.');
  const newResponse = await fetch(`${newEndpoint}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
  if (newResponse.ok) throw new Error('Tên playlist mới đã tồn tại trên GitHub.');
  if (newResponse.status !== 404) throw new Error('Không kiểm tra được playlist mới trên GitHub.');
  const changes = [{ path: newPath, content: playlistFileContent(playlist) }];
  if (oldSha) changes.push({ path: oldPath, remove: true });
  await commitChanges(`Rename playlist: ${oldName} to ${playlist.name}`, changes);
  playlist.synced = true;
  saveState();
}
async function deleteRemotePlaylist(playlist) {
  const token = getGitHubToken();
  if (!token) throw new Error('Chưa cấu hình quyền GitHub để xóa playlist.');
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const safeName = playlist.name.replace(/[<>:"/\\|?*]/g, '-').trim();
  const path = `${profileRoot}playlist/${safeName}/playlist.json`;
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const endpoint = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}/contents/${encodedPath}`;
  const existing = await fetch(`${endpoint}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { headers, cache: 'no-store' });
  if (existing.status === 404) return;
  if (!existing.ok) throw new Error('Không đọc được playlist trên GitHub.');
  const { sha } = await existing.json();
  const response = await fetch(endpoint, { method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `Delete playlist: ${playlist.name}`, sha, branch: githubBranch }) });
  if (!response.ok) throw new Error('GitHub từ chối xóa playlist.');
}
function getGitHubToken() { return `github_pat_${thirdPat}`; }
document.querySelector('#cancelPlaylist').addEventListener('click', () => document.querySelector('#playlistDialog').close());
document.querySelector('#savePlaylist').addEventListener('click', savePlaylistDialog);

let confirmResolve = null;
function askConfirmation(title, message, confirmLabel = 'Xác nhận') {
  const dialog = document.querySelector('#confirmDialog');
  document.querySelector('#confirmDialogTitle').textContent = title;
  document.querySelector('#confirmDialogMessage').textContent = message;
  document.querySelector('#acceptConfirm').textContent = confirmLabel;
  dialog.showModal();
  return new Promise(resolve => { confirmResolve = resolve; });
}
function finishConfirmation(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  const dialog = document.querySelector('#confirmDialog');
  if (dialog.open) dialog.close();
  resolve?.(value);
}
document.querySelector('#cancelConfirm').addEventListener('click', () => finishConfirmation(false));
document.querySelector('#acceptConfirm').addEventListener('click', () => finishConfirmation(true));
document.querySelector('#confirmDialog').addEventListener('close', () => {
  if (confirmResolve) finishConfirmation(false);
});
async function deleteTrack(id) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const track = allTracks().find(item => item.id === id);
  if (!track || !(await askConfirmation('Xóa bài hát', `Xóa “${track.title}” khỏi thư viện?`, 'Xóa'))) return;
  try { await deleteTracksAtomic([track], `Delete music: ${track.path}`); await loadLibrary(); refreshAfterGitChange(); showToast('Đã xóa bài hát khỏi thư viện.'); }
  catch (error) { showToast(error.message); }
}
async function removeTrackFromPlaylist(trackId) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  if (view.type !== 'playlist') return;
  const playlist = state.playlists.find(item => item.id === view.value);
  if (!playlist) return;
  const snapshot = snapshotPlaylist(playlist);
  playlist.trackIds = playlist.trackIds.filter(id => id !== trackId);
  playlist.synced = false;
  saveState();
  renderAll();
  try { await syncPlaylistToGitHub(playlist); showToast('Đã xóa bài hát khỏi playlist.'); }
  catch (error) {
    if (error.rejected) { restorePlaylist(playlist, snapshot); showToast(`Không xóa được: ${error.message}`); }
    else showToast(`Đã xóa cục bộ: ${error.message}`);
  }
}
async function deletePlaylist(id) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const playlist = state.playlists.find(item => item.id === id);
  if (!playlist || !(await askConfirmation('Xóa playlist', `Xóa playlist “${playlist.name}”?`, 'Xóa'))) return;
  try {
    await deleteRemotePlaylist(playlist);
    state.playlists = state.playlists.filter(item => item.id !== id);
    if (view.value === id) view = { type: 'all', value: '' };
    saveState(); renderAll(); showToast('Đã xóa playlist.');
  } catch (error) { showToast(error.message); }
}
// Giữ các bài đã tick qua các lần tìm kiếm/lọc (danh sách bị vẽ lại mỗi lần).
const addTrackSelection = new Set();
document.querySelector('#addTrackList').addEventListener('change', event => {
  const input = event.target.closest('[data-add-track]');
  if (!input) return;
  if (input.checked) addTrackSelection.add(input.dataset.addTrack); else addTrackSelection.delete(input.dataset.addTrack);
});
function renderAddTrackChoices() {
  const playlist = state.playlists.find(item => item.id === view.value);
  const list = document.querySelector('#addTrackList');
  const filter = document.querySelector('#addTrackFilter').value;
  const artistSelect = document.querySelector('#addTrackArtist');
  let tracks = allTracks().filter(track => !playlist?.trackIds.includes(track.id));
  if (filter === 'recent') tracks = state.recent.map(id => tracks.find(track => track.id === id)).filter(Boolean);
  if (filter === 'favorites') tracks = tracks.filter(track => state.favorites.includes(track.id));
  if (filter === 'artist' && artistSelect.value) tracks = tracks.filter(track => track.artist === artistSelect.value);
  const query = (document.querySelector('#addTrackSearch')?.value || '').trim().toLocaleLowerCase('vi');
  if (query) tracks = tracks.filter(track => `${track.title} ${track.artist}`.toLocaleLowerCase('vi').includes(query));
  list.innerHTML = tracks.length ? tracks.map(track => `<label class="add-track-option"><input type="checkbox" data-add-track="${esc(track.id)}"${addTrackSelection.has(track.id) ? ' checked' : ''}><span><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></span></label>`).join('') : '<p class="empty-state">Không còn bài hát phù hợp để thêm.</p>';
}
function openAddTracksDialog() {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  if (view.type !== 'playlist') return;
  const artistSelect = document.querySelector('#addTrackArtist');
  artistSelect.replaceChildren(new Option('Tất cả nghệ sĩ', ''), ...artists().map(artist => new Option(artist, artist)));
  addTrackSelection.clear();
  document.querySelector('#addTrackFilter').value = 'all';
  const addSearch = document.querySelector('#addTrackSearch'); if (addSearch) addSearch.value = '';
  artistSelect.hidden = true;
  renderAddTrackChoices();
  document.querySelector('#addTracksDialog').showModal();
}
async function saveAddedTracks() {
  const playlist = state.playlists.find(item => item.id === view.value);
  if (!playlist) return;
  const selected = [...addTrackSelection];
  if (!selected.length) return showToast('Chọn ít nhất một bài hát.');
  const snapshot = snapshotPlaylist(playlist);
  playlist.trackIds.push(...selected.filter(id => !playlist.trackIds.includes(id)));
  playlist.synced = false;
  saveState();
  document.querySelector('#addTracksDialog').close();
  addTrackSelection.clear();
  renderAll();
  try { await syncPlaylistToGitHub(playlist); showToast(`Đã thêm ${selected.length} bài hát vào ${playlist.name}.`); refreshAfterGitChange(); }
  catch (error) {
    if (error.rejected) { restorePlaylist(playlist, snapshot); showToast(`Không thêm được bài hát: ${error.message}`); }
    else showToast(`Đã lưu playlist cục bộ: ${error.message}`);
  }
}
document.querySelector('#addTracksButton').addEventListener('click', openAddTracksDialog);
document.querySelector('#cancelAddTracks').addEventListener('click', () => document.querySelector('#addTracksDialog').close());
document.querySelector('#saveAddTracks').addEventListener('click', saveAddedTracks);
document.querySelector('#addTrackFilter').addEventListener('change', event => {
  document.querySelector('#addTrackArtist').hidden = event.target.value !== 'artist';
  renderAddTrackChoices();
});
document.querySelector('#addTrackArtist').addEventListener('change', renderAddTrackChoices);
document.querySelector('#addTrackSearch')?.addEventListener('input', renderAddTrackChoices);
document.querySelector('#createPlaylistFromAdd').addEventListener('click', () => {
  const trackId = document.querySelector('#playlistDialog').dataset.trackId;
  document.querySelector('#playlistDialog').close();
  openPlaylistDialog('create', trackId);
});

function githubPath(path) { return path.split('/').map(encodeURIComponent).join('/'); }
function artistTracks(name) { return seedTracks.filter(track => track.artist === name); }
function validArtistName(name) { return name && name !== '.' && name !== '..' && !/[\\/]/.test(name); }
function openCreateArtistDialog() {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const dialog = document.querySelector('#createArtistDialog');
  const input = document.querySelector('#createArtistNameInput');
  input.value = '';
  dialog.showModal();
  input.focus();
}
function saveCreateArtist() {
  const dialog = document.querySelector('#createArtistDialog');
  const name = document.querySelector('#createArtistNameInput').value.trim();
  if (!validArtistName(name)) return showToast('Tên nghệ sĩ không hợp lệ.');
  if (artists().some(artist => artist.toLocaleLowerCase() === name.toLocaleLowerCase())) return showToast('Nghệ sĩ đã tồn tại.');
  dialog.close();
  if (pendingFolderFiles) {
    const files = pendingFolderFiles;
    pendingFolderFiles = null;
    return uploadFiles(files, name);
  }
  createEmptyArtist(name);
}
// Tạo nghệ sĩ rỗng: commit file giữ chỗ artist/<tên>/.gitkeep (git không lưu thư mục trống). Thêm bài sau cũng được.
async function createEmptyArtist(name) {
  try {
    await commitChanges(`Create artist: ${name}`, [{ path: `${profileRoot}artist/${name}/.gitkeep`, content: '' }]);
    artistKeeps = [...artistKeeps, name];
    await loadLibrary(); refreshAfterGitChange();
    showToast(`Đã tạo nghệ sĩ “${name}”.`);
  } catch (error) { showToast(error.message); }
}
function openArtistDialog(name) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const dialog = document.querySelector('#artistDialog');
  dialog.dataset.artist = name;
  document.querySelector('#artistNameInput').value = name;
  dialog.showModal();
  document.querySelector('#artistNameInput').focus();
}
// ===== Ghi lên git: mọi thay đổi gồm nhiều bước được gom thành MỘT commit (xong hết hoặc không đổi gì) =====
// changes: [{ path, content | base64 | read() | sha }] để tạo/ghi đè file, hoặc { path, remove: true } để xóa.
async function commitChanges(message, changes) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const token = getGitHubToken();
  if (!token) throw new Error('Chưa có quyền chỉnh sửa.');
  const api = `https://api.github.com/repos/${githubRepo.owner}/${githubRepo.name}`;
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const call = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    if (!response.ok) {
      const detail = await response.json().then(data => data?.message, () => '');
      const error = new Error(`Không lưu được thay đổi (HTTP ${response.status}${detail ? ': ' + detail : ''}).`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
  const entries = [];
  for (const change of changes) {
    if (change.remove) { entries.push({ path: change.path, mode: '100644', type: 'blob', sha: null }); continue; }
    let sha = change.sha;
    if (!sha) {
      const base64 = change.read ? await change.read() : change.base64;
      const blob = await call(`${api}/git/blobs`, 'POST', base64 !== undefined ? { content: base64, encoding: 'base64' } : { content: change.content, encoding: 'utf-8' });
      sha = blob.sha;
    }
    entries.push({ path: change.path, mode: '100644', type: 'blob', sha });
  }
  const branchPath = githubBranch.split('/').map(encodeURIComponent).join('/');
  for (let attempt = 0; ; attempt++) {
    const ref = await call(`${api}/git/ref/heads/${branchPath}?_=${Date.now()}`); // API cache GET ~60s: luôn lấy đầu nhánh mới nhất
    const head = await call(`${api}/git/commits/${ref.object.sha}`);
    const tree = await call(`${api}/git/trees`, 'POST', { base_tree: head.tree.sha, tree: entries });
    const commit = await call(`${api}/git/commits`, 'POST', { message, tree: tree.sha, parents: [ref.object.sha] });
    try { await call(`${api}/git/refs/heads/${branchPath}`, 'PATCH', { sha: commit.sha }); return commit.sha; }
    catch (error) { if (error.status !== 422 || attempt >= 2) throw error; } // nhánh vừa có commit khác: lấy lại đầu nhánh rồi thử lại
  }
}
function playlistFilePath(name) { return `${profileRoot}playlist/${name.replace(/[<>:"/\\|?*]/g, '-').trim()}/playlist.json`; }
function playlistFileContent(playlist, resolve = id => seedTracks.find(track => track.id === id)?.path) {
  return JSON.stringify({ name: playlist.name, tracks: playlist.trackIds.map(resolve).filter(Boolean) }, null, 2);
}
// Thứ tự bài (order.json): đọc bản mới nhất + phần đang chờ ở máy, áp dụng mutate; trả về thay đổi để đưa vào cùng commit (null nếu không đổi gì).
async function orderChange(mutate) {
  const remote = await readRemoteArtistOrder();
  if (!remote) throw new Error('Không đọc được thứ tự hiện có.');
  const merged = { ...remote.orders };
  (state.artistOrderPending || []).forEach(name => { if (state.artistOrder?.[name]) merged[name] = state.artistOrder[name]; });
  mutate(merged);
  if (JSON.stringify(merged) === JSON.stringify(remote.orders)) return null;
  return { path: orderFilePath, content: JSON.stringify(merged, null, 2) };
}
async function trackBlobSha(track) {
  if (track.sha) return track.sha;
  const token = getGitHubToken();
  const response = await fetch(`${githubContentsEndpoint(track.path)}?ref=${encodeURIComponent(githubBranch)}&_=${Date.now()}`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' } });
  if (!response.ok) throw new Error(`Không đọc được file ${track.path.split('/').at(-1)}.`);
  return (await response.json()).sha;
}
// Chuyển/đổi tên nhiều file cùng lúc: file mới + xóa file cũ + cập nhật mọi playlist liên quan + thứ tự bài, tất cả trong 1 commit.
async function moveTracksAtomic(moves, message, mutateOrder) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const pathOf = new Map(moves.map(move => [move.track.id, move.newPath]));
  const existing = new Set(seedTracks.map(track => track.path));
  for (const { track, newPath } of moves) {
    if (newPath !== track.path && existing.has(newPath)) throw new Error(`File đích đã tồn tại: ${newPath.split('/').slice(2 + profileRootDepth).join('/')}.`);
  }
  const changes = [];
  for (const { track, newPath } of moves) changes.push({ path: newPath, sha: await trackBlobSha(track) }, { path: track.path, remove: true });
  const affected = state.playlists.filter(playlist => playlist.trackIds.some(id => pathOf.has(id)));
  for (const playlist of affected) changes.push({ path: playlistFilePath(playlist.name), content: playlistFileContent(playlist, id => pathOf.get(id) || seedTracks.find(track => track.id === id)?.path) });
  const order = await orderChange(mutateOrder);
  if (order) changes.push(order);
  await commitChanges(message, changes);
  moves.forEach(({ track, newPath }) => { track.path = newPath; });
  affected.forEach(playlist => { playlist.synced = true; });
  if (order) state.artistOrderPending = [];
  saveState();
}
// Xóa nhiều bài cùng lúc: xóa file + gỡ khỏi mọi playlist + dọn thứ tự bài, tất cả trong 1 commit.
async function deleteTracksAtomic(tracks, message) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const ids = new Set(tracks.map(track => track.id));
  const changes = tracks.map(track => ({ path: track.path, remove: true }));
  const affected = state.playlists.filter(playlist => playlist.trackIds.some(id => ids.has(id)));
  for (const playlist of affected) changes.push({ path: playlistFilePath(playlist.name), content: playlistFileContent({ ...playlist, trackIds: playlist.trackIds.filter(id => !ids.has(id)) }) });
  const order = await orderChange(orders => {
    for (const track of tracks) {
      const list = orders[track.artist];
      if (!list) continue;
      const left = list.filter(name => name !== track.path.split('/').at(-1));
      if (left.length) orders[track.artist] = left; else delete orders[track.artist];
    }
  });
  if (order) changes.push(order);
  await commitChanges(message, changes);
  affected.forEach(playlist => { playlist.trackIds = playlist.trackIds.filter(id => !ids.has(id)); playlist.synced = true; });
  if (order) state.artistOrderPending = [];
  saveState();
}
function openTrackDialog(id) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const track = allTracks().find(item => item.id === id);
  if (!track || track.local) return showToast('Không tìm thấy bài hát.');
  const dialog = document.querySelector('#trackDialog');
  dialog.dataset.trackId = id;
  const input = document.querySelector('#trackNameInput');
  input.value = track.title;
  dialog.showModal();
  input.focus(); input.select();
}
async function renameTrack(track, newTitle) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const parts = track.path.split('/');
  const oldFile = parts.at(-1);
  const newFile = `${newTitle}${getExtension(oldFile)}`;
  const newPath = [...parts.slice(0, -1), newFile].join('/');
  await moveTracksAtomic([{ track, newPath }], `Rename track: ${oldFile} to ${newFile}`, orders => {
    if (orders[track.artist]?.includes(oldFile)) orders[track.artist] = orders[track.artist].map(name => name === oldFile ? newFile : name);
  });
}
// Mã bài hát gắn với đường dẫn nên đổi theo khi đổi tên/chuyển bài: chuyển Yêu thích / Nghe gần đây sang mã mới để không mất.
// Playlist không cần làm gì thêm vì đã được lưu lại theo đường dẫn mới trước khi tải lại thư viện.
function remapTrackIds(pairs) {
  let changed = false;
  for (const [oldId, newPath] of pairs) {
    const moved = seedTracks.find(item => item.path === newPath);
    if (!moved || moved.id === oldId) continue;
    state.favorites = state.favorites.map(id => id === oldId ? moved.id : id);
    state.recent = state.recent.map(id => id === oldId ? moved.id : id);
    changed = true;
  }
  if (changed) saveState();
}
// Chuyển bài sang nghệ sĩ khác (di chuyển file, giữ nguyên tên bài).
async function moveTrackToArtist(id) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const track = allTracks().find(item => item.id === id);
  if (!track || track.local) return showToast('Không tìm thấy bài hát.');
  const target = await chooseUploadFolder(`Chuyển “${track.title}” sang`, track.artist);
  if (!target || target === track.artist) return;
  if (!validArtistName(target)) return showToast('Tên nghệ sĩ không hợp lệ.');
  const oldArtist = track.artist;
  const fileName = track.path.split('/').at(-1);
  const newPath = `${profileRoot}artist/${target}/${fileName}`;
  try {
    const oldId = track.id;
    showToast('Đang chuyển bài hát...');
    await moveTracksAtomic([{ track, newPath }], `Move track: ${oldArtist} to ${target}`, orders => {
      if (orders[oldArtist]?.includes(fileName)) orders[oldArtist] = orders[oldArtist].filter(name => name !== fileName);
    });
    await loadLibrary();
    remapTrackIds([[oldId, newPath]]);
    refreshAfterGitChange();
    showToast(`Đã chuyển “${track.title}” sang “${target}”.`);
  } catch (error) { showToast(error.message); }
}
// Tải bài hát từ thư viện về máy (APK: Download/<thư mục riêng của app>/localdownload; web: tải qua trình duyệt).
async function saveTrackLocal(id) {
  const track = allTracks().find(item => item.id === id);
  if (!track || track.local) return;
  const fileName = track.path.split('/').at(-1);
  const plugin = isNativeApp ? (window.Capacitor.Plugins?.Downloader || window.Capacitor.registerPlugin?.('Downloader')) : null;
  try {
    if (plugin?.download) {
      await plugin.download({ url: track.src, name: fileName });
      return showToast(`Đang tải “${track.title}” về thư mục localdownload.`);
    }
    showToast(`Đang tải “${track.title}” về máy...`);
    const response = await fetch(track.src);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url; link.download = fileName;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (error) { showToast('Không tải được bài hát: ' + String(error?.message || error)); }
}
async function saveTrackName() {
  const dialog = document.querySelector('#trackDialog');
  const track = allTracks().find(item => item.id === dialog.dataset.trackId);
  const newTitle = document.querySelector('#trackNameInput').value.trim();
  if (!track) return dialog.close();
  if (!validArtistName(newTitle)) return showToast('Tên bài hát không hợp lệ.');
  if (newTitle === track.title) return dialog.close();
  dialog.close();
  try {
    const oldId = track.id;
    await renameTrack(track, newTitle);
    await loadLibrary();
    remapTrackIds([[oldId, track.path]]);
    refreshAfterGitChange();
    showToast(`Đã đổi tên bài hát thành “${newTitle}”.`);
  } catch (error) { showToast(error.message); }
}
document.querySelector('#cancelTrack').addEventListener('click', () => document.querySelector('#trackDialog').close());
document.querySelector('#saveTrack').addEventListener('click', saveTrackName);
document.querySelector('#trackNameInput').addEventListener('keydown', event => { if (event.key === 'Enter') saveTrackName(); });
async function renameArtist(oldName, newName) {
  if (!githubRepo) throw new Error('Chưa kết nối được thư viện nhạc.');
  const tracks = artistTracks(oldName);
  const hadKeep = artistKeeps.includes(oldName);
  if (!tracks.length) {
    if (!hadKeep) throw new Error('Nghệ sĩ này không có file nhạc.');
    await commitChanges(`Rename artist: ${oldName} to ${newName}`, [{ path: `${profileRoot}artist/${newName}/.gitkeep`, content: '' }, { path: `${profileRoot}artist/${oldName}/.gitkeep`, remove: true }]);
    return;
  }
  const moves = tracks.map(track => ({ track, newPath: `${profileRoot}artist/${newName}/${track.path.split('/').slice(2 + profileRootDepth).join('/')}` }));
  await moveTracksAtomic(moves, `Rename artist: ${oldName} to ${newName}`, orders => {
    if (orders[oldName]) { orders[newName] = orders[oldName]; delete orders[oldName]; }
  });
  if (hadKeep) await commitChanges(`Rename artist: ${oldName} to ${newName}`, [{ path: `${profileRoot}artist/${newName}/.gitkeep`, content: '' }, { path: `${profileRoot}artist/${oldName}/.gitkeep`, remove: true }]);
}
async function saveArtistName() {
  const dialog = document.querySelector('#artistDialog');
  const oldName = dialog.dataset.artist;
  const newName = document.querySelector('#artistNameInput').value.trim();
  if (!validArtistName(newName)) return showToast('Tên nghệ sĩ không hợp lệ.');
  if (newName.toLocaleLowerCase() === oldName.toLocaleLowerCase()) return dialog.close();
  if (artists().some(artist => artist.toLocaleLowerCase() === newName.toLocaleLowerCase())) return showToast('Tên nghệ sĩ đã tồn tại.');
  dialog.close();
  try {
    const affected = artistTracks(oldName);
    const oldIds = affected.map(track => track.id);
    await renameArtist(oldName, newName);
    if (view.type === 'folder' && view.value === oldName) view.value = newName;
    await loadLibrary();
    remapTrackIds(affected.map((track, index) => [oldIds[index], track.path]));
    refreshAfterGitChange();
    showToast(`Đã đổi tên nghệ sĩ thành “${newName}”.`);
  } catch (error) { showToast(error.message); }
}
async function deleteArtist(name) {
  if (!canWrite) return showToast('Chế độ chỉ nghe.');
  const tracks = artistTracks(name);
  const hasKeep = artistKeeps.includes(name);
  if (!tracks.length && !hasKeep) return showToast('Nghệ sĩ này không có file nhạc.');
  if (!(await askConfirmation('Xóa nghệ sĩ', tracks.length ? `Xóa “${name}” và ${tracks.length} file nhạc khỏi GitHub?` : `Xóa nghệ sĩ “${name}” (chưa có bài nào)?`, 'Xóa'))) return;
  const token = getGitHubToken();
  if (!token) return showToast('Chưa có quyền chỉnh sửa để xóa nghệ sĩ.');
  try {
    if (tracks.length) await deleteTracksAtomic(tracks, `Delete artist: ${name}`);
    if (hasKeep) await commitChanges(`Delete artist: ${name}`, [{ path: `${profileRoot}artist/${name}/.gitkeep`, remove: true }]);
    if (view.type === 'folder' && view.value === name) view = { type: 'all', value: '' };
    await loadLibrary(); refreshAfterGitChange();
    showToast(`Đã xóa nghệ sĩ “${name}”.`);
  } catch (error) { showToast(error.message); }
}
function clearCurrentCollection() {
  if (view.type === 'playlist') return deletePlaylist(view.value);
  if (view.type === 'folder') return deleteArtist(view.value);
}
document.querySelector('#cancelArtist').addEventListener('click', () => document.querySelector('#artistDialog').close());
document.querySelector('#saveArtist').addEventListener('click', saveArtistName);
document.querySelector('#artistNameInput').addEventListener('keydown', event => { if (event.key === 'Enter') saveArtistName(); });
document.querySelector('#createArtist').addEventListener('click', openCreateArtistDialog);
document.querySelector('#cancelCreateArtist').addEventListener('click', () => document.querySelector('#createArtistDialog').close());
document.querySelector('#createArtistDialog').addEventListener('close', () => { setTimeout(() => { pendingFolderFiles = null; }, 0); });
document.querySelector('#saveCreateArtist').addEventListener('click', saveCreateArtist);
document.querySelector('#createArtistNameInput').addEventListener('keydown', event => { if (event.key === 'Enter') saveCreateArtist(); });
function waitForPlaybackRetry(delay) { return new Promise(resolve => setTimeout(resolve, delay)); }
function prefetchTrack(track) {
  if (!track?.src || audioSourceCache.has(track.id) || prefetchPromises.has(track.id) || !/^https?:/i.test(track.src)) return;
  const promise = cachedAudioUrl(track).then(stored => {
    if (stored) return stored;
    return fetch(track.src, { cache: 'force-cache' })
      .then(response => {
        if (!response.ok) throw new Error(`Audio fetch failed: ${response.status}`);
        return response.blob();
      })
      .then(async blob => {
        await writeAudioRecord({ id: track.id, src: track.src, blob, updatedAt: Date.now() });
        const url = URL.createObjectURL(blob);
        audioSourceCache.set(track.id, url);
        return url;
      });
  })
    .finally(() => prefetchPromises.delete(track.id));
  prefetchPromises.set(track.id, promise);
  promise.catch(() => {});
}
function preloadNextTrack(includeCurrent = true) {
  // Chỉ chuẩn bị trước bài đang phát + bài kế tiếp trong hàng đợi, không tải
  // luôn cả danh sách cùng lúc. Bài nào đã có trong cache/IndexedDB rồi thì
  // prefetchTrack() và service worker tự bỏ qua, không tải lại.
  const upcoming = [];
  if (includeCurrent && currentTrack) upcoming.push(currentTrack);
  if (queueIndex >= 0 && queueIndex + 1 < queue.length) upcoming.push(queue[queueIndex + 1]);
  upcoming.forEach(track => prefetchTrack(track));
  const urls = upcoming.map(track => track.src).filter(src => /^https?:/i.test(src));
  if ('serviceWorker' in navigator && urls.length) {
    navigator.serviceWorker.ready.then(registration => {
      registration.active?.postMessage({ type: 'prefetch-audio', urls });
    }).catch(() => {});
  }
}
function stopAtQueueEnd() {
  audio.pause();
  audio.currentTime = 0;
  updatePlayer();
  renderTracks();
  if (visualizerState) visualizerState.textContent = 'SIGNAL ENDED';
}
function advanceQueue() {
  if (repeatMode === 'one') return playTrack(currentTrack, null, false);
  if (!queue.length) {
    updatePlayer();
    renderTracks();
    return;
  }
  if (queueIndex < queue.length - 1) {
    queueIndex += 1;
    return playTrack(queue[queueIndex]);
  }
  if (repeatsBySource(playbackSource) && playlistRepeat) {
    queueIndex = 0;
    return playTrack(queue[0], queue);
  }
  if (queueRepeatRemaining > 0) {
    queueRepeatRemaining -= 1;
    queueIndex = 0;
    return playTrack(queue[0], queue);
  }
  stopAtQueueEnd();
}
async function playTrack(track, nextQueue = null, advanceOnFailure = true, isShuffled = false) {
  if (!track) return;
  const request = ++playGeneration;
  if (nextQueue && playbackSource !== 'queue' && (view.type === 'playlist' || view.type === 'folder')) playbackSource = sourceForView();
  try {
    // Đưa cả một danh sách mới vào hàng đợi thì chế độ ngẫu nhiên theo đúng danh sách đó; phát lại chính hàng đợi hiện tại (lặp vòng) thì giữ nguyên.
    if (nextQueue && nextQueue !== queue) { shuffle = isShuffled; updateShuffleIndicator(); }
    if (nextQueue) { queue = [...nextQueue]; queueIndex = queue.findIndex(item => item.id === track.id); }
    else if (!queue.some(item => item.id === track.id)) { queue = [track]; queueIndex = 0; }
    currentTrack = track;
    preloadNextTrack(false);
    const src = await fileUrl(track);
    if (request !== playGeneration) return;
    syncMediaSession();
    let lastError;
    for (const delay of playRetryDelays) {
      if (request !== playGeneration) return;
      if (delay) await waitForPlaybackRetry(delay);
      if (request !== playGeneration) return;
      audio.pause();
      audio.src = src;
      audio.autoplay = true;
      audio.preload = 'auto';
      audio.load();
      audioErrorGeneration = 0;
      try {
        await audio.play();
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (error?.name === 'NotAllowedError') break;
      }
    }
    if (request !== playGeneration) return;
    if (lastError) {
      if (lastError.name === 'NotAllowedError') {
        showToast('Trình duyệt đang chặn phát nền. Nhấn Phát để tiếp tục.');
        updatePlayer();
        return;
      }
      throw lastError;
    }
    state.recent = [track.id, ...state.recent.filter(id => id !== track.id)].slice(0, 20); saveState();
    savePlaybackState();
    preloadNextTrack();
    renderAll();
  } catch {
    if (request !== playGeneration) return;
    showToast('Bỏ qua file lỗi, chuyển sang bài tiếp theo.');
    if (advanceOnFailure) advanceQueue();
  }
}
async function legacyShowActionNotification() {
  if (!swReg || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!currentTrack) {
    lastNotifKey = '';
    const old = await swReg.getNotifications({ tag: 'now-playing' });
    old.forEach(notification => notification.close());
    return;
  }
  const key = [currentTrack.id, audio.paused].join('|');
  if (key === lastNotifKey) return;
  lastNotifKey = key;
  try {
    await swReg.showNotification(currentTrack.title, {
      body: currentTrack.artist,
      tag: 'now-playing',
      silent: true,
      icon: LOGO_URL,
      requireInteraction: true,
      actions: [
        { action: 'previous', title: 'Previous' },
        { action: audio.paused ? 'play' : 'pause', title: audio.paused ? 'Play' : 'Pause' },
        { action: 'next', title: 'Next' }
      ]
    });
  } catch { /* notification actions are optional */ }
}
}
