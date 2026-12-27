package com.trung.nhaccuatrung;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Mở DownloadActivity và quản lý các thư mục trong Download/nhaccuatrung:
 * - gốc: nhạc bạn tự tải từ nguồn ngoài (tab "Đã tải", đẩy thủ công rồi xóa);
 * - autodownload/&lt;nghệ sĩ&gt;: bài tải bằng nút Download của app, app tự xử lý ngầm rồi xóa;
 * - localdownload: bài tải từ thư viện về máy.
 */
@CapacitorPlugin(
    name = "Downloader",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class DownloaderPlugin extends Plugin {
    private static final String LOCAL_FOLDER = "localdownload";
    private static final Pattern AUDIO = Pattern.compile(".*\\.(mp3|wav|m4a|ogg|flac|aac)$");
    private static volatile String cachedScClientId = "";

    private static String httpGetText(String urlStr) throws Exception {
        java.net.HttpURLConnection conn = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(10000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
        try (java.io.InputStream in = conn.getInputStream();
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } finally {
            conn.disconnect();
        }
    }

    private static String resolveScClientId() throws Exception {
        if (!cachedScClientId.isEmpty()) return cachedScClientId;
        String html = httpGetText("https://soundcloud.com");
        java.util.regex.Matcher mJs = Pattern.compile("https://a-v2\\.sndcdn\\.com/assets/[^\"]+\\.js").matcher(html);
        java.util.List<String> scripts = new java.util.ArrayList<>();
        while (mJs.find()) scripts.add(mJs.group());
        for (int i = scripts.size() - 1; i >= 0; i--) {
            try {
                String js = httpGetText(scripts.get(i));
                java.util.regex.Matcher mCid = Pattern.compile("client_id\\s*[:=]\\s*[\"']([a-zA-Z0-9]{20,40})[\"']").matcher(js);
                if (mCid.find()) {
                    cachedScClientId = mCid.group(1);
                    return cachedScClientId;
                }
            } catch (Exception ignored) { }
        }
        return "";
    }

    // ---------- Zing MP3: API web công khai, chữ ký giống download-music.yml (yt-dlp PR #17154) ----------
    private static final String ZING_KEY = "X5BM3w8N7MKozC0B85o4KMlzLZKhV00y";
    private static final String ZING_SECRET = "acOrvUS15XRW2o9JksiK1KgQ6Vbds8ZW";
    private static final String ZING_VERSION = "1.19.1";
    private static final java.util.Set<String> ZING_SIGNED = new java.util.HashSet<>(Arrays.asList("ctime", "id", "type", "page", "count", "version"));
    private static volatile String zingCookie = "";

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static String pctEncode(String s) throws Exception {
        return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    private static org.json.JSONObject zingCall(String slug, java.util.Map<String, String> params) throws Exception {
        java.util.TreeMap<String, String> p = new java.util.TreeMap<>(params);
        p.put("ctime", "1");
        p.put("version", ZING_VERSION);
        StringBuilder toHash = new StringBuilder();
        for (java.util.Map.Entry<String, String> e : p.entrySet()) {
            if (ZING_SIGNED.contains(e.getKey()) && !e.getValue().isEmpty()) toHash.append(pctEncode(e.getKey())).append('=').append(pctEncode(e.getValue()));
        }
        String sha = hex(java.security.MessageDigest.getInstance("SHA-256").digest(toHash.toString().getBytes("UTF-8")));
        javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA512");
        mac.init(new javax.crypto.spec.SecretKeySpec(ZING_SECRET.getBytes("UTF-8"), "HmacSHA512"));
        String sig = hex(mac.doFinal((slug + sha).getBytes("UTF-8")));
        StringBuilder url = new StringBuilder("https://zingmp3.vn").append(slug).append('?');
        for (java.util.Map.Entry<String, String> e : p.entrySet()) url.append(pctEncode(e.getKey())).append('=').append(pctEncode(e.getValue())).append('&');
        url.append("apiKey=").append(ZING_KEY).append("&sig=").append(sig);
        java.net.HttpURLConnection conn = (java.net.HttpURLConnection) new java.net.URL(url.toString()).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(10000);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
        conn.setRequestProperty("Referer", "https://zingmp3.vn/");
        if (!zingCookie.isEmpty()) conn.setRequestProperty("Cookie", zingCookie);
        try (java.io.InputStream in = conn.getInputStream();
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            java.util.List<String> setCookies = conn.getHeaderFields().get("Set-Cookie");
            if (setCookies != null && !setCookies.isEmpty()) {
                StringBuilder ck = new StringBuilder();
                for (String c : setCookies) { if (ck.length() > 0) ck.append("; "); ck.append(c.split(";", 2)[0]); }
                zingCookie = ck.toString();
            }
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new org.json.JSONObject(out.toString("UTF-8"));
        } finally {
            conn.disconnect();
        }
    }

    private static void zingEnsureCookie() {
        if (!zingCookie.isEmpty()) return;
        try { zingCall("/api/v2/page/get/song", java.util.Collections.singletonMap("id", "")); } catch (Exception ignored) { }
    }

    /** Tìm bài hát trên Zing MP3 (native nên không bị CORS). Mỗi kết quả có url = link bài trên zingmp3.vn. */
    @PluginMethod
    public void searchZing(PluginCall call) {
        String query = call.getString("query", "").trim();
        int limit = Math.max(1, Math.min(30, call.getInt("limit", 20)));
        new Thread(() -> {
            JSArray items = new JSArray();
            try {
                if (!query.isEmpty()) {
                    zingEnsureCookie();
                    java.util.Map<String, String> params = new java.util.HashMap<>();
                    params.put("q", query);
                    params.put("type", "song");
                    params.put("page", "1");
                    params.put("count", String.valueOf(limit));
                    org.json.JSONObject json = zingCall("/api/v2/search", params);
                    org.json.JSONObject data = json.optJSONObject("data");
                    org.json.JSONArray arr = data != null ? data.optJSONArray("items") : null;
                    if (json.optInt("err", -1) == 0 && arr != null) {
                        for (int i = 0; i < arr.length(); i++) {
                            org.json.JSONObject t = arr.optJSONObject(i);
                            if (t == null) continue;
                            String id = t.optString("encodeId", "");
                            String link = t.optString("link", "");
                            if (id.isEmpty() || link.isEmpty()) continue;
                            JSObject item = new JSObject();
                            item.put("id", id);
                            item.put("title", t.optString("title", ""));
                            item.put("author", t.optString("artistsNames", ""));
                            item.put("duration", t.optInt("duration", 0));
                            item.put("thumb", t.optString("thumbnail", ""));
                            item.put("url", "https://zingmp3.vn" + link);
                            items.put(item);
                        }
                    }
                }
            } catch (Exception ignored) { }
            JSObject ret = new JSObject();
            ret.put("items", items);
            call.resolve(ret);
        }).start();
    }

    /** Lấy link nghe thử (128kbps) của một bài Zing theo encodeId. */
    @PluginMethod
    public void zingStream(PluginCall call) {
        String id = call.getString("id", "").trim();
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                zingEnsureCookie();
                org.json.JSONObject json = zingCall("/api/v2/song/get/streaming", java.util.Collections.singletonMap("id", id));
                org.json.JSONObject data = json.optJSONObject("data");
                String url = data != null ? data.optString("128", "") : "";
                ret.put("url", url.startsWith("http") ? url : "");
                ret.put("error", json.optInt("err", -1) == 0 ? "" : json.optString("msg", ""));
            } catch (Exception e) {
                ret.put("url", "");
                ret.put("error", String.valueOf(e.getMessage()));
            }
            call.resolve(ret);
        }).start();
    }

    /** Tìm bài hát trực tiếp trên SoundCloud (chạy native nên không bị CORS trên APK). */
    @PluginMethod
    public void searchSoundCloud(PluginCall call) {
        String query = call.getString("query", "").trim();
        int limit = Math.max(1, Math.min(50, call.getInt("limit", 30)));
        if (query.isEmpty()) { JSObject r = new JSObject(); r.put("items", new JSArray()); call.resolve(r); return; }
        new Thread(() -> {
            try {
                String cid = resolveScClientId();
                if (cid.isEmpty()) { JSObject r = new JSObject(); r.put("items", new JSArray()); call.resolve(r); return; }
                String url = "https://api-v2.soundcloud.com/search/tracks?q=" + java.net.URLEncoder.encode(query, "UTF-8")
                        + "&client_id=" + cid + "&limit=" + limit;
                String body;
                try {
                    body = httpGetText(url);
                } catch (Exception firstErr) {
                    cachedScClientId = "";
                    cid = resolveScClientId();
                    if (cid.isEmpty()) throw firstErr;
                    url = "https://api-v2.soundcloud.com/search/tracks?q=" + java.net.URLEncoder.encode(query, "UTF-8")
                            + "&client_id=" + cid + "&limit=" + limit;
                    body = httpGetText(url);
                }
                org.json.JSONObject json = new org.json.JSONObject(body);
                org.json.JSONArray col = json.optJSONArray("collection");
                JSArray items = new JSArray();
                if (col != null) {
                    for (int i = 0; i < col.length(); i++) {
                        org.json.JSONObject t = col.optJSONObject(i);
                        if (t == null) continue;
                        String permalink = t.optString("permalink_url", "");
                        String title = t.optString("title", "");
                        if (permalink.isEmpty() || title.isEmpty()) continue;
                        // Bỏ qua các bản SoundCloud Go+ chỉ cho nghe thử 30 giây (SNIP/BLOCK)
                        String policy = t.optString("policy", "");
                        if ("SNIP".equalsIgnoreCase(policy) || "BLOCK".equalsIgnoreCase(policy)) continue;
                        long durMs = t.optLong("duration", 0);
                        long fullDurMs = t.optLong("full_duration", 0);
                        if (fullDurMs > 0 && durMs > 0 && durMs + 2000 < fullDurMs) continue;
                        org.json.JSONObject user = t.optJSONObject("user");
                        String author = user != null ? user.optString("username", "") : "";
                        String thumb = t.optString("artwork_url", "");
                        if (thumb.isEmpty() && user != null) thumb = user.optString("avatar_url", "");
                        JSObject item = new JSObject();
                        item.put("title", title);
                        item.put("author", author);
                        item.put("duration", (int) Math.round(durMs / 1000.0));
                        item.put("thumb", thumb);
                        item.put("url", permalink);
                        items.put(item);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("items", items);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject r = new JSObject();
                r.put("items", new JSArray());
                call.resolve(r);
            }
        }).start();
    }

    @PluginMethod
    public void open(PluginCall call) {
        Intent intent = new Intent(getContext(), DownloadActivity.class);
        intent.putExtra(DownloadActivity.EXTRA_URL, call.getString("url", "https://vuiz.net/getlink/"));
        intent.putExtra(DownloadActivity.EXTRA_COLOR, call.getString("color", ""));
        JSArray artistList = call.getArray("artists");
        intent.putExtra(DownloadActivity.EXTRA_ARTISTS, artistList != null ? artistList.toString() : "[]");
        getActivity().startActivity(intent);
        call.resolve();
    }

    private String alias() {
        return Build.VERSION.SDK_INT >= 33 ? "audio" : "storage";
    }

    /** Liệt kê file ở gốc Download/nhaccuatrung (không đệ quy). */
    @PluginMethod
    public void list(PluginCall call) {
        if (getPermissionState(alias()) != PermissionState.GRANTED) {
            requestPermissionForAlias(alias(), call, "onPermission");
            return;
        }
        listFiles(call);
    }

    /** Liệt kê file trong nhaccuatrung/autodownload/&lt;nghệ sĩ&gt;/ (nghệ sĩ = tên thư mục). */
    @PluginMethod
    public void listAuto(PluginCall call) {
        if (getPermissionState(alias()) != PermissionState.GRANTED) {
            requestPermissionForAlias(alias(), call, "onPermissionAuto");
            return;
        }
        listAutoFiles(call);
    }

    @PermissionCallback
    private void onPermission(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) listFiles(call);
        else call.reject("Chưa được cấp quyền đọc nhạc.");
    }

    @PermissionCallback
    private void onPermissionAuto(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) listAutoFiles(call);
        else call.reject("Chưa được cấp quyền đọc nhạc.");
    }

    private File baseDir() {
        return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), DownloadActivity.folderName(getContext()));
    }

    private static boolean safeName(String name) {
        return name != null && !name.isEmpty() && !name.equals(".") && !name.equals("..") && !name.contains("/") && !name.contains("\\");
    }

    private static String mimeFor(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".aac")) return "audio/aac";
        return "audio/*";
    }

    private boolean removeFile(File f) {
        boolean ok = !f.exists() || f.delete();
        if (!ok) ok = deleteViaMediaStore(f);
        return ok;
    }

    /** Xóa các file ở gốc Download/nhaccuatrung theo tên (chỉ nhận tên file, không nhận đường dẫn). Trả về deleted / failed. */
    @PluginMethod
    public void delete(PluginCall call) {
        JSArray names = call.getArray("names");
        File dir = baseDir();
        JSArray deleted = new JSArray();
        JSArray failed = new JSArray();
        if (names != null) {
            for (int i = 0; i < names.length(); i++) {
                String name = names.optString(i, "");
                if (!safeName(name)) continue;
                if (removeFile(new File(dir, name))) deleted.put(name); else failed.put(name);
            }
        }
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        ret.put("failed", failed);
        call.resolve(ret);
    }

    /** Xóa file trong autodownload/&lt;nghệ sĩ&gt;/ theo {artist, name}; thư mục nghệ sĩ trống thì xóa luôn. */
    @PluginMethod
    public void deleteAuto(PluginCall call) {
        JSArray items = call.getArray("items");
        File autoDir = new File(baseDir(), DownloadActivity.AUTO_FOLDER);
        JSArray deleted = new JSArray();
        JSArray failed = new JSArray();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                org.json.JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String artist = item.optString("artist", "");
                String name = item.optString("name", "");
                if (!safeName(artist) || !safeName(name)) continue;
                File artistDir = new File(autoDir, artist);
                if (removeFile(new File(artistDir, name))) {
                    deleted.put(name);
                    String[] left = artistDir.list();
                    if (left != null && left.length == 0) artistDir.delete();
                } else failed.put(name);
            }
        }
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        ret.put("failed", failed);
        call.resolve(ret);
    }

    /** Tải một URL về Download/nhaccuatrung/localdownload/&lt;name&gt; bằng DownloadManager (hệ thống tự hiện thông báo). */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String name = call.getString("name", "");
        if (url.isEmpty() || !safeName(name)) { call.reject("Thiếu địa chỉ hoặc tên file."); return; }
        try {
            File dir = new File(baseDir(), LOCAL_FOLDER);
            dir.mkdirs();
            File existing = new File(dir, name);
            if (existing.exists()) removeFile(existing);
            android.app.DownloadManager.Request req = new android.app.DownloadManager.Request(Uri.parse(url));
            req.setTitle(name);
            req.setMimeType(mimeFor(name));
            req.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, DownloadActivity.folderName(getContext()) + "/" + LOCAL_FOLDER + "/" + name);
            ((android.app.DownloadManager) getContext().getSystemService(android.content.Context.DOWNLOAD_SERVICE)).enqueue(req);
            call.resolve();
        } catch (Exception e) {
            call.reject("Không tải được: " + e.getMessage());
        }
    }

    /** Android 10+: file do app khác (DownloadManager) tạo có thể không xóa trực tiếp được, thử xóa qua MediaStore. */
    private boolean deleteViaMediaStore(File f) {
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri collection = MediaStore.Files.getContentUri("external");
            int rows = resolver.delete(collection, MediaStore.MediaColumns.DATA + "=?", new String[] { f.getAbsolutePath() });
            return rows > 0 || !f.exists();
        } catch (Exception e) {
            return !f.exists();
        }
    }

    /** Tên các file DownloadManager đang tải dở. */
    private java.util.Set<String> busyNames() {
        java.util.Set<String> busy = new java.util.HashSet<>();
        try {
            android.app.DownloadManager dm = (android.app.DownloadManager) getContext().getSystemService(android.content.Context.DOWNLOAD_SERVICE);
            android.database.Cursor c = dm.query(new android.app.DownloadManager.Query().setFilterByStatus(
                android.app.DownloadManager.STATUS_PENDING | android.app.DownloadManager.STATUS_RUNNING | android.app.DownloadManager.STATUS_PAUSED));
            if (c != null) {
                while (c.moveToNext()) busy.add(c.getString(c.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_TITLE)));
                c.close();
            }
        } catch (Exception ignored) { }
        return busy;
    }

    private static File[] audioFiles(File dir) {
        File[] found = dir.listFiles((d, name) -> AUDIO.matcher(name.toLowerCase(Locale.ROOT)).matches());
        if (found == null) return new File[0];
        Arrays.sort(found, Comparator.comparingLong(File::lastModified).reversed());
        return found;
    }

    private JSObject entry(File f, String artist) {
        JSObject entry = new JSObject();
        entry.put("name", f.getName());
        entry.put("path", f.getAbsolutePath());
        entry.put("size", f.length());
        if (artist != null) entry.put("artist", artist);
        return entry;
    }

    private void listFiles(PluginCall call) {
        java.util.Set<String> busy = busyNames();
        JSArray files = new JSArray();
        for (File f : audioFiles(baseDir())) {
            if (!f.isFile() || busy.contains(f.getName())) continue; // đang tải dở thì chưa liệt kê
            files.put(entry(f, null));
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        ret.put("busy", busy.size());
        call.resolve(ret);
    }

    private void listAutoFiles(PluginCall call) {
        java.util.Set<String> busy = busyNames();
        JSArray files = new JSArray();
        File[] artistDirs = new File(baseDir(), DownloadActivity.AUTO_FOLDER).listFiles(File::isDirectory);
        if (artistDirs != null) {
            for (File artistDir : artistDirs) {
                for (File f : audioFiles(artistDir)) {
                    if (!f.isFile() || busy.contains(f.getName())) continue;
                    files.put(entry(f, artistDir.getName()));
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        ret.put("busy", busy.size());
        call.resolve(ret);
    }
}
