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
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.ParcelFileDescriptor;
import android.os.PatternMatcher;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import io.github.twb.core.Calibrator;
import io.github.twb.core.CameraException;
import io.github.twb.core.CardList;
import io.github.twb.core.PtpIp;
import io.github.twb.core.Skin;
import io.github.twb.core.SonyCamera;
import io.github.twb.core.SonyCard;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * A ligação com a ZV-E10: entra no Wi-Fi dela, abre a sessão e executa os pedidos, um por vez,
 * numa thread só.
 *
 * A câmera faz uma coisa de cada vez: ou recebe ajustes (`camera`) ou mostra o cartão (`card`).
 * Trocar é fechar uma conexão e abrir a outra; cada pedido garante a de que precisa. Em PC Remoto só
 * há ajustes; na "Conexão com smartphone" há o cartão e, se a câmera aceitar, os ajustes também.
 */
final class CameraLink {
    interface Listener {
        /** state: off, wifi (entrando na rede), connecting, on */
        void onState(String state, String message, String model);

        /** state: opening, reading, done, refused (sem cartão nesta conexão), error */
        void onCard(String state, String message, int read, int total);

        void onFiles(List<SonyCard.Item> items, boolean first);

        void onThumb(int handle, boolean ok);

        void onPreview(int handle, boolean ok);

        void onTransfer(SonyCard.Item item, int index, int count, long bytes);

        /** Fim de um arquivo. */
        void onSaved(SonyCard.Item item, String error);

        void onTransferEnd(int saved, int failed, String message);

        void onCamera(SonyCamera.White white);

        void onApplied(int id, SonyCamera.White white, String error);

        void onCalibrated(Calibrator.Result result, String error);

        /** Chegou o quadro nº n da imagem ao vivo (veja lastFrame); 0 = não veio. */
        void onFrame(int n, String error);

        /** A pele lida no quadro n; face null = leu o círculo do meio. x, y e raio são frações da largura e da altura. */
        void onSkin(Skin skin, int n, boolean face, double x, double y, double radius, String error);

        void onStatus(SonyCamera.Status status, int frame, String error);

        /** Espaço livre no cartão, em bytes; -1 = não deu para saber. */
        void onSpace(long free);

        void log(String line);
    }

    private static final long POLL_MS = 1500;
    private static final long WIFI_WAIT_S = 90;

    private final ConnectivityManager cm;
    private final SharedPreferences prefs;
    private final Listener listener;
    private final Context context;
    private final Album album;
    /** Miniaturas da câmera, guardadas para não pedir duas vezes. */
    private final File thumbs;
    private final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor();
    private volatile SonyCamera camera;
    private volatile SonyCard card;
    /** Onde está a câmera; null = desligado. Uma das conexões acima costuma estar aberta. */
    private volatile Target target;
    private String model = "";
    /** Já se sabe que esta conexão não oferece um dos lados: não insiste. */
    private boolean cardRefused;
    /** O cartão já abriu nesta conexão: ela é a "Conexão com smartphone". */
    private boolean cardSeen;
    private volatile boolean controlRefused;
    private volatile boolean wantCard;
    private long revived = System.nanoTime() - 60_000_000_000L;
    private volatile boolean wifiGone;
    private long lastTalk;

    private final Map<Integer, SonyCard.Item> items = new java.util.concurrent.ConcurrentHashMap<Integer, SonyCard.Item>();
    private final CardList list;
    private final Map<String, Integer> movieThumbs = new HashMap<String, Integer>();
    /** O tipo que a pessoa quer ver primeiro: video, foto ou vazio para tudo. */
    private volatile String want = "";
    /** Com o cartão aberto, o Wi-Fi do celular não cochila entre um pedido e outro. */
    private final WifiManager.WifiLock awake;
    private boolean pumping;
    private volatile int[] wantedThumbs = {};
    private long thumbTime;
    private int thumbCount;
    private volatile boolean transferring;
    private volatile boolean cancelTransfer;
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
        this.context = context;
        this.album = new Album(context);
        this.list = new CardList(new File(context.getFilesDir(), "cartoes"), sessionLog);
        this.awake = ((WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "twb:cartao");
        awake.setReferenceCounted(false);
        this.thumbs = new File(context.getCacheDir(), "miniaturas");
        thumbs.mkdirs();
        File[] old = thumbs.listFiles();
        if (old != null && old.length > 4000) for (File f : old) f.delete();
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
        return target != null;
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
        if (target == null) return;
        if (wifiGone) {
            lost("o Wi-Fi saiu do ar");
            return;
        }
        SonyCard d = card;
        if (d != null && System.nanoTime() - lastTalk > 8_000_000_000L) {
            try {
                lastTalk = System.nanoTime();
                d.ping();
            } catch (IOException | RuntimeException e) {
                lost(reason(e));
                return;
            }
        }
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
            if (c.isClosed()) lost(reason(e));
            else listener.log("Leitura falhou: " + e.getMessage());
        }
    }

    /** O motivo com a causa técnica, para o Diagnóstico. */
    private static String reason(Exception e) {
        Throwable c = e.getCause();
        return e.getMessage() + (c == null ? "" : " (" + c.getClass().getSimpleName() + ": " + c.getMessage() + ")");
    }

    /** A câmera às vezes larga a conexão com o Wi-Fi ainda no ar: antes de desistir, tenta voltar sozinho. */
    private void lost(String why) {
        if (target == null) return;
        boolean forCard = card != null || camera == null && cardSeen;
        closeSessions();
        listener.log("Conexão perdida: " + why);
        if (revive(forCard)) return;
        target = null;
        listener.onState("off", cancelled ? "" : "A conexão com a câmera caiu.", "");
    }

    private boolean revive(boolean forCard) {
        if (System.nanoTime() - revived < 5_000_000_000L) return false; // acabou de voltar e caiu de novo
        if (wifiGone || cancelled) return false;
        listener.onState("connecting", "Reconectando", "");
        for (int i = 1; i <= 4; i++) {
            try {
                pause(1000 * i);
                if (wifiGone || cancelled || target == null) return false;
                if (forCard) openCard(target);
                else openControl(target);
                revived = System.nanoTime();
                listener.log("Reconectou na tentativa " + i);
                listener.onState("on", "", model);
                if (card != null) startPump();
                return true;
            } catch (IOException | RuntimeException e) {
                listener.log("Reconectando: " + e.getMessage());
                cardRefused = false; // antes da queda funcionava
                controlRefused = false;
            }
        }
        return false;
    }

    private void closeSessions() {
        SonyCamera c = camera;
        SonyCard d = card;
        camera = null;
        card = null;
        awake.release();
        lastSeen = "";
        if (c != null) c.close();
        if (d != null) d.close();
    }

    /**
     * @param password senha do Wi-Fi da câmera; null = só tenta, em silêncio, se o celular já estiver na rede dela
     * @param forCard a pessoa quer os arquivos, e não os ajustes
     */
    void connect(final String password, final boolean forCard) {
        cancelled = false;
        wantCard = forCard;
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (isOn()) {
                    listener.onState("on", "", model);
                    return;
                }
                try {
                    if (password == null && find(allLocalNetworks(), false) == null) return;
                    doConnect(password == null ? "" : password);
                } catch (IOException | RuntimeException e) {
                    closeSessions();
                    target = null;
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
                    ? "Entrei no Wi-Fi, mas a câmera não respondeu. Confira os passos em Preparar a ZV-E10."
                    : "Não achei a câmera. Digite a senha do Wi-Fi Direct dela ou entre na rede pelo Android.");
        }
        listener.log("Câmera em " + t.address.getHostAddress());
        wifiGone = false;
        cardRefused = false;
        cardSeen = false;
        controlRefused = false;
        resetFiles();
        IOException first = null;
        for (int i = 0; i < 2 && camera == null && card == null; i++) {
            try {
                if (wantCard == (i == 0)) openCard(t);
                else openControl(t);
            } catch (IOException e) {
                if (cancelled) throw new CameraException("Cancelado.");
                listener.log((wantCard == (i == 0) ? "Cartão: " : "Ajustes: ") + e.getMessage());
                // Sem cartão é só o PC Remoto ligado: o motivo que interessa é o da outra tentativa.
                if (first == null || first instanceof SonyCard.NoCard) first = e;
                pause(500);
            }
        }
        if (camera == null && card == null) throw first;
        // Os ajustes falharam antes de abrir o cartão: agora que se sabe qual é a conexão, valem outra tentativa.
        if (card != null) controlRefused = false;
        if (cancelled) throw new CameraException("Cancelado.");
        target = t;
        listener.onState("on", "", model);
        if (card != null) listFiles();
        else if (wantCard) listener.onCard("refused", "", 0, 0);
        poll();
    }

    private final SonyCamera.Log sessionLog = new SonyCamera.Log() {
        @Override
        public void log(String line) {
            listener.log(line);
        }
    };

    private PtpIp ptp(final Target t) {
        PtpIp p = new PtpIp(new PtpIp.Connector() {
            @Override
            public Socket connect() throws IOException {
                return open(t.network, t.address, 5000);
            }

            @Override
            public void hurry(Socket s) {
                quickAck(s);
            }
        }, guid(), "TWB");
        opening = p;
        return p;
    }

    private static final int TCP_QUICKACK = 12; // linux/tcp.h; o Android não dá nome a ela

    private boolean quickFailed;

    private void quickAck(Socket s) {
        try {
            ParcelFileDescriptor p = ParcelFileDescriptor.fromSocket(s);
            try {
                Os.setsockoptInt(p.getFileDescriptor(), OsConstants.IPPROTO_TCP, TCP_QUICKACK, 1);
            } finally {
                p.close();
            }
        } catch (ErrnoException | IOException | RuntimeException e) {
            if (!quickFailed) listener.log("Sem confirmação rápida: " + e.getMessage()); // só deixa de ser mais rápido
            quickFailed = true;
        }
    }

    private void openCard(Target t) throws IOException {
        PtpIp p = ptp(t);
        p.timeoutMs = 20_000; // o Wi-Fi da câmera às vezes para por mais de 10 s e volta
        SonyCard c = new SonyCard(p, sessionLog);
        try {
            c.open();
        } catch (SonyCard.NoCard e) {
            cardRefused = true;
            throw e;
        } finally {
            opening = null;
        }
        c.movieThumbs = movieThumbs;
        card = c;
        awake.acquire();
        cardSeen = true;
        model = c.model;
        lastTalk = System.nanoTime();
    }

    /** Em PC Remoto basta abrir; na "Conexão com smartphone" a câmera pode querer que se peça o modo. */
    private void openControl(Target t) throws IOException {
        boolean byMode = cardSeen || prefs.getBoolean("byMode", false);
        IOException first = null;
        for (int i = 0; i < 2; i++, byMode = !byMode) {
            SonyCamera c = new SonyCamera(ptp(t), sessionLog);
            try {
                c.connect(byMode);
                camera = c;
                prefs.edit().putBoolean("byMode", byMode).apply();
                model = c.model;
                lastSeen = "";
                return;
            } catch (IOException e) {
                if (first == null) first = e;
                if (cancelled || !byMode && !c.hasModes()) throw first;
            } finally {
                opening = null;
            }
            pause(500);
        }
        controlRefused = true;
        throw first;
    }

    private static void pause(int ms) throws IOException {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CameraException("Operação cancelada.");
        }
    }

    private SonyCamera needControl() throws IOException {
        if (camera != null && !camera.isClosed()) return camera;
        Target t = target;
        if (t == null) throw new CameraException("Câmera desconectada.");
        if (!controlRefused) {
            closeSessions();
            pause(500); // a câmera precisa de um instante para aceitar a próxima conexão
            try {
                openControl(t);
                return camera;
            } catch (IOException e) {
                listener.log("Ajustes: " + e.getMessage());
                if (!controlRefused) throw e;
            }
        }
        throw new CameraException("Nesta conexão a câmera só mostra o cartão. Para o balanço, desligue a Conexão com smartphone e ligue o PC Remoto nela.");
    }

    private SonyCard needCard() throws IOException {
        if (card != null && !card.isClosed()) return card;
        Target t = target;
        if (t == null) throw new CameraException("Câmera desconectada.");
        if (cardRefused) throw new CameraException("A ZV-E10 não liberou o cartão nesta conexão.");
        closeSessions();
        pause(500);
        try {
            openCard(t);
        } catch (SonyCard.NoCard e) {
            pause(500);
            openControl(t);
            throw e;
        }
        return card;
    }

    // ---- arquivos do cartão ----

    private void resetFiles() {
        items.clear();
        list.reset();
        wantedThumbs = new int[0];
    }

    /** Mostra o cartão: continua a lista de onde parou ou, com `again`, lê tudo de novo. */
    void showCard(final boolean again) {
        wantCard = true;
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (target == null) return;
                if (cardRefused) {
                    listener.onCard("refused", "", 0, 0);
                    return;
                }
                if (!again && card != null && !card.isClosed() && list.isOpen()) return;
                try {
                    listener.onCard("opening", "", 0, 0);
                    needCard();
                    if (again || !list.isOpen()) listFiles();
                    else {
                        tellProgress();
                        startPump();
                    }
                } catch (IOException | RuntimeException e) {
                    cardFailed(e);
                }
            }
        });
    }

    private void cardFailed(Exception e) {
        listener.log("Cartão: " + e.getMessage());
        if (cardRefused) listener.onCard("refused", "", 0, 0);
        else listener.onCard("error", e.getMessage(), 0, 0);
        if (card == null && camera == null) lost(reason(e));
    }

    private void listFiles() throws IOException {
        resetFiles();
        movieThumbs.clear();
        List<SonyCard.Item> known = list.open(card);
        listener.onFiles(new ArrayList<SonyCard.Item>(), true);
        for (SonyCard.Item it : known) items.put(it.handle, it);
        for (int i = 0; i < known.size(); i += 400) listener.onFiles(known.subList(i, Math.min(known.size(), i + 400)), false);
        tellProgress();
        startPump();
    }

    private void tellProgress() {
        String w = want;
        listener.onCard(list.done(w) ? "done" : "reading", "", list.read(w), list.total(w));
    }

    /** Muda o tipo que é lido primeiro. */
    void want(String type) {
        want = type;
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (target != null && card != null && list.isOpen()) tellProgress();
            }
        });
    }

    private void startPump() {
        if (pumping) return;
        pumping = true;
        io.execute(pump);
    }

    /** Um pouco de cada vez, para os outros pedidos entrarem no meio: miniaturas visíveis primeiro, depois a lista. */
    private final Runnable pump = new Runnable() {
        @Override
        public void run() {
            boolean more = false;
            SonyCard c = card;
            try {
                if (c != null && !c.isClosed()) {
                    more = oneThumb(c) || someFiles(c);
                    lastTalk = System.nanoTime();
                }
            } catch (IOException | RuntimeException e) {
                if (c.isClosed()) {
                    lost(reason(e));
                    more = card != null;
                } else {
                    listener.log("Cartão: " + e.getMessage());
                    more = true;
                }
            }
            pumping = more;
            if (more) io.execute(this);
        }
    };

    private boolean someFiles(SonyCard c) throws IOException {
        if (!list.isOpen() || list.complete()) return false;
        boolean done = list.done(want);
        List<SonyCard.Item> found = new ArrayList<SonyCard.Item>();
        for (SonyCard.Item it : list.more(c, want, 12)) {
            items.put(it.handle, it);
            found.add(it);
        }
        if (!found.isEmpty()) listener.onFiles(found, false);
        // Pronto o tipo pedido, o resto é lido em silêncio.
        if (!done || list.complete()) tellProgress();
        if (list.complete()) listener.log("Cartão: " + items.size() + " fotos e vídeos");
        return true;
    }

    private boolean oneThumb(SonyCard c) throws IOException {
        int[] wanted = wantedThumbs;
        if (wanted.length == 0) return false;
        wantedThumbs = java.util.Arrays.copyOfRange(wanted, 1, wanted.length);
        SonyCard.Item it = items.get(wanted[0]);
        if (it == null) return true;
        File f = new File(thumbs, it.key());
        if (!f.exists()) {
            long t = System.nanoTime();
            byte[] j = c.thumb(it);
            if (j != null) store(f, j);
            thumbTime += System.nanoTime() - t;
            if (++thumbCount % 100 == 0) listener.log("Miniaturas: " + thumbCount + ", " + thumbTime / 1_000_000 / thumbCount + " ms cada");
        }
        listener.onThumb(it.handle, f.exists());
        return true;
    }

    private static void store(File f, byte[] data) throws IOException {
        File part = new File(f.getPath() + ".part");
        FileOutputStream o = new FileOutputStream(part);
        try {
            o.write(data);
        } finally {
            o.close();
        }
        if (!part.renameTo(f)) part.delete();
    }

    /** As miniaturas que estão na tela agora; substitui o pedido anterior. */
    void wantThumbs(int[] ids) {
        wantedThumbs = ids;
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (card != null) startPump();
            }
        });
    }

    /** Arquivo da miniatura ou da prévia já buscada (chamado pela thread do WebView). */
    File image(int id, boolean preview) {
        SonyCard.Item it = items.get(id);
        return preview ? new File(context.getCacheDir(), "previa.jpg") : it == null ? null : new File(thumbs, it.key());
    }

    void preview(final int id) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                boolean ok = false;
                try {
                    SonyCard.Item it = items.get(id);
                    byte[] j = it == null || target == null || transferring ? null : needCard().preview(it);
                    if (j != null) {
                        store(image(id, true), j);
                        ok = true;
                    }
                } catch (IOException | RuntimeException e) {
                    listener.log("Prévia: " + e.getMessage());
                    if (card == null || card.isClosed()) lost(reason(e));
                }
                listener.onPreview(id, ok);
            }
        });
    }

    boolean isTransferring() {
        return transferring;
    }

    void transfer(final int[] ids) {
        if (transferring || ids.length == 0) return;
        transferring = true;
        cancelTransfer = false;
        TransferService.start(context);
        io.execute(new Runnable() {
            @Override
            public void run() {
                int saved = 0;
                String message = "";
                try {
                    for (int i = 0; i < ids.length && !cancelTransfer; i++) {
                        SonyCard.Item it = items.get(ids[i]);
                        if (it == null) continue;
                        message = fetch(it, i, ids.length);
                        listener.onSaved(it, message.isEmpty() ? null : message);
                        if (message.isEmpty()) saved++;
                        else if (card == null) break; // sem câmera não adianta seguir
                    }
                    for (int i = 1; cancelTransfer && !cancelled && target != null && card == null; i++) {
                        // Cancelar corta a conexão no meio do arquivo; a câmera leva um tempo para aceitar outra.
                        try {
                            pause(1000);
                            needCard();
                        } catch (IOException e) {
                            if (i == 3) throw e;
                        }
                    }
                } catch (IOException | RuntimeException e) {
                    listener.log("Transferência: " + e.getMessage());
                } finally {
                    transferring = false;
                    TransferService.stop(context);
                    listener.onTransferEnd(saved, ids.length - saved, cancelTransfer ? "Transferência cancelada." : message);
                    if (target != null && card == null && camera == null) lost("não voltei a conectar");
                    else if (card != null) startPump();
                }
            }
        });
    }

    /** @return vazio se deu certo; senão, o motivo */
    private String fetch(final SonyCard.Item it, final int index, final int count) {
        String why = "";
        for (int attempt = 0; attempt < 3 && !cancelTransfer; attempt++) {
            try {
                if (attempt > 0) pause(1000 * attempt);
                final SonyCard c = needCard();
                SonyCard.Item now = c.info(it.handle);
                if (now == null || !now.key().equals(it.key())) {
                    list.forget();
                    return "O cartão mudou. Atualize a lista e tente de novo.";
                }
                if (Album.freeBytes() < it.size + (100L << 20)) return "O celular está sem espaço para " + it.name + ".";
                final long t = System.nanoTime();
                album.save(it, new Album.Writer() {
                    @Override
                    public void write(OutputStream out) throws IOException {
                        c.download(it, out, new PtpIp.Progress() {
                            private long next;

                            @Override
                            public void received(long bytes) {
                                long n = System.nanoTime();
                                if (n < next && bytes < it.size) return;
                                next = n + 250_000_000L;
                                listener.onTransfer(it, index, count, bytes);
                                TransferService.progress(context, (index + 1) + " de " + count + " · " + it.name,
                                        (int) (bytes * 100 / Math.max(1, it.size)));
                            }
                        });
                    }
                });
                lastTalk = System.nanoTime();
                double s = (System.nanoTime() - t) / 1e9;
                listener.log(String.format(java.util.Locale.ROOT, "%s: %.1f MB em %.1f s (%.1f MB/s)", it.name, it.size / 1e6, s, it.size / 1e6 / s));
                return "";
            } catch (IOException | RuntimeException e) {
                why = e.getMessage() == null ? e.toString() : e.getMessage();
                listener.log(it.name + ": " + why);
                if (card != null && !card.isClosed()) return why; // a conexão está boa: insistir não muda nada
                card = null;
                if (wifiGone) return "O Wi-Fi da câmera saiu do ar.";
            }
        }
        return cancelTransfer ? "Cancelado." : why;
    }

    void cancelTransfer() {
        if (!transferring) return;
        cancelTransfer = true;
        SonyCard c = card;
        if (c != null) c.abort();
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
                wifiGone = true;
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
        if (transferring) {
            listener.onApplied(id, null, "Espere a transferência terminar para mudar o balanço.");
            return;
        }
        io.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    listener.onApplied(id, needControl().apply(kelvin, gm), null);
                } catch (IOException | RuntimeException e) {
                    listener.onApplied(id, null, e.getMessage());
                    dropped(e);
                }
            }
        });
    }

    /** Depois de um erro nos ajustes: se a conexão também acabou, avisa. */
    private void dropped(Exception e) {
        if (camera != null ? camera.isClosed() : card == null && !controlRefused) lost(reason(e));
    }

    // ---- a imagem ao vivo da câmera ----

    private volatile byte[] frame = {};
    private int frames;
    private long framesSince;
    private int faceTurns;

    byte[] lastFrame() {
        return frame;
    }

    private int keep(byte[] jpeg) {
        frame = jpeg;
        return ++frames;
    }

    /** Um quadro por pedido: a tela só pede o próximo quando mostrou este, e assim nunca acumula atraso. */
    void frame() {
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (!foreground) {
                    listener.onFrame(0, null);
                    return;
                }
                try {
                    int n = keep(live().liveFrame());
                    if (n % 100 == 0) {
                        long now = System.nanoTime();
                        if (framesSince != 0) listener.log(String.format(java.util.Locale.ROOT, "Imagem ao vivo: %.1f por segundo, %d KB cada", 1e11 / (now - framesSince), frame.length / 1024));
                        framesSince = now;
                    }
                    listener.onFrame(n, null);
                } catch (IOException | RuntimeException e) {
                    framesSince = 0;
                    listener.onFrame(0, e.getMessage());
                    dropped(e);
                }
            }
        });
    }

    private SonyCamera live() throws IOException {
        if (transferring) throw new CameraException("Espere a transferência terminar.");
        return needControl();
    }

    /** Lê a pele em alguns quadros e fica com a leitura do meio. */
    void skin(final double line) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    SonyCamera c = live();
                    List<Skin> reads = new ArrayList<Skin>();
                    Face shown = null;
                    CameraException why = null;
                    Bitmap plain = null;
                    for (int i = 0; i < 7 && reads.size() < 3; i++) {
                        if (i > 0) pause(120);
                        byte[] j = c.liveFrame();
                        plain = BitmapFactory.decodeByteArray(j, 0, j.length);
                        if (plain == null) continue;
                        Face f = Face.find(plain, faceTurns);
                        if (f == null) continue;
                        faceTurns = f.turns;
                        shown = f;
                        try {
                            reads.add(Skin.read(picture(f.picture), f.x, f.y, f.eyes, 0, line));
                        } catch (CameraException e) {
                            why = e;
                        }
                    }
                    if (plain == null) throw new CameraException("Não entendi a imagem ao vivo da câmera.");
                    if (reads.isEmpty() && why != null) throw why;
                    Bitmap b = shown == null ? plain : shown.picture;
                    double w = b.getWidth();
                    double h = b.getHeight();
                    double r = shown == null ? 0.13 * Math.min(w, h) : 1.7 * shown.eyes;
                    double x = shown == null ? w / 2 : shown.x;
                    double y = shown == null ? h / 2 : shown.y + 0.35 * shown.eyes;
                    if (shown == null) reads.add(Skin.read(picture(b), x, y, 0, r, line));
                    Skin s = Skin.median(reads);
                    ByteArrayOutputStream o = new ByteArrayOutputStream(100_000);
                    b.compress(Bitmap.CompressFormat.JPEG, 90, o);
                    listener.log(String.format(java.util.Locale.ROOT, "Pele: %s, %d leituras, ângulo %.1f°, %+.2f casas (linha %.1f°)", shown == null ? "sem rosto, meio da imagem" : "rosto, volta " + shown.turns, reads.size(), s.angle, s.steps, line));
                    listener.onSkin(s, keep(o.toByteArray()), shown != null, x / w, y / h, r / w, null);
                } catch (IOException | RuntimeException e) {
                    listener.log("Pele: " + e.getMessage());
                    listener.onSkin(null, 0, false, 0, 0, 0, e.getMessage());
                    dropped(e);
                }
            }
        });
    }

    /** Tudo que a câmera conta antes de gravar; o espaço do cartão só aparece abrindo o cartão. */
    void status() {
        io.execute(new Runnable() {
            @Override
            public void run() {
                SonyCamera.Status s;
                try {
                    s = live().status();
                    int n = 0;
                    try {
                        n = keep(camera.liveFrame());
                    } catch (CameraException e) {
                        listener.log("Conferência sem imagem: " + e.getMessage());
                    }
                    listener.onStatus(s, n, null);
                } catch (IOException | RuntimeException e) {
                    listener.onStatus(null, 0, e.getMessage());
                    dropped(e);
                    return;
                }
                if (s.seconds > 0 && s.seconds < 864_000 || s.recording == 1) return; // gravando: não tira a câmera do lugar
                long free = -1;
                try {
                    SonyCard c = needCard();
                    c.identity();
                    free = c.free;
                } catch (IOException | RuntimeException e) {
                    listener.log("Espaço do cartão: " + e.getMessage());
                }
                listener.onSpace(free);
                try {
                    needControl(); // com o cartão aberto a câmera não grava
                } catch (IOException | RuntimeException e) {
                    dropped(e);
                }
            }
        });
    }

    private static Calibrator.Picture picture(Bitmap b) {
        Calibrator.Picture p = new Calibrator.Picture();
        p.width = b.getWidth();
        p.height = b.getHeight();
        p.px = new int[p.width * p.height];
        b.getPixels(p.px, 0, p.width, 0, 0, p.width, p.height);
        return p;
    }

    /** Acha o branco da folha na imagem da própria câmera, partindo do que o celular mediu. */
    void calibrate(final int kelvin, final double gm) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    if (transferring) throw new CameraException("Espere a transferência terminar para calibrar.");
                    Calibrator k = new Calibrator(needControl(), EYE, sessionLog);
                    calibrating = k;
                    listener.onCalibrated(k.run(kelvin, gm), null);
                } catch (IOException | RuntimeException e) {
                    listener.log("Calibração falhou: " + e.getMessage());
                    listener.onCalibrated(null, e instanceof CameraException ? e.getMessage() : "A calibração parou: " + e.getMessage());
                    dropped(e);
                } finally {
                    calibrating = null;
                }
            }
        });
    }

    private static final Calibrator.Eye EYE = new Calibrator.Eye() {
        @Override
        public Calibrator.Picture open(byte[] jpeg) throws IOException {
            Bitmap b = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
            if (b == null) throw new CameraException("Não entendi a imagem ao vivo da câmera.");
            Calibrator.Picture p = picture(b);
            b.recycle();
            return p;
        }
    };

    void disconnect() {
        cancelled = true;
        Calibrator k = calibrating;
        if (k != null) k.cancel = true;
        cancelTransfer();
        CountDownLatch w = waiting;
        if (w != null) w.countDown();
        PtpIp p = opening;
        if (p != null) p.close();
        io.execute(new Runnable() {
            @Override
            public void run() {
                closeSessions();
                target = null;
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
