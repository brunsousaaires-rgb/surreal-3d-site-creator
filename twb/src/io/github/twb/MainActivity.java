package io.github.twb;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.TextureView;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import io.github.twb.core.Calibrator;
import io.github.twb.core.SonyCamera;
import io.github.twb.core.SonyCard;
import io.github.twb.core.WhiteMath;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Uma tela só: a imagem da câmera do celular embaixo e, por cima, a interface (assets/ui) num
 * WebView transparente. Medição e conversa com a ZV-E10 ficam aqui no lado nativo.
 */
public final class MainActivity extends Activity implements Meter.Listener, CameraLink.Listener {
    private static final String ORIGIN = "https://twb.invalid/";
    private static final String NOTIFY = "android.permission.POST_NOTIFICATIONS";
    private static final int ASK_NOTIFY = 2;
    private static final int ASK_CAMERA = 1;
    /** Miniatura da imagem, para o vidro fosco dos painéis. */
    private static final int GLASS_W = 36;
    private static final int GLASS_H = 80;

    private TextureView preview;
    private WebView web;
    private Meter meter;
    private CameraLink link;
    private Album album;
    private SharedPreferences prefs;
    private Bitmap glass;
    private boolean resumed;
    private boolean meterWanted;
    private boolean pageReady;
    private int insetTop;
    private int insetBottom;
    private final ArrayDeque<String> log = new ArrayDeque<String>();

    @Override
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"}) // só carrega os arquivos do próprio app
    @SuppressWarnings("deprecation") // tela cheia: a API nova só existe do Android 11 em diante
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("twb", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        preview = new TextureView(this);
        root.addView(preview, new FrameLayout.LayoutParams(-1, -1));
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new Assets());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                float d = getResources().getDisplayMetrics().density;
                insetTop = Math.round(in.getSystemWindowInsetTop() / d);
                insetBottom = Math.round(in.getSystemWindowInsetBottom() / d);
                // Com o teclado aberto, o espaço de baixo é a altura dele: a interface sobe junto.
                sendInsets();
                return in.consumeSystemWindowInsets(); // senão o WebView desconta o teclado de novo
            }
        });

        meter = new Meter(this, preview, this);
        album = new Album(this);
        link = new CameraLink(this, prefs, this);
        log("TWB " + BuildInfo.VERSION_NAME + " · Android " + Build.VERSION.RELEASE + " · " + Build.MODEL);
        web.loadUrl(ORIGIN + "index.html");
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        link.setForeground(true);
        link.check();
        updateMeter();
        web.postDelayed(glassTick, 200);
    }

    @Override
    protected void onPause() {
        resumed = false;
        meter.stop();
        link.setForeground(false);
        web.removeCallbacks(glassTick);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        link.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("TWB.back()", new android.webkit.ValueCallback<String>() {
            @Override
            public void onReceiveValue(String v) {
                if (!"true".equals(v)) moveTaskToBack(true);
            }
        });
    }

    private boolean cameraAllowed() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private void updateMeter() {
        if (resumed && meterWanted && cameraAllowed()) meter.start();
        else meter.stop();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        if (request != ASK_CAMERA) return;
        if (!cameraAllowed()) onError("Sem a permissão da câmera não dá para medir. Toque aqui para liberar.");
        updateMeter();
    }

    private final Runnable glassTick = new Runnable() {
        @Override
        public void run() {
            if (!resumed) return;
            if (pageReady && meter.isRunning() && preview.isAvailable()) {
                if (glass == null) glass = Bitmap.createBitmap(GLASS_W, GLASS_H, Bitmap.Config.ARGB_8888);
                preview.getBitmap(glass);
                ByteArrayOutputStream o = new ByteArrayOutputStream(2048);
                glass.compress(Bitmap.CompressFormat.JPEG, 70, o);
                web.evaluateJavascript("TWB.glass('" + Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP) + "')", null);
            }
            web.postDelayed(this, 120);
        }
    };

    // ---- do nativo para a interface ----

    private static JSONObject event(String type, Object... kv) {
        JSONObject o = new JSONObject();
        try {
            o.put("t", type);
            for (int i = 0; i < kv.length; i += 2) {
                Object v = kv[i + 1];
                if (v instanceof Double && (((Double) v).isNaN() || ((Double) v).isInfinite())) v = null;
                o.put((String) kv[i], v == null ? JSONObject.NULL : v);
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }

    private void send(final JSONObject o) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (pageReady) web.evaluateJavascript("TWB.on(" + o + ")", null);
            }
        });
    }

    private void sendInsets() {
        send(event("insets", "top", insetTop, "bottom", insetBottom));
    }

    @Override
    public void onLive(WhiteMath.Light l, boolean approx, boolean settled) {
        send(event("live", "k", l.kelvin, "gm", l.gm, "approx", approx, "settled", settled));
    }

    @Override
    public void onMeasured(WhiteMath.Light l, boolean approx, boolean settled, String message) {
        if (l == null) send(event("measured", "error", message));
        else send(event("measured", "k", l.kelvin, "gm", l.gm, "approx", approx, "settled", settled));
    }

    @Override
    public void onError(String message) {
        log("Câmera do celular: " + message);
        send(event("meterError", "msg", message));
    }

    @Override
    public void onState(String state, String message, String model) {
        send(event("link", "state", state, "msg", message, "model", model));
    }

    @Override
    public void onCamera(SonyCamera.White w) {
        send(event("camera", "kelvinMode", w.isKelvin(), "k", w.kelvin, "gm", w.gm));
    }

    @Override
    public void onCard(String state, String message, int read, int total) {
        send(event("card", "state", state, "msg", message, "read", read, "total", total));
    }

    /** Na interface o identificador vai sem sinal. */
    private static long id(int handle) {
        return handle & 0xffffffffL;
    }

    @Override
    public void onFiles(List<SonyCard.Item> items, boolean first) {
        JSONArray a = new JSONArray();
        for (SonyCard.Item i : items) a.put(event("file", "id", id(i.handle), "name", i.name, "size", i.size, "date", i.date, "kind", i.kind));
        send(event("files", "items", a, "first", first));
    }

    @Override
    public void onThumb(int handle, boolean ok) {
        send(event("thumb", "id", id(handle), "ok", ok));
    }

    @Override
    public void onPreview(int handle, boolean ok) {
        send(event("preview", "id", id(handle), "ok", ok));
    }

    @Override
    public void onTransfer(SonyCard.Item i, int index, int count, long bytes) {
        send(event("transfer", "id", id(i.handle), "index", index, "count", count, "bytes", bytes));
    }

    @Override
    public void onSaved(SonyCard.Item i, String error) {
        send(event("saved", "id", id(i.handle), "error", error));
    }

    @Override
    public void onTransferEnd(int saved, int failed, String message) {
        send(event("transferEnd", "saved", saved, "failed", failed, "msg", message));
    }

    @Override
    public void onApplied(int id, SonyCamera.White w, String error) {
        if (w == null) send(event("applied", "id", id, "error", error == null ? "A câmera não respondeu." : error));
        else send(event("applied", "id", id, "k", w.kelvin, "gm", w.gm, "warning", w.warning));
    }

    @Override
    public void onCalibrated(Calibrator.Result r, String error) {
        if (r == null) send(event("calibrated", "error", error));
        else send(event("calibrated", "k", r.kelvin, "gm", r.gm));
    }

    @Override
    public void log(String line) {
        synchronized (log) {
            log.addLast(new SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(new Date()) + "  " + line);
            while (log.size() > 300) log.removeFirst();
        }
    }

    private String logText() {
        synchronized (log) {
            StringBuilder b = new StringBuilder();
            for (String s : log) b.append(s).append('\n');
            return b.toString();
        }
    }

    // ---- da interface para o nativo (chamado fora da thread principal) ----

    private final class Bridge {
        @JavascriptInterface
        public void ready() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    pageReady = true;
                    sendInsets();
                }
            });
        }

        /** Liga ou desliga a câmera do celular (só a tela Medir precisa dela). */
        @JavascriptInterface
        public void meter(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    meterWanted = on;
                    if (on && !cameraAllowed()) requestPermissions(new String[] {Manifest.permission.CAMERA}, ASK_CAMERA);
                    updateMeter();
                }
            });
        }

        @JavascriptInterface
        public void measure() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    meter.measure();
                }
            });
        }

        @JavascriptInterface
        public void connect(String password, boolean forCard) {
            link.connect(password, forCard);
        }

        @JavascriptInterface
        public void showCard(boolean again) {
            link.showCard(again);
        }

        @JavascriptInterface
        public void want(String type) {
            link.want(type);
        }

        @JavascriptInterface
        public void thumbs(String ids) {
            link.wantThumbs(ids(ids));
        }

        @JavascriptInterface
        public void preview(double id) {
            link.preview((int) (long) id);
        }

        @JavascriptInterface
        public void transfer(String ids) {
            // Sem esta permissão transfere igual; só não mostra o andamento nas notificações.
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(NOTIFY) != PackageManager.PERMISSION_GRANTED && prefs.getString("avisos", "").isEmpty()) {
                prefs.edit().putString("avisos", "pedido").apply();
                requestPermissions(new String[] {NOTIFY}, ASK_NOTIFY);
            }
            link.transfer(ids(ids));
        }

        @JavascriptInterface
        public void cancelTransfer() {
            link.cancelTransfer();
        }

        /** O que já foi transferido, em JSON. */
        @JavascriptInterface
        public String album() {
            return album.list().toString();
        }

        /** @return false se nenhum app do celular abre este arquivo */
        @JavascriptInterface
        public boolean open(String id) {
            try {
                album.open(id);
                return true;
            } catch (android.content.ActivityNotFoundException e) {
                return false;
            }
        }

        private int[] ids(String json) {
            try {
                JSONArray a = new JSONArray(json);
                int[] r = new int[a.length()];
                for (int i = 0; i < r.length; i++) r[i] = (int) a.getLong(i);
                return r;
            } catch (JSONException e) {
                return new int[0];
            }
        }

        /** Ao abrir o app: liga sozinho se o celular já estiver no Wi-Fi da câmera. */
        @JavascriptInterface
        public void connectIfNear(boolean forCard) {
            link.connect(null, forCard);
        }

        @JavascriptInterface
        public void disconnect() {
            link.disconnect();
        }

        @JavascriptInterface
        public void apply(int id, int kelvin, double gm) {
            link.apply(id, kelvin, gm);
        }

        @JavascriptInterface
        public void calibrate(int kelvin, double gm) {
            link.calibrate(kelvin, gm);
        }

        @JavascriptInterface
        public void save(String key, String value) {
            prefs.edit().putString("ui." + key, value).apply();
        }

        @JavascriptInterface
        public String load(String key) {
            return prefs.getString("ui." + key, "");
        }

        @JavascriptInterface
        public String log() {
            return logText();
        }

        @JavascriptInterface
        public void copyLog() {
            final String text = logText();
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("TWB", text));
                }
            });
        }

        @JavascriptInterface
        public void openWifi() {
            startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
        }

        @JavascriptInterface
        public void openAppSettings() {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
        }

        @JavascriptInterface
        public void tap(final boolean strong) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    web.performHapticFeedback(strong ? HapticFeedbackConstants.LONG_PRESS : HapticFeedbackConstants.KEYBOARD_TAP);
                }
            });
        }
    }

    /** Entrega os arquivos da interface de dentro do APK; nada vem da internet. */
    private final class Assets extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            String url = r.getUrl().toString();
            if (url.startsWith("data:")) return null;
            if (url.startsWith(ORIGIN) && !url.contains("..")) {
                String path = r.getUrl().getPath().substring(1);
                try {
                    InputStream image = image(path);
                    if (image != null) return new WebResourceResponse("image/jpeg", null, image);
                    return new WebResourceResponse(mime(path), path.endsWith(".ttf") ? null : "utf-8", getAssets().open("ui/" + path));
                } catch (IOException e) {
                    // cai no vazio
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return true;
        }

        /** Miniaturas: camera/ID e previa/ID vêm da ZV-E10; celular/ID, da galeria. */
        private InputStream image(String path) throws IOException {
            if (path.startsWith("celular/")) return new ByteArrayInputStream(album.thumb(path.substring(8)));
            boolean preview = path.startsWith("previa/");
            if (!preview && !path.startsWith("camera/")) return null;
            File f = link.image((int) Long.parseLong(path.substring(7)), preview);
            return f == null ? new ByteArrayInputStream(new byte[0]) : new FileInputStream(f);
        }

        private String mime(String p) {
            if (p.endsWith(".html")) return "text/html";
            if (p.endsWith(".css")) return "text/css";
            if (p.endsWith(".js")) return "text/javascript";
            if (p.endsWith(".svg")) return "image/svg+xml";
            if (p.endsWith(".ttf")) return "font/ttf";
            return "application/octet-stream";
        }
    }
}
