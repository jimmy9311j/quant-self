package com.quant.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public class MainActivity extends Activity {
    private static final String VERSION = "2.10.0";
    private WebView web;
    private long lastCpuTicks = -1;
    private long lastCpuAtMs = -1;
    private final ExecutorService bg = Executors.newFixedThreadPool(8);
    private final ExecutorService batchPool = Executors.newFixedThreadPool(6);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#0B0E13"));
        w.setNavigationBarColor(Color.parseColor("#11161F"));

        WebView.setWebContentsDebuggingEnabled(true); // 自用包：允许 USB 调试（chrome://inspect），不改动网络与安全行为
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0B0E13"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " QuantSelfUse/" + VERSION);
        web.addJavascriptInterface(new Bridge(), "Q");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true; // 不跳出 App
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.onAndroidBack && window.onAndroidBack()) ? '1' : '0'", value -> {
            if (value == null || !value.contains("1")) finish();
        });
    }

    private class Bridge {
        @JavascriptInterface
        public String httpGet(String url) {
            return request("GET", url, null, null, 0);
        }

        @JavascriptInterface
        public String httpPost(String url, String headersJson, String body) {
            return request("POST", url, headersJson, body, 0);
        }

        /** 带超时的 POST：连接超时不超过 timeoutMs，读取超时 = timeoutMs（AI 调用超时由 Java 侧强制） */
        @JavascriptInterface
        public String httpPostTimeout(String url, String headersJson, String body, int timeoutMs) {
            return request("POST", url, headersJson, body, timeoutMs);
        }

        /** 并发批量 GET：urlsJson 为 URL 数组，返回与之一一对应的响应数组（失败为 null）。用于全市场分页拉取。 */
        @JavascriptInterface
        public String httpGetBatch(String urlsJson) {
            try {
                JSONArray arr = new JSONArray(urlsJson);
                int n = arr.length();
                final String[] out = new String[n];
                List<Future<?>> fs = new ArrayList<>();
                for (int i = 0; i < n; i++) {
                    final int idx = i;
                    final String url = arr.getString(i);
                    fs.add(batchPool.submit(() -> {
                        String r = request("GET", url, null, null, 0);
                        out[idx] = (r != null && r.startsWith("{\"__err\"")) ? null : r;
                    }));
                }
                for (Future<?> f : fs) {
                    try { f.get(); } catch (Exception ignore) { }
                }
                JSONArray res = new JSONArray();
                for (String s : out) res.put(s == null ? JSONObject.NULL : s);
                return res.toString();
            } catch (Exception e) {
                return "[]";
            }
        }

        /** 异步网络桥接：后台线程执行请求，完成后回调 window.__qBridgeCb(cbId, body)，不阻塞界面主线程 */
        private void asyncReply(final String cbId, final String body) {
            final String js = "window.__qBridgeCb && window.__qBridgeCb(" + JSONObject.quote(cbId) + "," + JSONObject.quote(body == null ? "" : body) + ")";
            runOnUiThread(() -> web.evaluateJavascript(js, null));
        }

        @JavascriptInterface
        public void httpGetAsync(final String url, final String cbId) {
            bg.execute(() -> {
                String r;
                try { r = request("GET", url, null, null, 0); }
                catch (Throwable e) { r = "{\"__err\":" + JSONObject.quote(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "}"; }
                asyncReply(cbId, r);
            });
        }

        @JavascriptInterface
        public void httpGetBatchAsync(final String urlsJson, final String cbId) {
            bg.execute(() -> asyncReply(cbId, httpGetBatch(urlsJson)));
        }

        @JavascriptInterface
        public void httpPostAsync(final String url, final String headersJson, final String body, final int timeoutMs, final String cbId) {
            bg.execute(() -> asyncReply(cbId, request("POST", url, headersJson, body, timeoutMs)));
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        /** 用系统浏览器打开链接（版本更新下载 APK） */
        @JavascriptInterface
        public void openUrl(String url) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignore) { }
        }

        /** 流式 POST（SSE）：模型每吐一段文本就回调 window.__aiDelta(txt)，结束调 window.__aiDone()，出错调 window.__aiError(msg) */
        @JavascriptInterface
        public void httpPostStream(final String url, final String headersJson, final String body) {
            new Thread(() -> {
                HttpURLConnection c = null;
                try {
                    URL u = new URL(url);
                    c = (HttpURLConnection) u.openConnection();
                    c.setRequestMethod("POST");
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(180000);
                    c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
                    c.setRequestProperty("Accept", "text/event-stream");
                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject h = new JSONObject(headersJson);
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                    }
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    byte[] bs = body.getBytes("UTF-8");
                    c.setFixedLengthStreamingMode(bs.length);
                    OutputStream os = c.getOutputStream();
                    os.write(bs); os.flush(); os.close();
                    int code = c.getResponseCode();
                    InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
                    if (is == null) { callJs("__aiError", "HTTP " + code); return; }
                    BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
                    String line;
                    StringBuilder errBody = new StringBuilder();
                    while ((line = br.readLine()) != null) {
                        if (line.startsWith("data:")) {
                            String data = line.substring(5).trim();
                            if (data.equals("[DONE]")) break;
                            try {
                                JSONObject j = new JSONObject(data);
                                JSONObject er = j.optJSONObject("error");
                                if (er != null) { callJs("__aiError", er.optString("message", "模型返回错误")); return; }
                                JSONArray ch = j.optJSONArray("choices");
                                if (ch != null && ch.length() > 0) {
                                    JSONObject d = ch.getJSONObject(0).optJSONObject("delta");
                                    if (d != null && d.has("content") && !d.isNull("content")) callJs("__aiDelta", d.optString("content"));
                                }
                            } catch (Exception parse) { /* 非 JSON 行忽略 */ }
                        } else if (code >= 400 && errBody.length() < 600) {
                            errBody.append(line);
                        }
                    }
                    br.close();
                    if (code >= 400) {
                        String eb = errBody.toString().replaceAll("\\s+", " ").trim();
                        callJs("__aiError", "HTTP " + code + (eb.isEmpty() ? "" : " " + eb.substring(0, Math.min(200, eb.length()))));
                    } else {
                        callJs("__aiDone", "");
                    }
                } catch (Exception e) {
                    String m = e.getMessage();
                    callJs("__aiError", m == null ? e.getClass().getSimpleName() : m);
                } finally {
                    if (c != null) c.disconnect();
                }
            }).start();
        }

        private void callJs(String fn, String arg) {
            final String js = "window." + fn + " && window." + fn + "(" + JSONObject.quote(arg == null ? "" : arg) + ")";
            runOnUiThread(() -> web.evaluateJavascript(js, null));
        }

        @JavascriptInterface
        public String version() {
            return VERSION;
        }

        /** 稳定性采样：返回本进程内存（KB）与两次调用区间 CPU 占用（%，首次调用不含 cpuPct） */
        @JavascriptInterface
        public String stats() {
            long memKB = 0;
            try {
                Runtime rt = Runtime.getRuntime();
                memKB = (rt.totalMemory() - rt.freeMemory()) / 1024;
            } catch (Exception ignore) { }
            double cpuPct = -1;
            try {
                BufferedReader br = new BufferedReader(new java.io.FileReader("/proc/self/stat"));
                String line = br.readLine();
                br.close();
                if (line != null) {
                    int rp = line.lastIndexOf(')');
                    String[] parts = line.substring(rp + 2).trim().split("\\s+");
                    // 字段 3 为 state，则 utime(字段14)=parts[11]，stime(字段15)=parts[12]；单位为 USER_HZ(通常 100)
                    long ticks = Long.parseLong(parts[11]) + Long.parseLong(parts[12]);
                    long nowMs = android.os.SystemClock.elapsedRealtime();
                    if (lastCpuTicks >= 0 && nowMs > lastCpuAtMs) {
                        long dt = nowMs - lastCpuAtMs;
                        long dTicks = ticks - lastCpuTicks;
                        double cpuMs = dTicks * 10.0;
                        cpuPct = Math.max(0, Math.min(100, cpuMs * 100.0 / dt));
                    }
                    lastCpuTicks = ticks;
                    lastCpuAtMs = nowMs;
                }
            } catch (Exception ignore) { }
            try {
                JSONObject o = new JSONObject();
                o.put("memKB", memKB);
                if (cpuPct >= 0) o.put("cpuPct", Math.round(cpuPct * 10) / 10.0);
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
    }

    private String request(String method, String url, String headersJson, String body, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            URL u = new URL(url);
            c = (HttpURLConnection) u.openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(timeoutMs > 0 ? Math.min(15000, timeoutMs) : 15000);
            c.setReadTimeout(timeoutMs > 0 ? timeoutMs : 40000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
            c.setRequestProperty("Accept", "*/*");
            if (headersJson != null && !headersJson.isEmpty()) {
                JSONObject h = new JSONObject(headersJson);
                Iterator<String> it = h.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    c.setRequestProperty(k, h.getString(k));
                }
            }
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] bs = body.getBytes("UTF-8");
                c.setFixedLengthStreamingMode(bs.length);
                OutputStream os = c.getOutputStream();
                os.write(bs);
                os.flush();
                os.close();
            }
            int code = c.getResponseCode();
            InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            if (is != null) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
                is.close();
            }
            String text = new String(bo.toByteArray(), "UTF-8");
            if (code >= 400) {
                String snip = text.length() > 300 ? text.substring(0, 300) : text;
                return "{\"__err\":\"HTTP " + code + "\",\"__body\":" + JSONObject.quote(snip) + "}";
            }
            return text;
        } catch (Exception e) {
            String m = e.getMessage();
            return "{\"__err\":" + JSONObject.quote(m == null ? e.getClass().getSimpleName() : m) + "}";
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
