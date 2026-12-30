package io.github.twb;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.CaptureResult;
import android.hardware.camera2.TotalCaptureResult;
import android.hardware.camera2.params.ColorSpaceTransform;
import android.hardware.camera2.params.RggbChannelVector;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Size;
import android.view.Surface;
import android.view.TextureView;
import io.github.twb.core.LightMap;
import io.github.twb.core.WhiteMath;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Mede a luz com a câmera traseira. A cada quadro, o Android informa os ganhos de balanço de branco
 * que calculou para a cena; o inverso deles é a cor de um cinza neutro no sensor, e com as matrizes
 * de fábrica do sensor isso vira Kelvin e G-M.
 */
final class Meter {
    interface Listener {
        void onLive(WhiteMath.Light light, boolean approx, boolean settled);

        /** light null = não deu para medir; o motivo vem em message. */
        void onMeasured(WhiteMath.Light light, boolean approx, boolean settled, String message);

        void onError(String message);

        void log(String line);
    }

    private static final long LIVE_EVERY_MS = 120;
    private static final long SETTLE_MS = 250;
    private static final long GIVE_UP_MS = 2500;
    private static final int SAMPLES = 15;

    private static final class Sample {
        long at;
        double mired;
        double gm;
        boolean settled;
    }

    private final CameraManager manager;
    private final TextureView view;
    private final Listener listener;
    private HandlerThread thread;
    private Handler handler;
    private CameraDevice device;
    private CameraCaptureSession session;
    private Surface surface;
    private Size size;
    private WhiteMath.Sensor sensor;
    private boolean wanted;
    /** Cresce a cada start/stop: respostas de uma abertura antiga são ignoradas. */
    private int generation;

    // Só na thread da câmera:
    private final ArrayDeque<Sample> recent = new ArrayDeque<Sample>();
    private long lastLive;
    private long measureFrom;
    private boolean approx;
    private int unreadable;
    private String lastGains = "";
    /** Ganhos e matriz do último quadro, para desfazer a cor da imagem no mapa da luz. */
    private volatile double[][] rendering;

    Meter(Context context, TextureView view, Listener listener) {
        this.manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        this.view = view;
        this.listener = listener;
        view.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(SurfaceTexture s, int w, int h) {
                if (wanted) open();
            }

            @Override
            public void onSurfaceTextureSizeChanged(SurfaceTexture s, int w, int h) {
                fit();
            }

            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture s) {
                close();
                return true;
            }

            @Override
            public void onSurfaceTextureUpdated(SurfaceTexture s) {}
        });
    }

    /** Na thread principal, já com a permissão de câmera. */
    void start() {
        if (wanted) return;
        wanted = true;
        if (view.isAvailable()) open();
    }

    boolean isRunning() {
        return session != null;
    }

    void stop() {
        wanted = false;
        close();
    }

    private void close() {
        generation++;
        if (session != null) session.close();
        session = null;
        if (device != null) device.close();
        device = null;
        if (surface != null) surface.release();
        surface = null;
        if (thread != null) thread.quitSafely();
        thread = null;
        handler = null;
    }

    void measure() {
        Handler h = handler;
        if (h == null || session == null) {
            listener.onMeasured(null, false, false, "A câmera do celular ainda está abrindo. Tente de novo.");
            return;
        }
        h.post(new Runnable() {
            @Override
            public void run() {
                measureFrom = SystemClock.elapsedRealtime();
                recent.clear();
            }
        });
        // Se a câmera parar de mandar quadros, quem pediu ainda recebe uma resposta.
        h.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (measureFrom != 0 && SystemClock.elapsedRealtime() - measureFrom >= GIVE_UP_MS) finish(false);
            }
        }, GIVE_UP_MS + 200);
    }

    @SuppressLint("MissingPermission")
    private void open() {
        final int gen = ++generation;
        try {
            String id = null;
            CameraCharacteristics ch = null;
            for (String c : manager.getCameraIdList()) {
                CameraCharacteristics cc = manager.getCameraCharacteristics(c);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    id = c;
                    ch = cc;
                    break;
                }
            }
            if (id == null) {
                listener.onError("Este celular não tem câmera traseira.");
                return;
            }
            sensor = readSensor(ch);
            for (String p : ch.getPhysicalCameraIds()) {
                if (sensor != null) break;
                sensor = readSensor(manager.getCameraCharacteristics(p));
            }
            size = chooseSize(ch);
            listener.log("Medição: câmera " + id + ", nível " + ch.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL)
                    + (sensor != null ? ", matrizes do sensor " + (int) sensor.temp1 + "/" + (int) sensor.temp2 + " K" : ", sem matrizes do sensor (aproximada)"));

            recent.clear();
            measureFrom = 0;
            unreadable = 0;
            thread = new HandlerThread("twb-camera");
            thread.start();
            handler = new Handler(thread.getLooper());
            manager.openCamera(id, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice d) {
                    if (gen != generation) {
                        d.close();
                        return;
                    }
                    device = d;
                    startPreview(gen);
                }

                @Override
                public void onDisconnected(CameraDevice d) {
                    d.close();
                    if (gen == generation) listener.onError("Outro aplicativo pegou a câmera do celular.");
                }

                @Override
                public void onError(CameraDevice d, int error) {
                    d.close();
                    if (gen == generation) listener.onError("A câmera do celular não abriu (erro " + error + ").");
                }
            }, new Handler(view.getContext().getMainLooper()));
        } catch (CameraAccessException | RuntimeException e) {
            listener.onError("A câmera do celular não abriu: " + e.getMessage());
        }
    }

    @SuppressWarnings("deprecation") // a versão nova de createCaptureSession não acrescenta nada aqui
    private void startPreview(final int gen) {
        try {
            SurfaceTexture st = view.getSurfaceTexture();
            if (st == null) return;
            st.setDefaultBufferSize(size.getWidth(), size.getHeight());
            fit();
            surface = new Surface(st);
            final CaptureRequest.Builder b = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            b.addTarget(surface);
            b.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
            b.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            device.createCaptureSession(Collections.singletonList(surface), new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(CameraCaptureSession s) {
                    if (gen != generation || device == null) return;
                    try {
                        s.setRepeatingRequest(b.build(), callback, handler);
                        session = s;
                    } catch (CameraAccessException | RuntimeException e) {
                        listener.onError("A câmera do celular parou: " + e.getMessage());
                    }
                }

                @Override
                public void onConfigureFailed(CameraCaptureSession s) {
                    if (gen == generation) listener.onError("A câmera do celular não iniciou a imagem.");
                }
            }, new Handler(view.getContext().getMainLooper()));
        } catch (CameraAccessException | RuntimeException e) {
            listener.onError("A câmera do celular parou: " + e.getMessage());
        }
    }

    private final CameraCaptureSession.CaptureCallback callback = new CameraCaptureSession.CaptureCallback() {
        @Override
        public void onCaptureCompleted(CameraCaptureSession s, CaptureRequest r, TotalCaptureResult result) {
            frame(result);
        }
    };

    private void frame(CaptureResult r) {
        long now = SystemClock.elapsedRealtime();
        WhiteMath.Light l = light(r);
        if (l == null) {
            if (++unreadable == 90 && recent.isEmpty()) listener.onError("Este celular não informa a cor da luz para os aplicativos.");
        } else {
            Integer awb = r.get(CaptureResult.CONTROL_AWB_STATE);
            Sample s = new Sample();
            s.at = now;
            s.mired = 1e6 / l.kelvin;
            s.gm = l.gm;
            s.settled = awb != null && (awb == CaptureResult.CONTROL_AWB_STATE_CONVERGED || awb == CaptureResult.CONTROL_AWB_STATE_LOCKED);
            recent.addLast(s);
            while (recent.size() > SAMPLES) recent.removeFirst();
        }
        if (measureFrom != 0) {
            Sample first = recent.peekFirst();
            boolean ready = recent.size() == SAMPLES && first != null && first.settled && recent.peekLast().settled && now - measureFrom > SETTLE_MS;
            if (ready || now - measureFrom > GIVE_UP_MS) finish(ready);
        } else if (now - lastLive > LIVE_EVERY_MS && !recent.isEmpty()) {
            lastLive = now;
            listener.onLive(median(), approx, recent.peekLast().settled);
        }
    }

    private void finish(boolean settled) {
        measureFrom = 0;
        if (recent.isEmpty()) {
            listener.onMeasured(null, false, false, "Não consegui ler a luz desta cena. Aponte para uma área mais clara e menos colorida.");
            return;
        }
        WhiteMath.Light l = median();
        listener.log(String.format(java.util.Locale.ROOT, "Medição: %s → %.0f K, G-M %+.2f%s", lastGains, l.kelvin, l.gm, settled ? "" : " (não estabilizou)"));
        listener.onMeasured(l, approx, settled, null);
    }

    private WhiteMath.Light median() {
        List<Double> m = new ArrayList<Double>();
        List<Double> g = new ArrayList<Double>();
        for (Sample s : recent) {
            m.add(s.mired);
            g.add(s.gm);
        }
        Collections.sort(m);
        Collections.sort(g);
        WhiteMath.Light l = new WhiteMath.Light();
        l.kelvin = 1e6 / m.get(m.size() / 2);
        l.gm = g.get(g.size() / 2);
        return l;
    }

    private WhiteMath.Light light(CaptureResult r) {
        RggbChannelVector v = r.get(CaptureResult.COLOR_CORRECTION_GAINS);
        if (v == null) return null;
        double red = v.getRed();
        double green = (v.getGreenEven() + v.getGreenOdd()) / 2.0;
        double blue = v.getBlue();
        if (!(red > 0) || !(green > 0) || !(blue > 0)) return null;
        lastGains = String.format(java.util.Locale.ROOT, "ganhos %.3f/%.3f/%.3f", red, green, blue);
        double[] toSrgb = matrix(r.get(CaptureResult.COLOR_CORRECTION_TRANSFORM));
        rendering = toSrgb == null ? null : new double[][] {toSrgb, {red, green, blue}};
        double[] neutral = {green / red, 1, green / blue};
        if (sensor != null) {
            WhiteMath.Light l = WhiteMath.fromSensor(sensor, neutral);
            if (l != null) {
                approx = false;
                return l;
            }
        }
        if (toSrgb == null) return null;
        approx = true;
        return WhiteMath.fromRgbMatrix(toSrgb, neutral);
    }

    private static WhiteMath.Sensor readSensor(CameraCharacteristics ch) {
        WhiteMath.Sensor s = new WhiteMath.Sensor();
        s.color1 = matrix(ch.get(CameraCharacteristics.SENSOR_COLOR_TRANSFORM1));
        if (s.color1 == null) return null;
        s.color2 = matrix(ch.get(CameraCharacteristics.SENSOR_COLOR_TRANSFORM2));
        s.calib1 = matrix(ch.get(CameraCharacteristics.SENSOR_CALIBRATION_TRANSFORM1));
        s.calib2 = matrix(ch.get(CameraCharacteristics.SENSOR_CALIBRATION_TRANSFORM2));
        Integer i1 = ch.get(CameraCharacteristics.SENSOR_REFERENCE_ILLUMINANT1);
        Byte i2 = ch.get(CameraCharacteristics.SENSOR_REFERENCE_ILLUMINANT2);
        s.temp1 = i1 == null ? 0 : WhiteMath.illuminantTemp(i1);
        s.temp2 = i2 == null ? 0 : WhiteMath.illuminantTemp(i2);
        return s;
    }

    private static double[] matrix(ColorSpaceTransform t) {
        if (t == null) return null;
        double[] m = new double[9];
        double sum = 0;
        for (int row = 0; row < 3; row++) {
            for (int col = 0; col < 3; col++) {
                double v = t.getElement(col, row).doubleValue();
                if (Double.isNaN(v) || Double.isInfinite(v)) return null;
                m[row * 3 + col] = v;
                sum += Math.abs(v);
            }
        }
        return sum == 0 ? null : m; // alguns celulares devolvem a matriz zerada
    }

    private static Size chooseSize(CameraCharacteristics ch) {
        StreamConfigurationMap map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        Size[] all = map == null ? null : map.getOutputSizes(SurfaceTexture.class);
        Size best = null;
        if (all != null) {
            for (Size s : all) {
                boolean wide = s.getWidth() * 9 == s.getHeight() * 16;
                if (wide && s.getWidth() <= 1920 && (best == null || s.getWidth() > best.getWidth())) best = s;
            }
        }
        return best != null ? best : new Size(1280, 720);
    }

    /** Preenche a tela sem esticar (o app fica sempre em pé; o sensor fica deitado). */
    /**
     * A cor da luz em cada área do que está na tela, entre as alturas `top` e `bottom` (0 a 1).
     * Na thread principal. null = ainda não dá.
     */
    WhiteMath.Light[] map(int cols, int rows, double top, double bottom) {
        double[][] r = rendering;
        if (r == null || size == null || session == null || !view.isAvailable()) return null;
        // getBitmap ignora o corte do fit(): vem o quadro inteiro da câmera, espremido no tamanho pedido.
        int w = 120;
        int h = w * size.getWidth() / size.getHeight();
        Bitmap b = view.getBitmap(w, h);
        if (b == null) return null;
        double scale = Math.max((double) view.getWidth() / size.getHeight(), (double) view.getHeight() / size.getWidth());
        double fx = view.getWidth() / (size.getHeight() * scale);
        double fy = view.getHeight() / (size.getWidth() * scale);
        int x = (int) (w * (1 - fx) / 2);
        int y = (int) (h * ((1 - fy) / 2 + fy * top));
        int cw = Math.min(w - x, (int) (w * fx));
        int ch = Math.min(h - y, (int) (h * fy * (bottom - top)));
        if (cw < cols * 4 || ch < rows * 4) return null;
        int[] px = new int[cw * ch];
        b.getPixels(px, 0, cw, x, y, cw, ch);
        b.recycle();
        return LightMap.of(px, cw, ch, cols, rows, r[0], r[1], sensor);
    }

    private void fit() {
        if (size == null || view.getWidth() == 0) return;
        float vw = view.getWidth();
        float vh = view.getHeight();
        float cw = size.getHeight();
        float chh = size.getWidth();
        float scale = Math.max(vw / cw, vh / chh);
        Matrix m = new Matrix();
        m.setScale(cw * scale / vw, chh * scale / vh, vw / 2, vh / 2);
        view.setTransform(m);
    }
}
