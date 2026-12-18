package kr.gagyebu.app;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.lang.ref.WeakReference;

/** 가계부 웹 화면을 앱 안에서 연다. 화면 고침은 사이트에 올리면 앱을 다시 안 깔아도 바로 바뀐다. */
public class MainActivity extends Activity {
    static final String HOST = "byoungjunpark1077-ops.github.io";
    static final String PATH = "/daangn-alert/gagyebu/web/";
    static final String URL = "https://" + HOST + PATH;
    private static final int PICK = 1, PERM = 2;

    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    WebView web;
    private ValueCallback<Uri[]> fileCb;
    private boolean resumed;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(Color.parseColor("#F6F7F5"));
        getWindow().setNavigationBarColor(Color.parseColor("#F6F7F5"));
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setTextZoom(100);
        web.setBackgroundColor(Color.parseColor("#F6F7F5"));
        web.addJavascriptInterface(new Bridge(this), "GagyebuNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith(PATH)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                boolean images = true;
                for (String t : p.getAcceptTypes()) if (t == null || !t.startsWith("image/")) images = false;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(images ? "image/*" : "*/*");
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, null), PICK); }
                catch (Exception e) { fileCb = null; return false; }
                return true;
            }
        });
        setContentView(web);
        if (saved == null || web.restoreState(saved) == null) web.loadUrl(URL);

        if (Build.VERSION.SDK_INT >= 24) {
            try { NotificationListenerService.requestRebind(new ComponentName(this, Listener.class)); } catch (Exception ignored) { }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req != PICK) { super.onActivityResult(req, res, data); return; }
        if (fileCb == null) return;
        Uri[] r = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                r = new Uri[n];
                for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                r = new Uri[]{data.getData()};
            }
        }
        fileCb.onReceiveValue(r);
        fileCb = null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        current = new WeakReference<>(this);
        web.evaluateJavascript("window.gagyebuPull&&gagyebuPull();window.dispatchEvent(new Event('focus'));", null);
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    /** 알림이 새로 들어왔을 때 화면이 열려 있으면 바로 넣는다. */
    static void poke() {
        MainActivity a = current.get();
        if (a == null || !a.resumed) return;
        a.runOnUiThread(() -> a.web.evaluateJavascript("window.gagyebuPull&&gagyebuPull()", null));
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.gagyebuBack?gagyebuBack():false", v -> {
            if (!"true".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    void askNotif() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERM);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        if (req == PERM) web.evaluateJavascript("window.dispatchEvent(new Event('focus'))", null);
    }
}
