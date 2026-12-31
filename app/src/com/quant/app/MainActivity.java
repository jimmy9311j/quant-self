package com.quant.app;

import android.app.Activity;
import android.graphics.Color;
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

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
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
    private static final String VERSION = "1.0.0";
    private WebView web;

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
            return request("GET", url, null, null);
        }

        @JavascriptInterface
        public String httpPost(String url, String headersJson, String body) {
            return request("POST", url, headersJson, body);
        }

        /** 并发批量 GET：urlsJson 为 URL 数组，返回与之一一对应的响应数组（失败为 null）。用于全市场分页拉取。 */
        @JavascriptInterface
        public String httpGetBatch(String urlsJson) {
            try {
                JSONArray arr = new JSONArray(urlsJson);
                int n = arr.length();
                final String[] out = new String[n];
                ExecutorService pool = Executors.newFixedThreadPool(6);
                List<Future<?>> fs = new ArrayList<>();
                for (int i = 0; i < n; i++) {
                    final int idx = i;
                    final String url = arr.getString(i);
                    fs.add(pool.submit(() -> {
                        String r = request("GET", url, null, null);
                        out[idx] = (r != null && r.startsWith("{\"__err\"")) ? null : r;
                    }));
                }
                for (Future<?> f : fs) {
                    try { f.get(); } catch (Exception ignore) { }
                }
                pool.shutdown();
                JSONArray res = new JSONArray();
                for (String s : out) res.put(s == null ? JSONObject.NULL : s);
                return res.toString();
            } catch (Exception e) {
                return "[]";
            }
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public String version() {
            return VERSION;
        }
    }

    private String request(String method, String url, String headersJson, String body) {
        HttpURLConnection c = null;
        try {
            URL u = new URL(url);
            c = (HttpURLConnection) u.openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(15000);
            c.setReadTimeout(40000);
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
