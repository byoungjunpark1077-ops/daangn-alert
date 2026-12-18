package kr.gagyebu.app;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** 알림을 웹 화면이 가져갈 때까지 모아 두는 곳 (이 휴대폰 안의 파일 하나). */
final class Store {
    private Store() {}

    private static JSONObject cache;

    private static File file(Context c) { return new File(c.getFilesDir(), "store.json"); }

    private static JSONObject load(Context c) {
        if (cache != null) return cache;
        JSONObject o = null;
        File f = file(c);
        if (f.exists()) {
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] b = new byte[(int) f.length()];
                int n = 0;
                while (n < b.length) { int r = in.read(b, n, b.length - n); if (r < 0) break; n += r; }
                o = new JSONObject(new String(b, 0, n, StandardCharsets.UTF_8));
            } catch (Exception ignored) { }
        }
        if (o == null) o = new JSONObject();
        try {
            if (!o.has("nextId")) o.put("nextId", 1);
            if (!o.has("items")) o.put("items", new JSONArray());
            if (!o.has("pending")) o.put("pending", new JSONArray());
            if (!o.has("recent")) o.put("recent", new JSONArray());
            if (!o.has("config")) o.put("config", new JSONObject());
        } catch (Exception ignored) { }
        cache = o;
        return o;
    }

    private static void save(Context c) {
        File f = file(c), tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(cache.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (Exception e) { return; }
        tmp.renameTo(f);
    }

    /** 새 알림을 넣는다. 같은 알림이 10분 안에 또 오면(알림 갱신) -1. */
    static synchronized long add(Context c, long time, String sender, String text) {
        try {
            JSONObject o = load(c);
            String key = sender + "\u0001" + text;
            JSONArray recent = o.getJSONArray("recent"), keep = new JSONArray();
            for (int i = 0; i < recent.length(); i++) {
                JSONObject r = recent.getJSONObject(i);
                if (time - r.getLong("t") > 10 * 60 * 1000L) continue;
                if (r.getString("k").equals(key)) return -1;
                keep.put(r);
            }
            keep.put(new JSONObject().put("k", key).put("t", time));
            o.put("recent", keep);
            long id = o.getLong("nextId");
            o.put("nextId", id + 1);
            JSONArray items = o.getJSONArray("items");
            items.put(new JSONObject().put("id", id).put("time", time).put("sender", sender).put("text", text));
            // 앱을 오래 안 열어도 너무 커지지 않게
            while (items.length() > 2000) items.remove(0);
            save(c);
            return id;
        } catch (Exception e) { return -1; }
    }

    static synchronized String pull(Context c) {
        return load(c).optJSONArray("items").toString();
    }

    static synchronized void ack(Context c, long maxId) {
        try {
            JSONObject o = load(c);
            o.put("items", without(o.getJSONArray("items"), maxId));
            o.put("pending", without(o.getJSONArray("pending"), maxId));
            save(c);
        } catch (Exception ignored) { }
    }

    private static JSONArray without(JSONArray a, long maxId) throws Exception {
        JSONArray k = new JSONArray();
        for (int i = 0; i < a.length(); i++) if (a.getJSONObject(i).getLong("id") > maxId) k.put(a.getJSONObject(i));
        return k;
    }

    static synchronized JSONObject config(Context c) { return load(c).optJSONObject("config"); }

    static synchronized void setConfig(Context c, String json) {
        try { load(c).put("config", new JSONObject(json)); save(c); } catch (Exception ignored) { }
    }

    /** 웹 화면이 아직 안 가져간 카드 결제 (알림의 누적 계산용) */
    static synchronized JSONArray pending(Context c) { return load(c).optJSONArray("pending"); }

    static synchronized void addPending(Context c, long id, long amount, long time, boolean counts) {
        try {
            load(c).getJSONArray("pending").put(new JSONObject().put("id", id).put("amount", amount).put("time", time).put("counts", counts));
            save(c);
        } catch (Exception ignored) { }
    }
}
