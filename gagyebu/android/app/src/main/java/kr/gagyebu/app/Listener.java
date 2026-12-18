package kr.gagyebu.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.util.Calendar;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 은행·카드·페이 앱과 문자 앱의 알림 중 돈 이야기만 골라 모아 둔다. */
public class Listener extends NotificationListenerService {
    private static final Pattern AMOUNT = Pattern.compile("(\\d[\\d,]*)\\s*원");
    private static final Pattern FOREIGN = Pattern.compile("(USD|JPY|EUR|CNY|GBP|달러|엔)\\s*[\\d,.]+|[\\d,.]+\\s*(USD|JPY|EUR|CNY|GBP|달러|엔)");
    private static final Pattern MONEY_WORD = Pattern.compile("승인|결제|입금|출금|이체|충전|취소|잔액|사용|캐시백|환급|지급|송금|받았|보냈|누적|할부|일시불");
    private static final Pattern PAY = Pattern.compile("승인|결제");
    private static final Pattern NOT_PAY = Pattern.compile("취소|입금|출금|충전|거절|실패|잔액");

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try { handle(sbn); } catch (Throwable ignored) { }
    }

    private void handle(StatusBarNotification sbn) {
        String pkg = sbn.getPackageName();
        if (pkg.equals(getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;
        Bundle ex = n.extras;
        if (ex == null) return;
        String title = str(ex.getCharSequence(Notification.EXTRA_TITLE));
        String body = str(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
        if (body.isEmpty()) body = str(ex.getCharSequence(Notification.EXTRA_TEXT));
        Parcelable[] msgs = ex.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (msgs != null && msgs.length > 0 && msgs[msgs.length - 1] instanceof Bundle) {
            String last = str(((Bundle) msgs[msgs.length - 1]).getCharSequence("text"));
            if (!last.isEmpty()) body = last;
        }
        CharSequence[] lines = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (body.isEmpty() && lines != null) {
            StringBuilder b = new StringBuilder();
            for (CharSequence l : lines) b.append(l).append('\n');
            body = b.toString().trim();
        }
        String full = (title.isEmpty() || body.startsWith(title) ? body : title + "\n" + body).trim();
        if (full.isEmpty()) return;
        if (!(AMOUNT.matcher(full).find() || FOREIGN.matcher(full).find())) return;
        if (!MONEY_WORD.matcher(full).find()) return;

        String label = appLabel(pkg);
        boolean sms = pkg.contains("messaging") || pkg.contains("mms") || pkg.contains("sms");
        String sender = sms && !title.isEmpty() ? title : label;
        long time = sbn.getPostTime();
        long id = Store.add(this, time, sender, full);
        if (id < 0) return;
        maybeNotify(this, id, time, sender, full);
        MainActivity.poke();
    }

    private String appLabel(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return String.valueOf(pm.getApplicationLabel(ai));
        } catch (Exception e) { return pkg; }
    }

    private static String str(CharSequence s) { return s == null ? "" : s.toString().trim(); }

    // ---------- 카드 결제 알림: "💳 신한카드 15,100원 / 이번 결제기간 카드값 약 120,600원" ----------
    static void maybeNotify(Context c, long id, long time, String sender, String text) {
        JSONObject cfg = Store.config(c);
        if (cfg == null || !cfg.optBoolean("push")) return;
        String all = sender + " " + text;
        if (!PAY.matcher(text).find() || NOT_PAY.matcher(text).find() || !all.contains("카드")) return;
        Matcher m = AMOUNT.matcher(text);
        if (!m.find()) return;
        long amt;
        try { amt = Long.parseLong(m.group(1).replace(",", "")); } catch (Exception e) { return; }
        if (amt <= 0) return;
        boolean counts = !all.contains("체크");
        long cs = cycleStart(cfg.optInt("cycleDay", 1));
        long base = cfg.optLong("cycleStart") >= cs ? cfg.optLong("total") : 0;
        long sum = 0;
        JSONArray p = Store.pending(c);
        for (int i = 0; i < p.length(); i++) {
            JSONObject x = p.optJSONObject(i);
            if (x == null) continue;
            // 같은 결제가 페이 앱과 카드 앱에서 같이 오면 한 번만
            if (x.optLong("amount") == amt && Math.abs(x.optLong("time") - time) < 3 * 60 * 1000L) return;
            if (x.optBoolean("counts") && x.optLong("time") >= cs) sum += x.optLong("amount");
        }
        Store.addPending(c, id, amt, time, counts);
        if (counts) sum += amt;
        NumberFormat nf = NumberFormat.getInstance(Locale.KOREA);
        String name = sender.length() > 12 ? sender.substring(0, 12) : sender;
        show(c, (int) (id % 100000), "💳 " + name + " " + nf.format(amt) + "원",
            "이번 결제기간 카드값 약 " + nf.format(base + sum) + "원");
    }

    static long cycleStart(int day) {
        day = Math.max(1, Math.min(28, day));
        Calendar cal = Calendar.getInstance();
        int y = cal.get(Calendar.YEAR), mo = cal.get(Calendar.MONTH);
        if (cal.get(Calendar.DAY_OF_MONTH) < day) { mo--; if (mo < 0) { mo = 11; y--; } }
        cal.clear();
        cal.set(y, mo, day, 0, 0, 0);
        return cal.getTimeInMillis();
    }

    static void show(Context c, int nid, String title, String text) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel("card", "카드 결제 알림", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, "card")
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build();
        nm.notify(nid, n);
    }
}
