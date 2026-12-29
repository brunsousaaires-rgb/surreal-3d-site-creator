package io.github.twb;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.PatternMatcher;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import io.github.twb.core.Calibrator;
import io.github.twb.core.CameraException;
import io.github.twb.core.PtpIp;
import io.github.twb.core.SonyCamera;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * A ligação com a ZV-E10: entra no Wi-Fi dela, abre a sessão e executa os pedidos, um por vez,
 * numa thread só.
 */
final class CameraLink {
    interface Listener {
        /** state: off, wifi (entrando na rede), connecting, on */
        void onState(String state, String message, String model);

        void onCamera(SonyCamera.White white);

        void onApplied(int id, SonyCamera.White white, String error);

        void onCalibrated(Calibrator.Result result, String error);

        void log(String line);
    }

    private static final long POLL_MS = 1500;
    private static final long WIFI_WAIT_S = 90;

    private final ConnectivityManager cm;
    private final SharedPreferences prefs;
    private final Listener listener;
    private final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor();
    private volatile SonyCamera camera;
    private volatile Network joined;
    private volatile ConnectivityManager.NetworkCallback callback;
    private volatile CountDownLatch waiting;
    /** Conexão em andamento, para o Cancelar não esperar a câmera responder. */
    private volatile PtpIp opening;
    private volatile Calibrator calibrating;
    private volatile boolean cancelled;
    private volatile boolean foreground = true;
    private String lastSeen = "";

    CameraLink(Context context, SharedPreferences prefs, Listener listener) {
        this.cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        this.prefs = prefs;
        this.listener = listener;
        io.scheduleWithFixedDelay(new Runnable() {
            @Override
            public void run() {
                poll();
            }
        }, POLL_MS, POLL_MS, TimeUnit.MILLISECONDS);
    }

    void setForeground(boolean on) {
        foreground = on;
    }

    boolean isOn() {
        SonyCamera c = camera;
        return c != null && !c.isClosed();
    }

    /** Ao voltar para o app: confere já se a câmera ainda está lá. */
    void check() {
        io.execute(new Runnable() {
            @Override
            public void run() {
                poll();
            }
        });
    }

    private void poll() {
        SonyCamera c = camera;
        if (c == null || !foreground) return;
        try {
            SonyCamera.White w = c.read();
            String key = w.mode + "/" + w.kelvin + "/" + w.gm;
            if (!key.equals(lastSeen)) {
                lastSeen = key;
                listener.onCamera(w);
            }
        } catch (IOException | RuntimeException e) {
            lost(e.getMessage());
        }
    }

    private void lost(String why) {
        SonyCamera c = camera;
        if (c == null || !c.isClosed()) {
            listener.log("Leitura falhou: " + why);
            return;
        }
        camera = null;
        lastSeen = "";
        listener.log("Conexão perdida: " + why);
        listener.onState("off", "A conexão com a câmera caiu.", "");
    }

    /** @param password senha do Wi-Fi da câmera; null = só tenta, em silêncio, se o celular já estiver na rede dela */
    void connect(final String password) {
        cancelled = false;
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (isOn()) {
                    listener.onState("on", "", camera.model);
                    return;
                }
                try {
                    if (password == null && find(allLocalNetworks(), false) == null) return;
                    doConnect(password == null ? "" : password);
                } catch (IOException | RuntimeException e) {
                    if (camera != null) camera.close();
                    camera = null;
                    String m = e instanceof CameraException ? e.getMessage() : "Não consegui conectar: " + e.getMessage();
                    listener.log("Falhou: " + m);
                    listener.onState("off", cancelled ? "" : m, "");
                }
            }
        });
    }

    private void doConnect(String password) throws IOException {
        // Já está no Wi-Fi da câmera (ou os dois no mesmo roteador)?
        listener.onState("connecting", "Procurando a câmera", "");
        Target t = find(allLocalNetworks(), false);
        if (t == null && password.length() >= 8) {
            listener.onState("wifi", "Escolha a rede DIRECT da câmera na janela do Android", "");
            Network n = join(password);
            listener.onState("connecting", "Conversando com a câmera", "");
            List<Network> only = new ArrayList<Network>();
            only.add(n);
            t = find(only, true);
        } else if (t == null) {
            t = find(allLocalNetworks(), true);
        }
        if (cancelled) throw new CameraException("Cancelado.");
        if (t == null) {
            throw new CameraException(password.length() >= 8
                    ? "Entrei no Wi-Fi, mas a câmera não respondeu. Confira se o PC Remoto está Ligado e a Conexão com smartphone está Desligada."
                    : "Não achei a câmera. Digite a senha do Wi-Fi Direct dela ou entre na rede pelo Android.");
        }
        final Target target = t;
        listener.log("Câmera em " + target.address.getHostAddress());
        PtpIp ptp = new PtpIp(new PtpIp.Connector() {
            @Override
            public Socket connect() throws IOException {
                return open(target.network, target.address, 5000);
            }
        }, guid(), "TWB");
        SonyCamera c = new SonyCamera(ptp, new SonyCamera.Log() {
            @Override
            public void log(String line) {
                listener.log(line);
            }
        });
        opening = ptp;
        try {
            c.connect();
        } finally {
            opening = null;
        }
        if (cancelled) {
            c.close();
            throw new CameraException("Cancelado.");
        }
        camera = c;
        lastSeen = "";
        listener.onState("on", "", c.model);
        poll();
    }

    /** Pede ao Android para entrar na rede da câmera; ele mostra uma janela para a pessoa confirmar. */
    private Network join(String password) throws IOException {
        release();
        final CountDownLatch latch = new CountDownLatch(1);
        waiting = latch;
        NetworkRequest request = new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .setNetworkSpecifier(new WifiNetworkSpecifier.Builder()
                        .setSsidPattern(new PatternMatcher("DIRECT-", PatternMatcher.PATTERN_PREFIX))
                        .setWpa2Passphrase(password)
                        .build())
                .build();
        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                joined = n;
                listener.log("Entrei no Wi-Fi da câmera");
                latch.countDown();
            }

            @Override
            public void onUnavailable() {
                latch.countDown();
            }

            @Override
            public void onLost(Network n) {
                if (!n.equals(joined)) return;
                joined = null;
                listener.log("O Wi-Fi da câmera saiu do ar");
                check();
            }
        };
        callback = cb;
        cm.requestNetwork(request, cb);
        try {
            if (!latch.await(WIFI_WAIT_S, TimeUnit.SECONDS)) listener.log("Tempo esgotado esperando o Wi-Fi");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        waiting = null;
        Network n = joined;
        if (n == null) {
            release();
            throw new CameraException("Não entrei no Wi-Fi da câmera. Confira a senha, o Wi-Fi do celular ligado e a câmera na tela Info. Wi-Fi Direct.");
        }
        return n;
    }

    private void release() {
        ConnectivityManager.NetworkCallback cb = callback;
        callback = null;
        joined = null;
        if (cb == null) return;
        try {
            cm.unregisterNetworkCallback(cb);
        } catch (IllegalArgumentException e) {
            // o Android já tinha encerrado o pedido
        }
    }

    private static final class Target {
        final Network network;
        final InetAddress address;

        Target(Network network, InetAddress address) {
            this.network = network;
            this.address = address;
        }
    }

    @SuppressWarnings("deprecation") // a alternativa exige acompanhar callbacks; esta funciona em todas as versões
    private List<Network> allLocalNetworks() {
        List<Network> out = new ArrayList<Network>();
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            if (c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) out.add(n);
        }
        return out;
    }

    /** Procura quem atende na porta da câmera; com `wide`, tenta a sub-rede inteira. */
    private Target find(List<Network> networks, boolean wide) throws IOException {
        for (Network n : networks) {
            LinkProperties lp = null;
            // Logo ao entrar na rede, o endereço pode demorar um instante.
            for (int i = 0; i < (wide ? 20 : 1); i++) {
                lp = cm.getLinkProperties(n);
                if (lp != null && ipv4(lp) != null) break;
                try {
                    Thread.sleep(200);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return null;
                }
            }
            LinkAddress self = lp == null ? null : ipv4(lp);
            if (self == null) continue;
            Set<InetAddress> hosts = new LinkedHashSet<InetAddress>();
            InetAddress sony = InetAddress.getByAddress(new byte[] {(byte) 192, (byte) 168, 122, 1});
            if (self.getAddress().getHostAddress().startsWith("192.168.122.")) hosts.add(sony);
            for (RouteInfo r : lp.getRoutes()) {
                if (r.getGateway() instanceof Inet4Address && !r.getGateway().isAnyLocalAddress()) hosts.add(r.getGateway());
            }
            for (InetAddress a : hosts) if (answers(n, a, 1500)) return new Target(n, a);
            if (wide) {
                InetAddress a = scan(n, self);
                if (a != null) return new Target(n, a);
            }
        }
        return null;
    }

    private static LinkAddress ipv4(LinkProperties lp) {
        for (LinkAddress a : lp.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address) return a;
        return null;
    }

    private static boolean answers(Network n, InetAddress a, int timeout) {
        try {
            open(n, a, timeout).close();
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static Socket open(Network n, InetAddress a, int timeout) throws IOException {
        Socket s = new Socket();
        try {
            n.bindSocket(s); // sem isto o Android manda pelos dados móveis, porque a rede da câmera não tem internet
            s.connect(new InetSocketAddress(a, PtpIp.PORT), timeout);
            return s;
        } catch (IOException e) {
            s.close();
            throw e;
        }
    }

    /** Os 254 vizinhos, 32 de cada vez. */
    private InetAddress scan(final Network n, LinkAddress self) {
        final byte[] me = self.getAddress().getAddress();
        final InetAddress[] found = new InetAddress[1];
        java.util.concurrent.ExecutorService pool = Executors.newFixedThreadPool(32);
        for (int i = 1; i < 255; i++) {
            if (i == (me[3] & 0xff)) continue;
            final byte[] ip = {me[0], me[1], me[2], (byte) i};
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    if (found[0] != null || cancelled) return;
                    try {
                        InetAddress a = InetAddress.getByAddress(ip);
                        if (answers(n, a, 700)) found[0] = a;
                    } catch (IOException e) {
                        // endereço inválido: não acontece com 4 bytes
                    }
                }
            });
        }
        pool.shutdown();
        try {
            pool.awaitTermination(12, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        pool.shutdownNow();
        return found[0];
    }

    /** A identidade deste celular para a câmera: sempre a mesma, para o pareamento valer. */
    private byte[] guid() {
        String s = prefs.getString("guid", null);
        if (s == null) {
            s = java.util.UUID.randomUUID().toString();
            prefs.edit().putString("guid", s).apply();
        }
        java.util.UUID u = java.util.UUID.fromString(s);
        return java.nio.ByteBuffer.allocate(16).putLong(u.getMostSignificantBits()).putLong(u.getLeastSignificantBits()).array();
    }

    /** @param gm casas: positivo = G, negativo = M */
    void apply(final int id, final int kelvin, final double gm) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                SonyCamera c = camera;
                if (c == null) {
                    listener.onApplied(id, null, "Câmera desconectada.");
                    return;
                }
                try {
                    SonyCamera.White w = c.apply(kelvin, gm);
                    listener.onApplied(id, w, null);
                } catch (IOException | RuntimeException e) {
                    listener.onApplied(id, null, e.getMessage());
                    if (c.isClosed()) lost(e.getMessage());
                }
            }
        });
    }

    /** Acha o branco da folha na imagem da própria câmera, partindo do que o celular mediu. */
    void calibrate(final int kelvin, final double gm) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                SonyCamera c = camera;
                if (c == null) {
                    listener.onCalibrated(null, "Câmera desconectada.");
                    return;
                }
                Calibrator k = new Calibrator(c, EYE, new SonyCamera.Log() {
                    @Override
                    public void log(String line) {
                        listener.log(line);
                    }
                });
                calibrating = k;
                try {
                    listener.onCalibrated(k.run(kelvin, gm), null);
                } catch (IOException | RuntimeException e) {
                    listener.log("Calibração falhou: " + e.getMessage());
                    listener.onCalibrated(null, e instanceof CameraException ? e.getMessage() : "A calibração parou: " + e.getMessage());
                    if (c.isClosed()) lost(e.getMessage());
                } finally {
                    calibrating = null;
                }
            }
        });
    }

    /** Olha só o centro da imagem (um quinto da largura e da altura). */
    private static final Calibrator.Eye EYE = new Calibrator.Eye() {
        @Override
        public double[] centre(byte[] jpeg) throws IOException {
            Bitmap b = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
            if (b == null) throw new CameraException("Não entendi a imagem ao vivo da câmera.");
            int w = b.getWidth() / 5;
            int h = b.getHeight() / 5;
            int[] px = new int[w * h];
            b.getPixels(px, 0, w, w * 2, h * 2, w, h);
            b.recycle();
            double[] sum = new double[3];
            double squares = 0;
            for (int p : px) {
                int g = p >> 8 & 255;
                sum[0] += p >> 16 & 255;
                sum[1] += g;
                sum[2] += p & 255;
                squares += g * g;
            }
            double n = px.length;
            double mean = sum[1] / n;
            return new double[] {sum[0] / n, mean, sum[2] / n, Math.sqrt(Math.max(0, squares / n - mean * mean))};
        }
    };

    void disconnect() {
        cancelled = true;
        Calibrator k = calibrating;
        if (k != null) k.cancel = true;
        CountDownLatch w = waiting;
        if (w != null) w.countDown();
        PtpIp p = opening;
        if (p != null) p.close();
        io.execute(new Runnable() {
            @Override
            public void run() {
                SonyCamera c = camera;
                camera = null;
                lastSeen = "";
                if (c != null) c.close();
                release();
                listener.onState("off", "", "");
            }
        });
    }

    void shutdown() {
        disconnect();
        io.shutdown();
    }
}
