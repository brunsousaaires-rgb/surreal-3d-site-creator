package io.github.ultrahd.ponte.core;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * A ponte entre a página do Ultra HD (no Chrome) e a câmera no Wi-Fi.
 *
 * O navegador não abre conexões TCP; este servidor abre por ele e repassa os bytes por
 * WebSocket. Só escuta em 127.0.0.1 (nada de fora do celular chega aqui), só aceita páginas
 * de origens conhecidas e só conecta em endereços de rede local na porta PTP/IP (15740).
 * Toda a lógica da câmera fica na página; aqui não se interpreta nenhum byte.
 *
 * Rotas (WebSocket; a primeira mensagem é texto JSON):
 *   /info                      → {"app":"ultrahd-ponte","version":N,"versionName":"x","networks":[...]}
 *   /scan?port=15740&hint=a,b  → {"ok":true,"hosts":[...]}
 *   /tcp?host=IP&port=15740    → {"ok":true} e depois bytes nos dois sentidos
 *
 * Java 8 de propósito, sem nada do Android: roda igual no celular e nos testes (JVM).
 */
public final class PonteServer {
    public static final int DEFAULT_PORT = 15741;
    public static final int PTPIP_PORT = 15740;

    /** Acesso à rede (no Android, liga cada socket à rede Wi-Fi certa). */
    public interface Net {
        Socket connect(InetAddress address, int port, int timeoutMs) throws IOException;

        /** Endereços IPv4 deste aparelho (Wi-Fi, roteador do celular), para procurar a câmera. */
        List<Iface> interfaces();
    }

    public static final class Iface {
        public final String name;
        public final Inet4Address address;
        public final int prefix;

        public Iface(String name, Inet4Address address, int prefix) {
            this.name = name;
            this.address = address;
            this.prefix = prefix;
        }
    }

    /** Avisos para a tela do app. */
    public interface Listener {
        void onStatus(String message);
    }

    private final int port;
    private final Set<String> origins;
    private final Net net;
    private final Listener listener;
    private final String versionName;
    private final int versionCode;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final AtomicInteger tunnels = new AtomicInteger();
    private final Set<Socket> open = Collections.synchronizedSet(new LinkedHashSet<Socket>());
    private volatile ServerSocket server;

    public PonteServer(int port, Set<String> origins, Net net, Listener listener, String versionName, int versionCode) {
        this.port = port;
        this.origins = origins;
        this.net = net;
        this.listener = listener;
        this.versionName = versionName;
        this.versionCode = versionCode;
    }

    public int port() {
        ServerSocket s = server;
        return s != null ? s.getLocalPort() : port;
    }

    public int activeTunnels() {
        return tunnels.get();
    }

    public synchronized void start() throws IOException {
        if (server != null) return;
        final ServerSocket s = new ServerSocket();
        s.setReuseAddress(true);
        s.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 16);
        server = s;
        pool.execute(new Runnable() {
            public void run() {
                while (!s.isClosed()) {
                    try {
                        final Socket c = s.accept();
                        pool.execute(new Runnable() {
                            public void run() {
                                serve(c);
                            }
                        });
                    } catch (IOException e) {
                        if (!s.isClosed()) status("Erro no servidor: " + e.getMessage());
                    }
                }
            }
        });
    }

    public synchronized void stop() {
        ServerSocket s = server;
        server = null;
        if (s != null) closeQuietly(s);
        synchronized (open) {
            for (Socket c : open) closeQuietly(c);
            open.clear();
        }
        pool.shutdownNow();
    }

    private void status(String msg) {
        if (listener != null) listener.onStatus(msg);
    }

    // ---------- requisições ----------

    private void serve(Socket client) {
        open.add(client);
        try {
            client.setTcpNoDelay(true);
            client.setSoTimeout(10000);
            InputStream in = client.getInputStream();
            OutputStream out = client.getOutputStream();
            Http req = Http.read(in);
            if (req == null) return;
            String origin = req.headers.get("origin");
            if (!"websocket".equalsIgnoreCase(req.headers.get("upgrade")) || req.headers.get("sec-websocket-key") == null) {
                Http.plain(out, 200, "OK", "Ultra HD Ponte " + versionName + " — use o app Ultra HD no Chrome.");
                return;
            }
            if (origin == null || !allowed(origin)) {
                Http.plain(out, 403, "Forbidden", "origem não permitida");
                status("Recusei uma página de origem desconhecida: " + origin);
                return;
            }
            WebSocket ws = WebSocket.accept(in, out, req.headers.get("sec-websocket-key"));
            client.setSoTimeout(0);
            if ("/info".equals(req.path)) info(ws);
            else if ("/scan".equals(req.path)) scan(ws, req.query);
            else if ("/tcp".equals(req.path)) tunnel(ws, req.query);
            else ws.sendTextAndClose("{\"ok\":false,\"error\":\"rota desconhecida\"}");
        } catch (IOException e) {
            // cliente foi embora
        } finally {
            open.remove(client);
            closeQuietly(client);
        }
    }

    boolean allowed(String origin) {
        if (origins.contains(origin)) return true;
        // Desenvolvimento local (um app no próprio celular já conseguiria falar com a ponte de qualquer jeito).
        return origin.matches("http://(localhost|127\\.0\\.0\\.1)(:\\d+)?");
    }

    private void info(WebSocket ws) throws IOException {
        StringBuilder nets = new StringBuilder();
        for (Iface i : net.interfaces()) {
            if (nets.length() > 0) nets.append(',');
            nets.append("{\"name\":").append(Json.str(i.name))
                .append(",\"address\":").append(Json.str(i.address.getHostAddress()))
                .append(",\"prefix\":").append(i.prefix).append('}');
        }
        ws.sendTextAndClose("{\"app\":\"ultrahd-ponte\",\"version\":" + versionCode + ",\"versionName\":" + Json.str(versionName)
            + ",\"networks\":[" + nets + "]}");
    }

    private void scan(WebSocket ws, Map<String, String> q) throws IOException {
        int p = parsePort(q.get("port"));
        if (p != PTPIP_PORT) {
            ws.sendTextAndClose("{\"ok\":false,\"error\":\"porta não permitida\"}");
            return;
        }
        List<String> hints = new ArrayList<String>();
        String h = q.get("hint");
        if (h != null) for (String s : h.split(",")) if (!s.trim().isEmpty()) hints.add(s.trim());
        List<String> found = new Scanner(net).find(p, hints);
        StringBuilder sb = new StringBuilder();
        for (String f : found) {
            if (sb.length() > 0) sb.append(',');
            sb.append(Json.str(f));
        }
        status(found.isEmpty() ? "Nenhuma câmera encontrada na rede." : "Câmera encontrada: " + found.get(0));
        ws.sendTextAndClose("{\"ok\":true,\"hosts\":[" + sb + "]}");
    }

    private void tunnel(final WebSocket ws, Map<String, String> q) throws IOException {
        String host = q.get("host");
        int p = parsePort(q.get("port"));
        InetAddress addr = host == null ? null : Addresses.parseLocal(host);
        if (addr == null || p != PTPIP_PORT) {
            ws.sendTextAndClose("{\"ok\":false,\"error\":" + Json.str("Só conecto em câmeras da rede local (porta " + PTPIP_PORT + ").") + "}");
            return;
        }
        final Socket cam;
        try {
            cam = net.connect(addr, p, 6000);
        } catch (IOException e) {
            ws.sendTextAndClose("{\"ok\":false,\"error\":" + Json.str("Não consegui conectar na câmera em " + host + " (" + e.getMessage() + ").") + "}");
            return;
        }
        open.add(cam);
        tunnels.incrementAndGet();
        status("Câmera conectada (" + host + ")");
        try {
            cam.setTcpNoDelay(true);
            cam.setKeepAlive(true);
            ws.sendText("{\"ok\":true}");
            final InputStream camIn = cam.getInputStream();
            final OutputStream camOut = cam.getOutputStream();
            // Página → câmera em outra thread; câmera → página nesta.
            Future<?> up = pool.submit(new Runnable() {
                public void run() {
                    try {
                        byte[] payload;
                        while ((payload = ws.readMessage()) != null) {
                            camOut.write(payload);
                            camOut.flush();
                        }
                    } catch (IOException e) {
                        // página fechou
                    } finally {
                        closeQuietly(cam);
                    }
                }
            });
            byte[] buf = new byte[64 * 1024];
            try {
                int r;
                while ((r = camIn.read(buf)) > 0) ws.sendBinary(buf, 0, r);
            } catch (IOException e) {
                // câmera saiu
            }
            ws.close();
            up.cancel(true);
        } finally {
            open.remove(cam);
            closeQuietly(cam);
            if (tunnels.decrementAndGet() == 0) status("Câmera desconectada");
        }
    }

    static int parsePort(String s) {
        try {
            return s == null ? -1 : Integer.parseInt(s);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    static void closeQuietly(java.io.Closeable c) {
        try {
            c.close();
        } catch (IOException e) {
            // nada
        }
    }

    // ---------- HTTP mínimo (só o pedido de upgrade) ----------

    static final class Http {
        String path;
        final Map<String, String> query = new HashMap<String, String>();
        final Map<String, String> headers = new HashMap<String, String>();

        static Http read(InputStream in) throws IOException {
            StringBuilder sb = new StringBuilder();
            int c;
            while ((c = in.read()) != -1) {
                sb.append((char) c);
                if (sb.length() > 8192) return null;
                int n = sb.length();
                if (n >= 4 && sb.charAt(n - 1) == '\n' && sb.charAt(n - 2) == '\r' && sb.charAt(n - 3) == '\n' && sb.charAt(n - 4) == '\r') break;
            }
            String[] lines = sb.toString().split("\r\n");
            if (lines.length == 0) return null;
            String[] first = lines[0].split(" ");
            if (first.length < 2 || !"GET".equals(first[0])) return null;
            Http h = new Http();
            String target = first[1];
            int qi = target.indexOf('?');
            h.path = qi < 0 ? target : target.substring(0, qi);
            if (qi >= 0) {
                for (String kv : target.substring(qi + 1).split("&")) {
                    int e = kv.indexOf('=');
                    if (e <= 0) continue;
                    h.query.put(URLDecoder.decode(kv.substring(0, e), "UTF-8"), URLDecoder.decode(kv.substring(e + 1), "UTF-8"));
                }
            }
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) h.headers.put(lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT), lines[i].substring(colon + 1).trim());
            }
            return h;
        }

        static void plain(OutputStream out, int code, String reason, String body) throws IOException {
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + b.length
                + "\r\nConnection: close\r\n\r\n";
            out.write(head.getBytes(StandardCharsets.US_ASCII));
            out.write(b);
            out.flush();
        }
    }

    static final class Json {
        static String str(String s) {
            StringBuilder sb = new StringBuilder("\"");
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '"' || c == '\\') sb.append('\\').append(c);
                else if (c < 0x20) sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                else sb.append(c);
            }
            return sb.append('"').toString();
        }
    }

    /** Procura a câmera: primeiro os palpites (último IP, 192.168.122.1), depois as redes do aparelho. */
    static final class Scanner {
        private final Net net;

        Scanner(Net net) {
            this.net = net;
        }

        List<String> find(final int port, List<String> hints) {
            List<InetAddress> first = new ArrayList<InetAddress>();
            for (String h : hints) {
                InetAddress a = Addresses.parseLocal(h);
                if (a != null && !first.contains(a)) first.add(a);
            }
            List<String> found = probe(first, port, 1500);
            if (!found.isEmpty()) return found;
            List<InetAddress> rest = new ArrayList<InetAddress>();
            for (Iface i : net.interfaces()) {
                if (i.address.isLoopbackAddress()) continue;
                for (InetAddress a : Addresses.subnetHosts(i.address, i.prefix)) if (!first.contains(a) && !rest.contains(a)) rest.add(a);
            }
            return probe(rest, port, 800);
        }

        private List<String> probe(List<InetAddress> addrs, final int port, final int timeoutMs) {
            final List<String> found = Collections.synchronizedList(new ArrayList<String>());
            if (addrs.isEmpty()) return found;
            ExecutorService ex = Executors.newFixedThreadPool(Math.min(64, addrs.size()));
            for (final InetAddress a : addrs) {
                ex.execute(new Runnable() {
                    public void run() {
                        try {
                            Socket s = net.connect(a, port, timeoutMs);
                            closeQuietly(s);
                            found.add(a.getHostAddress());
                        } catch (IOException e) {
                            // não é câmera
                        }
                    }
                });
            }
            ex.shutdown();
            try {
                ex.awaitTermination(timeoutMs * (addrs.size() / 64 + 2L) + 2000, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            ex.shutdownNow();
            // A ordem dos palpites importa: devolve na ordem pedida.
            List<String> ordered = new ArrayList<String>();
            for (InetAddress a : addrs) if (found.contains(a.getHostAddress())) ordered.add(a.getHostAddress());
            return ordered;
        }
    }
}
