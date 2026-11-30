package com.trung.nhaccuatrung;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import java.io.File;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Collections;

/**
 * Mở trang tải (vuiz.net/getlink) trong WebView riêng. Khi người dùng bấm tải file thì bắt lại
 * và lưu vào Download/nhaccuatrung bằng DownloadManager.
 */
public class DownloadActivity extends Activity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_COLOR = "color";
    public static final String EXTRA_ARTISTS = "artists";
    public static final String AUTO_FOLDER = "autodownload";
    public static final String DEFAULT_ARTIST = "Other";
    private String accent = "#8ef0d1";
    /** Thư mục riêng cho từng app: com.trung.nhaccuatrung -> nhaccuatrung, ...nhaccuatrung.bao -> nhaccuabao. */
    public static String folderName(android.content.Context context) {
        String pkg = context.getPackageName();
        String suffix = pkg.startsWith("com.trung.nhaccuatrung.") ? pkg.substring("com.trung.nhaccuatrung.".length()) : "";
        return suffix.isEmpty() ? "nhaccuatrung" : "nhaccuatrung".replace("trung", suffix);
    }
    private WebView webView;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable ticker;
    private static final boolean SHOW_LOG = false;
    private TextView logView;
    private float lastTapX = -1, lastTapY = -1;
    private long lastReplay = 0;
    private boolean ytMode = false; // đang ở freemp3haven (nguồn YouTube)

    private final java.util.ArrayList<String> logLines = new java.util.ArrayList<>();

    /** Tạm thời: bảng nhật ký nhỏ ở đáy màn hình để chẩn đoán việc tải. */
    private void dlog(String m) {
        runOnUiThread(() -> {
            logLines.add(m);
            while (logLines.size() > 9) logLines.remove(0);
            if (SHOW_LOG && logView != null) { logView.setVisibility(View.VISIBLE); logView.setText(android.text.TextUtils.join("\n", logLines)); }
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String color = getIntent().getStringExtra(EXTRA_COLOR);
        if (color != null && color.matches("#[0-9a-fA-F]{6}")) accent = color;
        webView = new WebView(this);
        // Bố cục: nút "Tìm kiếm nguồn YouTube" full chiều rộng ở trên, WebView chiếm phần còn lại.
        final int accentColor = android.graphics.Color.parseColor(accent);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xFF080B0E);
        root.setFitsSystemWindows(true); // target SDK 35 vẽ tràn viền: chừa chỗ cho thanh trạng thái
        android.widget.Button ytBtn = new android.widget.Button(this);
        ytBtn.setText("Tìm kiếm nguồn YouTube");
        ytBtn.setAllCaps(false);
        ytBtn.setTextColor(accentColor);
        ytBtn.setTextSize(15);
        android.graphics.drawable.GradientDrawable btnBg = new android.graphics.drawable.GradientDrawable();
        btnBg.setColor(0xFF080B0E);
        btnBg.setStroke(dp(1), accentColor);
        // Hiệu ứng gợn sóng màu chủ đạo khi chạm
        ytBtn.setBackground(new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf((accentColor & 0x00FFFFFF) | 0x55000000), btnBg, null));
        ytBtn.setStateListAnimator(null);
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        btnLp.setMargins(dp(12), dp(8), dp(12), dp(8));
        // Nút "Trở lại" luôn hiện ở trên cùng; nút "Tìm kiếm nguồn YouTube" nằm dưới, chỉ hiện khi đang ở trang đầu.
        android.widget.Button backBtn = new android.widget.Button(this);
        backBtn.setText("←  Trở lại");
        backBtn.setAllCaps(false);
        backBtn.setTextColor(accentColor);
        backBtn.setTextSize(15);
        backBtn.setBackground(new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf((accentColor & 0x00FFFFFF) | 0x55000000), btnBg, null));
        backBtn.setStateListAnimator(null);
        root.addView(backBtn, btnLp);
        root.addView(ytBtn, btnLp);
        webView.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(webView);
        logView = new TextView(this); logView.setTextSize(10); logView.setTextColor(0xFFFFFFFF); logView.setBackgroundColor(0xCC000000); logView.setPadding(dp(6), dp(2), dp(6), dp(2)); logView.setTextIsSelectable(true); logView.setVisibility(View.GONE);
        root.addView(logView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(root);
        // Ở trang đầu: "Trở lại" thoát về app. Bấm "Tìm kiếm nguồn YouTube" -> sang freemp3haven, nút YouTube ẩn đi và
        // "Trở lại" lúc này đưa về trang đầu (không thoát app).
        final String firstUrl = getIntent().getStringExtra(EXTRA_URL) != null ? getIntent().getStringExtra(EXTRA_URL) : "https://vuiz.net/getlink/";
        ytBtn.setOnClickListener(v -> {
            ytMode = true;
            ytBtn.setVisibility(View.GONE);
            swapTo("https://freemp3haven.com/");
        });
        // "Trở lại": nếu trang đã bị chuyển hướng sang trang khác (quảng cáo...) thì lùi về trang tải trước đó;
        // đang ở freemp3haven thì về trang đầu (vuiz); đang ở trang đầu thì thoát về app.
        backBtn.setOnClickListener(v -> {
            String cur = webView.getUrl() == null ? "" : String.valueOf(Uri.parse(webView.getUrl()).getHost());
            String home = ytMode ? "freemp3haven.com" : String.valueOf(Uri.parse(firstUrl).getHost());
            if (!cur.endsWith(home) && webView.canGoBack()) { webView.goBack(); return; }
            if (ytMode) {
                ytMode = false;
                ytBtn.setVisibility(View.VISIBLE);
                swapTo(firstUrl);
            } else finish();
        });
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        // Trang tải của freemp3haven coi UA có "Version/x Chrome/" trên Android là trình duyệt nhúng (WebView) và bỏ qua bước tải file.
        // Bỏ "Version/x" và "; wv" để UA giống Chrome thường.
        s.setUserAgentString(s.getUserAgentString().replaceAll("Version/[\\d.]+\\s*", "").replace("; wv", ""));
        s.setDomStorageEnabled(true);
        // Trang tải của freemp3haven gọi window.open() và báo lỗi nếu nhận null -> phải cho tạo cửa sổ (xem onCreateWindow)
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new BlobBridge(), "NhacBlob");
        // Nhớ chỗ chạm cuối cùng: lần chạm đầu hay bị quảng cáo cướp (chuyển hướng), app sẽ chạm lại thay người dùng.
        webView.setOnTouchListener((v, ev) -> {
            if (ev.getActionMasked() == android.view.MotionEvent.ACTION_UP) { lastTapX = ev.getX(); lastTapY = ev.getY(); }
            return false;
        });
        webView.setWebChromeClient(new WebChromeClient() {
            /** Popup (quảng cáo) bị chặn: trả WebView tạm không cho điều hướng đi đâu, để window.open() của trang không nhận null. */
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                dlog("onCreateWindow gesture=" + isUserGesture);
                final WebView tmp = new WebView(DownloadActivity.this);
                tmp.getSettings().setJavaScriptEnabled(true);
                CookieManager.getInstance().setAcceptThirdPartyCookies(tmp, true);
                tmp.setWebChromeClient(new WebChromeClient()); // popup lồng popup: không tạo thêm cửa sổ (window.open trả null)
                // Cửa sổ phụ chỉ tải ngầm, KHÔNG bao giờ đưa trang vào WebView chính (tránh quảng cáo chuyển hướng cả trang).
                // Chỉ khi nó trả về file nhạc/video thì mới bắt tải và hiện hộp đặt tên.
                tmp.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                        String scheme = r.getUrl().getScheme();
                        return scheme == null || !scheme.startsWith("http");
                    }
                });
                tmp.setDownloadListener((url, ua, cd, mime, len) -> {
                    String host = Uri.parse(url).getHost();
                    String m = mime == null ? "" : mime.toLowerCase();
                    boolean media = m.startsWith("audio/") || m.startsWith("video/") || m.equals("application/octet-stream") || m.equals("binary/octet-stream");
                    boolean bad = (host != null && host.contains("hai8g")) || url.toLowerCase().contains(".apk") || m.contains("android.package");
                    dlog("popup tải " + m + (media && !bad ? "" : " (bỏ)"));
                    if (media && !bad) runOnUiThread(() -> startDownload(url, ua, cd, mime));
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                handler.postDelayed(tmp::destroy, 30000);
                return true;
            }
        });
        // Chèn script ngay đầu mọi tài liệu (trước cả khi trang vẽ) để quảng cáo không kịp chớp lên.
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(webView, loadGetlinkScript(), Collections.singleton("*"));
            }
        } catch (Throwable ignored) { /* lỗi thì dùng cách chèn ở onPageStarted/onPageFinished */ }
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                injectGetlinkOnly(view);
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                reveal(url);
                injectGetlinkOnly(view);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                reveal(url);
                injectGetlinkOnly(view);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                if (scheme != null && !scheme.startsWith("http")) return true; // chặn intent://, market:// ...
                // Ở nguồn YouTube: trang chính không được tự chuyển sang trang khác (quảng cáo). Khung con (iframe) vẫn tự do.
                if (ytMode && request.isForMainFrame()) {
                    String h = String.valueOf(request.getUrl().getHost());
                    if (!h.endsWith("freemp3haven.com")) {
                        dlog("chặn chuyển hướng → " + h);
                        replayTap();
                        return true;
                    }
                }
                return false;
            }
        });
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) ->
                startDownload(url, userAgent, contentDisposition, mimeType));

        // Lưới an toàn phía Android: cứ 0,6 giây chèn lại script (script tự bỏ qua nếu đã cài). Nhờ đó dù lần chèn nào bị lỡ,
        // trang thay đổi nội dung hay load lại thì phần ẩn vẫn được áp lại.
        ticker = new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                injectGetlinkOnly(webView);
                handler.postDelayed(this, 600);
            }
        };
        handler.postDelayed(ticker, 600);

        String url = getIntent().getStringExtra(EXTRA_URL);
        webView.loadUrl(url != null ? url : "https://vuiz.net/getlink/");
    }

    /** Giống extension "Vuiz GetLink Only": ở /getlink chỉ giữ khối .home, ẩn phần còn lại và quảng cáo. */
    private String getlinkScript;

    private String loadGetlinkScript() {
        if (getlinkScript == null) {
            try (java.io.InputStream in = getAssets().open("vuiz-getlink.js")) {
                // Đặt màu chủ đạo của app trước script để trang vuiz dùng chung màu
                getlinkScript = "window.__vzAccent='" + accent + "';"
                        + new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                try (java.io.InputStream in2 = getAssets().open("blob-capture.js")) {
                    getlinkScript += "\n" + new String(in2.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                }
                try (java.io.InputStream in3 = getAssets().open("fmh-clean.js")) {
                    getlinkScript += "\n" + new String(in3.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                }
            } catch (Exception e) {
                return "";
            }
        }
        return getlinkScript;
    }

    /** Dự phòng khi máy không hỗ trợ document-start: chèn lại ở các mốc tải trang (script tự chống cài trùng). */
    private void injectGetlinkOnly(WebView view) {
        view.evaluateJavascript(loadGetlinkScript(), null);
    }

    /** Quảng cáo nuốt cú chạm đầu tiên -> sau khi chặn chuyển hướng, tự chạm lại đúng chỗ đó (tối đa 1 lần / 5 giây để không lặp vô hạn). */
    private void replayTap() {
        long now = System.currentTimeMillis();
        if (lastTapX < 0 || now - lastReplay < 5000) return;
        lastReplay = now;
        final float x = lastTapX, y = lastTapY;
        handler.postDelayed(() -> {
            if (webView == null) return;
            long t = android.os.SystemClock.uptimeMillis();
            android.view.MotionEvent down = android.view.MotionEvent.obtain(t, t, android.view.MotionEvent.ACTION_DOWN, x, y, 0);
            android.view.MotionEvent up = android.view.MotionEvent.obtain(t, t + 60, android.view.MotionEvent.ACTION_UP, x, y, 0);
            webView.dispatchTouchEvent(down);
            webView.dispatchTouchEvent(up);
            down.recycle();
            up.recycle();
            dlog("đã chạm lại tự động");
        }, 400);
    }

    /** Ẩn trang cũ ngay lập tức rồi mới nạp trang mới; trang mới vẽ xong (hoặc quá 6 giây) thì hiện lại -> không thấy trang cũ "đơ" chờ chuyển. */
    private void swapTo(String url) {
        pendingHost = String.valueOf(Uri.parse(url).getHost());
        webView.setVisibility(View.INVISIBLE);
        webView.loadUrl(url);
        handler.postDelayed(() -> { pendingHost = null; reveal(null); }, 6000);
    }

    private String pendingHost = null;

    /** Hiện lại WebView; nếu đang chờ trang đích thì chỉ hiện khi sự kiện đến từ đúng trang đó (sự kiện muộn của trang cũ bị bỏ qua). */
    private void reveal(String url) {
        if (webView == null || webView.getVisibility() == View.VISIBLE) return;
        if (pendingHost != null && url != null) {
            String h = String.valueOf(Uri.parse(url).getHost());
            if (!h.endsWith(pendingHost)) return;
        }
        pendingHost = null;
        webView.setVisibility(View.VISIBLE);
    }

    private void startDownload(String url, String userAgent, String contentDisposition, String mimeType) {
        dlog("download " + mimeType + " " + url.substring(0, Math.min(60, url.length())));
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            Toast.makeText(this, "Trang này tạo file kiểu blob, chưa hỗ trợ tải", Toast.LENGTH_LONG).show();
            return;
        }
        String guessed = URLUtil.guessFileName(url, contentDisposition, mimeType);
        int dot = guessed.lastIndexOf('.');
        final String ext = dot > 0 ? guessed.substring(dot) : "";
        final String guessedBase = dot > 0 ? guessed.substring(0, dot) : guessed;

        // Lấy tên bài hát trên trang (h4.mb-2, bỏ phần badge như ZingMP3) để điền sẵn vào ô tên.
        String js = "(function(){var h=document.querySelector('h4.mb-2');if(!h)return '';"
                + "var c=h.cloneNode(true);c.querySelectorAll('span').forEach(function(x){x.remove();});"
                + "return c.textContent.replace(/\s+/g,' ').trim();})()";
        webView.evaluateJavascript(js, value -> {
            String title = "";
            try { title = new org.json.JSONArray("[" + value + "]").optString(0, ""); } catch (Exception ignored) { }
            title = title.replaceAll("[\\/:*?\"<>|]", "").trim();
            showNameDialog(ext, title.isEmpty() ? guessedBase : title,
                    (name, artist) -> enqueue(url, userAgent, mimeType, name, artist));
        });
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }

    private EditText themedInput(int accentColor, String hint) {
        EditText e = new EditText(this);
        e.setSingleLine(true);
        e.setTextColor(0xFFFFFFFF);
        e.setHintTextColor(0xFF6B7480);
        e.setBackgroundTintList(android.content.res.ColorStateList.valueOf(accentColor));
        if (hint != null) e.setHint(hint);
        return e;
    }

    private TextView themedLabel(String text, int color, float size) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(color);
        t.setTextSize(size);
        return t;
    }

    /** Popup theo giao diện app: nền #080b0e, viền + chữ màu chủ đạo, góc vuông như trang tải. */
    private interface NameCallback { void onChosen(String fileName, String artist); }

    private void showNameDialog(String ext, String base, NameCallback cb) {
        final int accentColor = android.graphics.Color.parseColor(accent);
        final int textColor = 0xFFAEB7C2;
        final int bg = 0xFF080B0E;
        int pad = dp(20);

        final EditText input = themedInput(accentColor, null);
        input.setText(base);
        input.setSelection(base.length());

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, dp(8));
        android.graphics.drawable.GradientDrawable frame = new android.graphics.drawable.GradientDrawable();
        frame.setColor(bg);
        frame.setStroke(dp(1), accentColor);
        box.setBackground(frame);

        TextView title = themedLabel("Đặt tên file", accentColor, 20);
        title.setTypeface(null, android.graphics.Typeface.BOLD);
        box.addView(title);
        TextView msg = themedLabel("Tải về rồi tự đưa lên nghệ sĩ bên dưới và xóa file trên máy (đuôi " + (ext.isEmpty() ? "không có" : ext) + " được giữ nguyên)", textColor, 13);
        msg.setPadding(0, dp(6), 0, dp(10));
        box.addView(msg);
        box.addView(input);

        // Danh sách nghệ sĩ (Other luôn đứng đầu và là mặc định) + ô tạo nghệ sĩ mới (ưu tiên hơn danh sách).
        java.util.List<String> artistNames = new java.util.ArrayList<>();
        artistNames.add(DEFAULT_ARTIST);
        try {
            org.json.JSONArray arr = new org.json.JSONArray(getIntent().getStringExtra(EXTRA_ARTISTS));
            for (int i = 0; i < arr.length(); i++) {
                String n = arr.optString(i, "").trim();
                if (!n.isEmpty() && !artistNames.contains(n)) artistNames.add(n);
            }
        } catch (Exception ignored) { }
        TextView artistLabel = themedLabel("Tải lên nghệ sĩ", accentColor, 12);
        artistLabel.setPadding(0, dp(14), 0, 0);
        box.addView(artistLabel);
        final Spinner artistSpinner = new Spinner(this);
        artistSpinner.setAdapter(new ArrayAdapter<String>(this, android.R.layout.simple_spinner_dropdown_item, artistNames) {
            private View tint(View v) { if (v instanceof TextView) { ((TextView) v).setTextColor(0xFFFFFFFF); v.setBackgroundColor(bg); } return v; }
            @Override public View getView(int p, View c, ViewGroup parent) { return tint(super.getView(p, c, parent)); }
            @Override public View getDropDownView(int p, View c, ViewGroup parent) { return tint(super.getDropDownView(p, c, parent)); }
        });
        artistSpinner.setSelection(0);
        artistSpinner.setBackgroundTintList(android.content.res.ColorStateList.valueOf(accentColor));
        android.graphics.drawable.GradientDrawable popupBg = new android.graphics.drawable.GradientDrawable();
        popupBg.setColor(bg);
        popupBg.setStroke(dp(1), accentColor);
        artistSpinner.setPopupBackgroundDrawable(popupBg);
        box.addView(artistSpinner);
        // Ô nhập nghệ sĩ mới ẩn sẵn; bấm nút "Tạo nghệ sĩ mới" mới hiện ra
        final EditText newArtist = themedInput(accentColor, "Tên nghệ sĩ mới");
        newArtist.setVisibility(View.GONE);
        final TextView newArtistBtn = themedLabel("+ Tạo nghệ sĩ mới", accentColor, 14);
        newArtistBtn.setGravity(android.view.Gravity.CENTER);
        newArtistBtn.setPadding(dp(12), dp(10), dp(12), dp(10));
        android.graphics.drawable.GradientDrawable nbBg = new android.graphics.drawable.GradientDrawable();
        nbBg.setColor(bg);
        nbBg.setStroke(dp(1), accentColor);
        newArtistBtn.setBackground(new android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf((accentColor & 0x00FFFFFF) | 0x55000000), nbBg, null));
        LinearLayout.LayoutParams nbLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nbLp.topMargin = dp(10);
        newArtistBtn.setOnClickListener(v -> {
            newArtistBtn.setVisibility(View.GONE);
            newArtist.setVisibility(View.VISIBLE);
            newArtist.requestFocus();
        });
        box.addView(newArtistBtn, nbLp);
        box.addView(newArtist);

        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setView(box)
                .setPositiveButton("Tải về", (d, w) -> {
                    String typed = input.getText().toString().replaceAll("[\\/:*?\"<>|]", "").trim();
                    if (typed.isEmpty()) typed = base;
                    if (!ext.isEmpty() && typed.toLowerCase().endsWith(ext.toLowerCase())) typed = typed.substring(0, typed.length() - ext.length());
                    String artist = newArtist.getText().toString().replaceAll("[\\/:*?\"<>|]", "").trim();
                    if (artist.isEmpty()) artist = String.valueOf(artistSpinner.getSelectedItem());
                    if (artist.isEmpty() || artist.equals(".") || artist.equals("..")) artist = DEFAULT_ARTIST;
                    cb.onChosen(typed + ext, artist);
                })
                .setNegativeButton("Hủy", null)
                .create();
        dialog.setOnShowListener(d -> {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(accentColor);
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(textColor);
        });
        if (dialog.getWindow() != null) dialog.getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(bg));
        dialog.show();
    }

    /** Nhận file blob: do trang tải tạo (từ mọi khung), gom vào file tạm rồi hỏi tên/nghệ sĩ và lưu vào autodownload/<nghệ sĩ>/. */
    private class BlobBridge {
        private final java.util.Map<String, File> temps = new java.util.HashMap<>();
        private final java.util.Map<String, String[]> metas = new java.util.HashMap<>();

        @android.webkit.JavascriptInterface
        public void log(String msg) { dlog(msg); }

        @android.webkit.JavascriptInterface
        public synchronized void begin(String id, String name, String mime) {
            try {
                File f = File.createTempFile("blob", ".tmp", getCacheDir());
                temps.put(id, f);
                metas.put(id, new String[] { name, mime });
            } catch (Exception ignored) { }
        }

        @android.webkit.JavascriptInterface
        public synchronized void chunk(String id, String b64) {
            File f = temps.get(id);
            if (f == null) return;
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(f, true)) {
                out.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT));
            } catch (Exception ignored) { }
        }

        @android.webkit.JavascriptInterface
        public void end(String id) {
            final File f;
            final String[] meta;
            synchronized (this) { f = temps.remove(id); meta = metas.remove(id); }
            if (f == null || meta == null) return;
            dlog("blob xong " + f.length() + "B " + meta[0]);
            String raw = meta[0].replaceAll("[\\\\/:*?\"<>|]", "").trim();
            int dot = raw.lastIndexOf('.');
            final String ext = dot > 0 ? raw.substring(dot) : ".mp3";
            final String base = dot > 0 ? raw.substring(0, dot) : raw;
            runOnUiThread(() -> showNameDialog(ext, base.isEmpty() ? "bai-hat" : base,
                    (name, artist) -> new Thread(() -> saveBlobFile(f, meta[1], name, artist)).start()));
        }
    }

    private void toast(String msg) { runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show()); }

    /** Ghi file tạm vào Download/nhaccuatrung/autodownload/<nghệ sĩ>/<tên> (MediaStore từ Android 10, ghi thẳng ở bản cũ). */
    private void saveBlobFile(File src, String mime, String name, String artist) {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues cv = new android.content.ContentValues();
                cv.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime == null || mime.isEmpty() ? "audio/mpeg" : mime);
                cv.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/" + folderName(this) + "/" + AUTO_FOLDER + "/" + artist);
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new java.io.IOException("không tạo được file");
                try (java.io.OutputStream out = getContentResolver().openOutputStream(uri);
                     java.io.InputStream in = new java.io.FileInputStream(src)) { copy(in, out); }
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), folderName(this) + "/" + AUTO_FOLDER + "/" + artist);
                dir.mkdirs();
                try (java.io.OutputStream out = new java.io.FileOutputStream(new File(dir, name));
                     java.io.InputStream in = new java.io.FileInputStream(src)) { copy(in, out); }
            }
            toast("Đã tải: " + name);
        } catch (Exception e) {
            toast("Không lưu được: " + e.getMessage());
        } finally {
            src.delete();
        }
    }

    private static void copy(java.io.InputStream in, java.io.OutputStream out) throws java.io.IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private void enqueue(String url, String userAgent, String mimeType, String name, String artist) {
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setMimeType(mimeType);
            req.addRequestHeader("User-Agent", userAgent);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) req.addRequestHeader("Cookie", cookie);
            req.addRequestHeader("Referer", webView != null && webView.getUrl() != null ? webView.getUrl() : url);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setTitle(name);
            // Bài tải bằng app nằm trong nhaccuatrung/autodownload/<nghệ sĩ>/ để app tự xử lý ngầm; .nomedia giấu khỏi app nhạc/thư viện.
            File autoDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), folderName(this) + "/" + AUTO_FOLDER);
            File artistDir = new File(autoDir, artist);
            artistDir.mkdirs();
            try { new File(autoDir, ".nomedia").createNewFile(); } catch (Exception ignored) { }
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, folderName(this) + "/" + AUTO_FOLDER + "/" + artist + "/" + name);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(req);
            Toast.makeText(this, "Đang tải: " + name, Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "Không tải được: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webView != null) { webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
