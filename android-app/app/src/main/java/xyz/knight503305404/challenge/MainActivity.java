package xyz.knight503305404.challenge;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends Activity {
    private static final String BASE_URL = "https://challenge.faresfares.org";
    private static final int FILE_CHOOSER_REQ = 1001;

    private FrameLayout rootLayout;
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private String pendingOAuthJs = null;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        boolean systemNight = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        String initialBg = systemNight ? "#09090b" : "#f4f4f6";

        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1002);
            }
        }

        Intent svc = new Intent(this, KeepAliveService.class);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(svc);
        else startService(svc);

        rootLayout = new FrameLayout(this);
        rootLayout.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        rootLayout.addView(webView);
        setContentView(rootLayout);

        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
            rootLayout.requestApplyInsets();
        }

        applySystemBars(initialBg, systemNight);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();

                if (url.startsWith(BASE_URL + "/api/auth/oauth/")) {
                    String sep = url.contains("?") ? "&" : "?";
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url + sep + "app=1")));
                    return true;
                }

                String host = uri.getHost();
        if ("challenge.faresfares.org".equals(host) || "challenge.503305404.xyz".equals(host)) {
                    return false;
                }

                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (pendingOAuthJs != null && url.startsWith(BASE_URL)) {
                    String js = pendingOAuthJs;
                    pendingOAuthJs = null;
                    view.evaluateJavascript(js, null);
                }
                String blobHook = "(function(){" +
                        "if(window.__androidBlobHook)return;window.__androidBlobHook=true;" +
                        "document.addEventListener('click',function(e){" +
                        "var a=e.target&&e.target.closest('a[download]');" +
                        "if(!a||!a.href)return;" +
                        "if(a.href.indexOf('blob:')===0||a.href.indexOf('data:')===0){" +
                        "e.preventDefault();" +
                        "var fn=a.getAttribute('download')||'export.json';" +
                        "fetch(a.href).then(function(r){return r.blob();}).then(function(b){" +
                        "var fr=new FileReader();fr.onloadend=function(){AndroidBridge.saveBase64File(fr.result,fn,b.type||'application/octet-stream');};fr.readAsDataURL(b);" +
                        "});" +
                        "}" +
                        "},true);" +
                        "})();";
                view.evaluateJavascript(blobHook, null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER_REQ);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        if (!handleOAuthIntent(getIntent())) {
            webView.loadUrl(BASE_URL);
        }
    }

    @SuppressWarnings("deprecation")
    private void applySystemBars(String hexColor, boolean isDark) {
        try {
            int color = Color.parseColor(hexColor);
            Window window = getWindow();
            if (window == null) return;

            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
            window.setBackgroundDrawable(new ColorDrawable(color));
            window.getDecorView().setBackgroundColor(color);
            if (rootLayout != null) rootLayout.setBackgroundColor(color);
            if (webView != null) webView.setBackgroundColor(color);

            if (Build.VERSION.SDK_INT >= 29) {
                window.setStatusBarContrastEnforced(false);
                window.setNavigationBarContrastEnforced(false);
            }

            if (Build.VERSION.SDK_INT >= 30) {
                window.setDecorFitsSystemWindows(false);
                window.setStatusBarColor(Color.TRANSPARENT);
                window.setNavigationBarColor(Color.TRANSPARENT);
                WindowInsetsController insetsController = window.getInsetsController();
                if (insetsController != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    insetsController.setSystemBarsAppearance(isDark ? 0 : mask, mask);
                }
            } else {
                window.setStatusBarColor(color);
                window.setNavigationBarColor(color);
                View decor = window.getDecorView();
                int flags = decor.getSystemUiVisibility();
                if (isDark) {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= 26) {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                } else {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= 26) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                }
                decor.setSystemUiVisibility(flags);
            }
        } catch (Exception ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleOAuthIntent(intent);
    }

    private boolean handleOAuthIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return false;
        Uri data = intent.getData();
        if (!"challengesapp".equals(data.getScheme()) || !"auth".equals(data.getHost())) return false;

        String token = data.getQueryParameter("token");
        String role = data.getQueryParameter("role");
        String name = data.getQueryParameter("name");
        String dest = data.getQueryParameter("dest");
        if (dest == null || dest.isEmpty()) dest = "student".equals(role) ? "/student" : "/challenges";

        if (token != null) {
            StringBuilder sb = new StringBuilder();
            sb.append("localStorage.setItem('authToken',").append(JSONObject.quote(token)).append(");");
            sb.append("localStorage.setItem('hasLoggedInBefore','true');");
            if (role != null) sb.append("localStorage.setItem('lastRole',").append(JSONObject.quote(role)).append(");");
            if ("student".equals(role)) {
                sb.append("localStorage.setItem('studentAuthMode','account');");
                if (name != null) sb.append("localStorage.setItem('studentName',").append(JSONObject.quote(name)).append(");");
            }
            sb.append("window.location.replace(").append(JSONObject.quote(BASE_URL + dest)).append(");");
            pendingOAuthJs = sb.toString();
            webView.loadUrl(BASE_URL);
            return true;
        }
        return false;
    }

    @Override
    protected void onActivityResult(int reqCode, int resCode, Intent data) {
        super.onActivityResult(reqCode, resCode, data);
        if (reqCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] res = WebChromeClient.FileChooserParams.parseResult(resCode, data);
            filePathCallback.onReceiveValue(res);
            filePathCallback = null;
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        stopService(new Intent(this, KeepAliveService.class));
        super.onDestroy();
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void setMaterialYouEnabled(boolean enabled) {
            if (Build.VERSION.SDK_INT < 31) return;
            runOnUiThread(() -> {
                try {
                    PackageManager pm = getPackageManager();
                    String pkg = getPackageName();
                    ComponentName defaultAlias = new ComponentName(pkg, pkg + ".MainActivityDefault");
                    ComponentName myAlias = new ComponentName(pkg, pkg + ".MainActivityMaterialYou");

                    int defState = pm.getComponentEnabledSetting(defaultAlias);
                    int myState = pm.getComponentEnabledSetting(myAlias);
                    boolean currentlyMy = (myState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
                            && (defState == PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
                    if (currentlyMy == enabled) return;

                    ComponentName toEnable = enabled ? myAlias : defaultAlias;
                    ComponentName toDisable = enabled ? defaultAlias : myAlias;

                    pm.setComponentEnabledSetting(
                            toEnable,
                            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                            PackageManager.DONT_KILL_APP
                    );
                    pm.setComponentEnabledSetting(
                            toDisable,
                            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                            PackageManager.DONT_KILL_APP
                    );
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public boolean isMaterialYouSupported() {
            return Build.VERSION.SDK_INT >= 31;
        }

        @JavascriptInterface
        public String getMaterialYouColors(boolean isDark) {
            if (Build.VERSION.SDK_INT < 31) return "{}";
            try {
                JSONObject json = new JSONObject();
                int accent = getColor(isDark ? android.R.color.system_accent1_200 : android.R.color.system_accent1_600);
                int accentHover = getColor(isDark ? android.R.color.system_accent1_300 : android.R.color.system_accent1_700);
                int bg = getColor(isDark ? android.R.color.system_neutral1_900 : android.R.color.system_neutral1_50);
                int surface = getColor(isDark ? android.R.color.system_neutral1_800 : android.R.color.system_neutral1_100);
                int surface2 = getColor(isDark ? android.R.color.system_neutral2_800 : android.R.color.system_neutral2_50);
                int border = getColor(isDark ? android.R.color.system_neutral2_700 : android.R.color.system_neutral2_200);

                json.put("accent", String.format("#%06X", (0xFFFFFF & accent)));
                json.put("accentHover", String.format("#%06X", (0xFFFFFF & accentHover)));
                json.put("bg", String.format("#%06X", (0xFFFFFF & bg)));
                json.put("surface", String.format("#%06X", (0xFFFFFF & surface)));
                json.put("surface2", String.format("#%06X", (0xFFFFFF & surface2)));
                json.put("border", String.format("#%06X", (0xFFFFFF & border)));
                return json.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setSystemBarsColor(String hexColor, boolean isDark) {
            runOnUiThread(() -> applySystemBars(hexColor, isDark));
        }

        @JavascriptInterface
        public void saveBase64File(String dataUrl, String filename, String mimeType) {
            try {
                int comma = dataUrl.indexOf(',');
                String b64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                String safeName = (filename == null || filename.trim().isEmpty()) ? "download.bin" : filename.replaceAll("[^a-zA-Z0-9._-]", "_");

                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    cv.put(MediaStore.Downloads.MIME_TYPE, mimeType != null ? mimeType : "application/octet-stream");
                    cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri != null) {
                        try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                            if (os != null) os.write(bytes);
                        }
                    }
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(new File(dir, safeName))) {
                        fos.write(bytes);
                    }
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Saved to Downloads/" + safeName, Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Download failed", Toast.LENGTH_SHORT).show());
            }
        }
    }
}
