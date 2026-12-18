package kr.gagyebu.app;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** 웹 화면(app.js)이 window.GagyebuNative 로 부르는 것들 */
public class Bridge {
    private final MainActivity a;

    Bridge(MainActivity a) { this.a = a; }

    @JavascriptInterface public String pull() { return Store.pull(a); }

    @JavascriptInterface public void ack(double maxId) { Store.ack(a, (long) maxId); }

    @JavascriptInterface public void setConfig(String json) { Store.setConfig(a, json); }

    @JavascriptInterface public String version() {
        try { return a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionName; }
        catch (Exception e) { return "?"; }
    }

    @JavascriptInterface public boolean listenerEnabled() {
        String s = Settings.Secure.getString(a.getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(new ComponentName(a, Listener.class).flattenToString());
    }

    @JavascriptInterface public void openListenerSettings() {
        a.runOnUiThread(() -> {
            Intent i;
            if (Build.VERSION.SDK_INT >= 30) {
                i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, new ComponentName(a, Listener.class).flattenToString());
                try { a.startActivity(i); return; } catch (Exception ignored) { }
            }
            try { a.startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); } catch (Exception ignored) { }
        });
    }

    @JavascriptInterface public boolean batteryOk() {
        PowerManager pm = (PowerManager) a.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(a.getPackageName());
    }

    @JavascriptInterface public void openBattery() {
        a.runOnUiThread(() -> {
            try {
                a.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + a.getPackageName())));
            } catch (Exception e) {
                try { a.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) { }
            }
        });
    }

    @JavascriptInterface public boolean notifAllowed() {
        NotificationManager nm = (NotificationManager) a.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    @JavascriptInterface public void requestNotif() {
        a.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 33) a.askNotif();
            else {
                try {
                    a.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, a.getPackageName()));
                } catch (Exception ignored) { }
            }
        });
    }

    @JavascriptInterface public void testNotify() {
        Listener.show(a, 99999, "💳 시험 알림", "카드를 쓰면 이렇게 금액과 이번 결제기간 카드값이 와요");
    }

    /** 하루 한 번 다운로드 폴더의 '가계부_자동백업.json'을 새로 쓴다 (앱을 지웠다 깔아도 백업 불러오기로 되살림) */
    @JavascriptInterface public String autoBackup(String json) {
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        android.content.SharedPreferences sp = a.getSharedPreferences("app", Context.MODE_PRIVATE);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                String saved = sp.getString("backupUri", null);
                if (saved != null) {
                    try (OutputStream out = a.getContentResolver().openOutputStream(Uri.parse(saved), "wt")) {
                        if (out != null) { out.write(b); return "ok"; }
                    } catch (Exception ignored) { }
                }
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, "가계부_자동백업.json");
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri u = a.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return "fail";
                try (OutputStream out = a.getContentResolver().openOutputStream(u)) { out.write(b); }
                sp.edit().putString("backupUri", u.toString()).apply();
                return "ok";
            }
            File f = new File(a.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "가계부_자동백업.json");
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(b); }
            return "ok";
        } catch (Exception e) { return "fail"; }
    }

    /** 백업·CSV를 다운로드 폴더에 저장 */
    @JavascriptInterface public String saveFile(String name, String text, String mime) {
        byte[] b = text.getBytes(StandardCharsets.UTF_8);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri u = a.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return "저장하지 못했어요";
                try (OutputStream out = a.getContentResolver().openOutputStream(u)) { out.write(b); }
                return "다운로드 폴더에 저장했어요: " + name;
            }
            File dir = a.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            File f = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(b); }
            return "저장했어요: " + f.getPath();
        } catch (Exception e) {
            return "저장하지 못했어요: " + e.getMessage();
        }
    }
}
