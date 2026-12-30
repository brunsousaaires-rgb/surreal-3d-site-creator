import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * ZV-E10 simulada (PTP/IP). Imita o que complica a vida real: valores que só mudam um instante
 * depois da resposta, Kelvin bloqueado fora do modo Temp./filtro, bytes picados e pings.
 */
class FakeCamera {
    final ServerSocket server;
    final List<String> writes = Collections.synchronizedList(new ArrayList<String>());
    volatile int wb = 0x0002; // AWB
    volatile int kelvin = 5500;
    volatile int gm = 0xC0;
    volatile int ab = 0xC0 + 8;
    volatile int dest = 0x0011;
    volatile int delayMs = 120;
    volatile boolean locked; // aceita e ignora, como em Auto inteligente
    volatile boolean pcRemote = true;
    /** "Conexão com smartphone": o cartão aparece (em PC Remoto, não). */
    volatile boolean smart;
    /** O cartão aparece numa sessão comum; se não, só depois do pedido da Sony. */
    volatile boolean plainCard = true;
    /** Na "Conexão com smartphone", aceita também o controle. */
    volatile boolean smartControl = true;
    volatile int slowMs;
    /** Aceita pedir só os arquivos de um formato. */
    volatile boolean byFormat = true;
    /** Quantas vezes perguntaram por um arquivo. */
    volatile int infos;
    /** Pedido da pasta inteira: null = não conhece, ok, erro, errado (dados que não batem), nada, trava. */
    volatile String bulk;
    volatile boolean smallSheet;

    private static int parent(int handle) {
        return handle < 0x20000 ? 0 : 0x10000 + (handle >> 16);
    }
    final java.util.Map<Integer, Obj> card = new java.util.TreeMap<Integer, Obj>();
    private String session = "";
    private boolean transfer;
    volatile boolean requirePairing;
    volatile boolean noTint;
    volatile boolean verbose;
    /** A luz de verdade diante da câmera: com este balanço a folha branca sai neutra. */
    volatile int lightK = 4300;
    volatile double lightGm = -1;
    volatile int paper = 165;
    volatile boolean noLive;
    private int liveCalls;
    volatile int busyReplies;
    volatile int pongs;
    volatile boolean closedCleanly;
    private volatile Socket cmd;
    private volatile Socket evt;
    private int phase;

    FakeCamera(int port) throws IOException {
        server = new ServerSocket(port, 10, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket s = server.accept();
                    Thread c = new Thread(() -> serve(s));
                    c.setDaemon(true);
                    c.start();
                } catch (IOException e) {
                    return;
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    static class Obj {
        int handle;
        int format;
        String name;
        String date;
        byte[] data;
        byte[] thumb;
        byte[] sonyThumb;
        byte[] preview;
        boolean huge; // finge 4 GB ou mais: o campo normal do tamanho não basta
    }

    Obj add(int handle, int format, String name, String date, byte[] data) {
        Obj o = new Obj();
        o.handle = handle;
        o.format = format;
        o.name = name;
        o.date = date;
        o.data = data;
        card.put(handle, o);
        return o;
    }

    static byte[] picture(int w, int h, float hue, String text) throws IOException {
        java.awt.image.BufferedImage im = new java.awt.image.BufferedImage(w, h, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.awt.Graphics2D g = im.createGraphics();
        g.setPaint(new java.awt.GradientPaint(0, 0, java.awt.Color.getHSBColor(hue, .5f, .95f), w, h, java.awt.Color.getHSBColor(hue + .12f, .8f, .35f)));
        g.fillRect(0, 0, w, h);
        g.setColor(java.awt.Color.WHITE);
        g.fillOval(w / 3, h / 4, h / 2, h / 2);
        g.setFont(g.getFont().deriveFont(h / 6f));
        g.drawString(text, w / 20f, h * .95f);
        g.dispose();
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(im, "jpg", o);
        return o.toByteArray();
    }

    /** Um cartão como o da ZV-E10: pastas, JPEG, RAW, vídeos, miniatura do vídeo num arquivo ao lado, XML e proxy. */
    void fillCard() throws IOException {
        smart = true;
        add(0x10001, 0x3001, "DCIM", "", new byte[0]);
        add(0x10002, 0x3001, "100MSDCF", "", new byte[0]);
        for (int i = 1; i <= 14; i++) {
            String n = String.format("DSC%05d", i);
            Obj o = add(0x20000 + i, 0x3801, n + ".JPG", String.format("202612%02dT1530%02d", i < 9 ? 28 : 29, i), picture(1200, 800, i / 14f, n));
            o.thumb = picture(160, 120, i / 14f, "" + i);
            o.sonyThumb = i == 13 ? picture(120, 160, i / 14f, "" + i) : o.thumb;
            o.preview = picture(810, 540, i / 14f, n);
        }
        byte[] raw = new byte[3 << 20];
        new java.util.Random(7).nextBytes(raw);
        add(0x20020, 0xB101, "DSC00014.ARW", "20261229T153014", raw).thumb = card.get(0x2000e).thumb;
        byte[] clip = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("test/amostra.mp4"));
        add(0x30001, 0xB982, "C0001.MP4", "20261229T160000", clip);
        add(0x30002, 0xB982, "C0002.MP4", "20261230T090000", clip).thumb = picture(160, 120, .6f, "C2");
        add(0x30003, 0x3000, "C0001M01.XML", "20261229T160000", new byte[900]);
        add(0x30004, 0x3801, "C0001T01.JPG", "20261229T160000", picture(160, 90, .1f, "C1"));
        add(0x30005, 0xB982, "C0002S03.MP4", "20261230T090000", clip);
    }

    int port() {
        return server.getLocalPort();
    }

    void drop() throws IOException {
        if (cmd != null) cmd.close();
        if (evt != null) evt.close();
    }

    static class W {
        final ByteArrayOutputStream o = new ByteArrayOutputStream();

        W n(long v, int size) {
            for (int i = 0; i < size; i++) o.write((int) (v >> (8 * i)));
            return this;
        }

        W str(String s) {
            n(s.length() + 1, 1);
            for (char c : (s + "\0").toCharArray()) n(c, 2);
            return this;
        }

        W arr(int... v) {
            n(v.length, 4);
            for (int x : v) n(x, 2);
            return this;
        }

        W raw(byte[] b) {
            o.write(b, 0, b.length);
            return this;
        }

        byte[] b() {
            return o.toByteArray();
        }
    }

    private static void send(Socket s, int type, byte[] body) throws IOException {
        byte[] p = new W().n(8 + body.length, 4).n(type, 4).raw(body).b();
        int[] cut = {3, 7, 50, 1000};
        for (int o = 0, i = 0; o < p.length; i++) {
            int n = Math.min(p.length - o, cut[i % 4]);
            s.getOutputStream().write(p, o, n);
            s.getOutputStream().flush();
            o += n;
        }
    }

    private void serve(Socket s) {
        try {
            DataInputStream in = new DataInputStream(s.getInputStream());
            int op = 0;
            int tid = 0;
            int[] params = {};
            while (true) {
                byte[] h = new byte[8];
                in.readFully(h);
                ByteBuffer hb = ByteBuffer.wrap(h).order(ByteOrder.LITTLE_ENDIAN);
                byte[] body = new byte[hb.getInt() - 8];
                int type = hb.getInt();
                in.readFully(body);
                ByteBuffer b = ByteBuffer.wrap(body).order(ByteOrder.LITTLE_ENDIAN);
                if (type == 1) {
                    if (requirePairing) {
                        send(s, 5, new W().n(1, 4).b());
                        s.close();
                        return;
                    }
                    if (smart && cmd != null) { // só um aplicativo por vez
                        send(s, 5, new W().n(2, 4).b());
                        s.close();
                        return;
                    }
                    cmd = s;
                    phase = 0;
                    session = "";
                    transfer = false;
                    W w = new W().n(7, 4).raw(new byte[16]);
                    for (char c : "ZV-E10\0".toCharArray()) w.n(c, 2);
                    send(s, 2, w.n(0x10000, 4).b());
                } else if (type == 3) {
                    if (b.getInt() != 7) throw new IOException("conexão errada");
                    evt = s;
                    send(s, 4, new byte[0]);
                    send(s, 13, new byte[0]);
                } else if (type == 14) {
                    pongs++;
                } else if (type == 6) {
                    int dataPhase = b.getInt();
                    op = b.getShort() & 0xffff;
                    tid = b.getInt();
                    params = new int[b.remaining() / 4];
                    for (int i = 0; i < params.length; i++) params[i] = b.getInt();
                    if (dataPhase == 1) handle(s, op, tid, params, null);
                } else if (type == 9) {
                    // tamanho anunciado; o EndData traz tudo
                } else if (type == 12) {
                    b.getInt();
                    byte[] d = new byte[b.remaining()];
                    b.get(d);
                    handle(s, op, tid, params, d);
                }
            }
        } catch (IOException e) {
            // cliente saiu
        } finally {
            if (s == cmd) cmd = null;
        }
    }

    private void later(Runnable r) {
        Thread t = new Thread(() -> {
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException e) {
                return;
            }
            r.run();
        });
        t.setDaemon(true);
        t.start();
    }

    private void handle(Socket s, int op, int tid, int[] p, byte[] in) throws IOException {
        byte[] out = null;
        int rc = 0x2001;
        switch (op) {
            case 0x1001:
                W w = new W().n(100, 2).n(0x11, 4).n(100, 2).str("Sony PTP Extensions").n(0, 2);
                if (smart) w = w.arr(0x1001, 0x1002, 0x1003, 0x1004, 0x1005, 0x1007, 0x1008, 0x1009, 0x100a, 0x9201, 0x9202, 0x9205, 0x9209, 0x9210, 0x9212, 0x9801, 0x9803, bulk == null ? 0x9803 : 0x9805);
                else w = pcRemote ? w.arr(0x1001, 0x1002, 0x1008, 0x1009, 0x9201, 0x9202, 0x9205, 0x9209) : w.arr(0x1001, 0x1002);
                out = w.arr(0xc201).arr(0x5005).arr().arr(0x3801).str("Sony Corporation").str("ZV-E10").str("2.02").str("123").b();
                break;
            case 0x1002:
                if (tid != 0) rc = 0x2005;
                session = "comum";
                if (verbose) System.out.println("SESSAO");
                break;
            case 0x1003:
                closedCleanly = true;
                session = "";
                break;
            case 0x9210:
                if (!smart) rc = 0x2005;
                else if (!session.isEmpty()) rc = 0x201e;
                else session = p[1] == 1 ? "cartao" : "controle";
                phase = 0;
                break;
            case 0x9212:
                if (!session.equals("cartao") || phase != 3) rc = 0x2002;
                else transfer = p[1] == 1;
                break;
            case 0x1004:
                if (smart && (plainCard ? session.equals("comum") : transfer)) out = new W().n(2, 4).n(0x10001, 4).n(0x20000, 4).b();
                else rc = 0x2013;
                break;
            case 0x1005:
                out = new W().n(4, 2).n(3, 2).n(0, 2).n(64L << 30, 8).n(1L << 30, 8).n(0, 4).str("").str("").b();
                break;
            case 0x1007: {
                if (p[1] != 0 && !byFormat) {
                    rc = 0x2014;
                    break;
                }
                if (verbose) System.out.println("LISTA");
                java.util.List<Integer> hs = new java.util.ArrayList<Integer>();
                for (Obj o : card.values()) if (p[1] == 0 || o.format == p[1]) hs.add(o.handle);
                W hw = new W().n(hs.size(), 4);
                for (int h : hs) hw.n(h, 4);
                out = hw.b();
                break;
            }
            case 0x100a:
                if (!card.containsKey(p[0])) rc = 0x2009;
                else if (card.get(p[0]).thumb == null) rc = 0x2010;
                else out = card.get(p[0]).thumb;
                break;
            case 0x9803: {
                Obj o = card.get(p[0]);
                byte[] v = o == null ? null : p[1] == 0xd8b1 ? o.sonyThumb : p[1] == 0xd8b0 ? o.preview : null;
                if (o != null && p[1] == 0xdc04) out = new W().n(o.data.length, 8).b();
                else if (v == null) rc = 0xa80a;
                else out = new W().n(v.length, 4).raw(v).b();
                break;
            }
            case 0x9805: {
                if (bulk == null || bulk.equals("erro") || p[2] != -1 || p[4] != 1) {
                    rc = 0xa807;
                    break;
                }
                if (bulk.equals("trava")) return;
                W all = new W();
                int n = 0;
                for (Obj o : card.values()) {
                    if (parent(o.handle) != p[0] || bulk.equals("nada")) continue;
                    all.n(o.handle, 4).n(0xdc01, 2).n(6, 2).n(0x10001, 4);
                    all.n(o.handle, 4).n(0xdc02, 2).n(4, 2).n(o.format, 2);
                    all.n(o.handle, 4).n(0xdc03, 2).n(4, 2).n(0, 2);
                    all.n(o.handle, 4).n(0xdc04, 2).n(8, 2).n(o.data.length + (bulk.equals("errado") ? 1 : 0), 8);
                    all.n(o.handle, 4).n(0xdc41, 2).n(0x4002, 2).n(3, 4).n(0, 3);
                    all.n(o.handle, 4).n(0xdc07, 2).n(0xffff, 2).str(o.name);
                    all.n(o.handle, 4).n(0xdc08, 2).n(0xffff, 2).str(o.date + ".0-0300");
                    n += 7;
                }
                out = new W().n(n, 4).raw(all.b()).b();
                break;
            }
            case 0x9201:
                if (p[0] != phase + 1) rc = 0x2002;
                phase = p[0];
                out = new byte[8];
                break;
            case 0x9202:
                out = new W().n(0x12c, 2).arr(0x5005, 0xd20f).arr(0xd2c1).b();
                break;
            case 0x9209:
                out = smart && (!smartControl || !session.equals("controle")) ? new byte[8] : props();
                break;
            case 0x1008:
                if (card.containsKey(p[0])) {
                    infos++;
                    if (verbose) System.out.println("PERGUNTA");
                    Obj o = card.get(p[0]);
                    out = new W().n(0x10001, 4).n(o.format, 2).n(0, 2).n(o.huge ? 0xffffffffL : o.data.length, 4).raw(new byte[26]).n(parent(o.handle), 4).raw(new byte[10]).str(o.name).str(o.date).str("").b();
                    break;
                }
                if (p[0] != 0xffffc002 || noLive) rc = 0x2009;
                else if (++liveCalls % 5 == 0) rc = 0x200f; // "rápido demais"
                else out = new byte[64];
                break;
            case 0x1009:
                if (card.containsKey(p[0])) {
                    big(s, tid, card.get(p[0]).data);
                    send(s, 7, new W().n(rc, 2).n(tid, 4).b());
                    return;
                }
                if (p[0] != 0xffffc002 || noLive) rc = 0x2009;
                else out = liveView();
                break;
            case 0x9205: {
                if (busyReplies > 0) {
                    busyReplies--;
                    rc = 0x2019;
                    break;
                }
                int v = 0;
                for (int i = 0; i < in.length; i++) v |= (in[i] & 0xff) << (8 * i);
                final int value = v;
                writes.add(String.format("%04X=%d/%d", p[0], value, in.length));
                if (verbose) System.out.println("RECEBIDO " + writes.get(writes.size() - 1));
                if (locked) break;
                if (p[0] == 0x5005) later(() -> wb = value);
                else if (p[0] == 0xd20f) {
                    if (wb != 0x8012) rc = 0x200f;
                    else later(() -> kelvin = value);
                } else if (p[0] == 0xd210) later(() -> gm = value);
                else if (p[0] == 0xd21c) later(() -> ab = value);
                else if (p[0] == 0xd222) dest = value;
                else rc = 0x200a;
                break;
            }
            default:
                rc = 0x2005;
        }
        if (out != null) {
            send(s, 9, new W().n(tid, 4).n(out.length, 8).b());
            int half = out.length / 2;
            send(s, 10, new W().n(tid, 4).raw(java.util.Arrays.copyOfRange(out, 0, half)).b());
            send(s, 12, new W().n(tid, 4).raw(java.util.Arrays.copyOfRange(out, half, out.length)).b());
        }
        send(s, 7, new W().n(rc, 2).n(tid, 4).b());
    }

    /** O arquivo inteiro num pacote só, como a câmera faz. */
    private void big(Socket s, int tid, byte[] d) throws IOException {
        send(s, 9, new W().n(tid, 4).n(d.length, 8).b());
        java.io.OutputStream o = s.getOutputStream();
        o.write(new W().n(12 + (long) d.length, 4).n(12, 4).n(tid, 4).b());
        for (int i = 0; i < d.length; i += 65536) {
            o.write(d, i, Math.min(65536, d.length - i));
            if (slowMs > 0) {
                try {
                    Thread.sleep(slowMs);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }
        o.flush();
    }

    /** Folha branca no centro e fundo colorido em volta, com a cor que o balanço atual daria. */
    private byte[] liveView() throws IOException {
        // Quem testa cria este arquivo para a câmera mostrar uma pessoa. Retrato da NASA, em domínio público (scikit-image).
        if (verbose && new java.io.File("build/rosto").exists()) {
            byte[] j = java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("test/rosto.jpg"));
            return new W().n(136, 4).n(j.length, 4).raw(new byte[128]).raw(j).raw(new byte[50]).b();
        }
        double warm = wb == 0x8012 ? 0.0045 * (1e6 / lightK - 1e6 / kelvin) + 0.006 * (ab - 0xC0) / 4.0 : 0.05;
        double green = 0.028 * ((gm - 0xC0) / 4.0 - lightGm) + 0.00025 * (1e6 / lightK - 1e6 / kelvin);
        double[] c = {Math.exp(warm / 2 - green / 3), Math.exp(green * 2 / 3), Math.exp(-warm / 2 - green / 3)};
        java.awt.image.BufferedImage im = new java.awt.image.BufferedImage(640, 360, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.util.Random rnd = new java.util.Random(liveCalls);
        for (int y = 0; y < 360; y++) {
            for (int x = 0; x < 640; x++) {
                boolean sheet = smallSheet ? x > 270 && x < 380 && y > 130 && y < 240 : x > 170 && x < 470 && y > 60 && y < 300;
                int v = 0;
                for (int i = 0; i < 3; i++) {
                    double base = sheet ? smallSheet ? paper - (x - 270) * .25 : paper : new int[] {150, 70, 40}[i];
                    v = v << 8 | (int) Math.max(0, Math.min(255, base * c[i] + rnd.nextGaussian() * 4));
                }
                im.setRGB(x, y, v);
            }
        }
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(im, "jpg", jpeg);
        return new W().n(136, 4).n(jpeg.size(), 4).raw(new byte[128]).raw(jpeg.toByteArray()).raw(new byte[50]).b();
    }

    byte[] props() {
        W w = new W().n(8, 4).n(0, 4);
        w.n(0x5005, 2).n(4, 2).n(1, 1).n(1, 1).n(2, 2).n(wb, 2).n(2, 1);
        w.n(3, 2).n(2, 2).n(4, 2).n(0x8012, 2).n(3, 2).n(2, 2).n(4, 2).n(0x8012, 2); // com a 2ª lista
        w.n(0xd20d, 2).n(6, 2).n(0, 1).n(1, 1).n(0, 4).n(1 << 16 | 50, 4).n(0, 1);
        w.n(0xd218, 2).n(1, 2).n(0, 1).n(2, 1).n(0, 1).n(18, 1).n(0, 1);
        if (!verbose) w.n(0xd24a, 2).n(6, 2).n(0, 1).n(2, 1).n(0, 4).n(5400, 4).n(0, 1);
        w.n(0xd225, 2).n(0xffff, 2).n(0, 1).n(1, 1).n(0, 1).str("1/50").n(0, 1); // um texto no meio da lista
        w.n(0xd2c1, 2).n(0x4004, 2).n(0, 1).n(1, 1).arr(1, 2).arr(3).n(0, 1);
        w.n(0xd20f, 2).n(4, 2).n(1, 1).n(wb == 0x8012 ? 1 : 0, 1).n(5500, 2).n(kelvin, 2).n(1, 1).n(2500, 2).n(9900, 2).n(100, 2);
        if (!noTint) {
            w.n(0xd210, 2).n(2, 2).n(1, 1).n(1, 1).n(0xC0, 1).n(gm, 1).n(1, 1).n(0xA4, 1).n(0xDC, 1).n(1, 1);
            w.n(0xd21c, 2).n(2, 2).n(1, 1).n(1, 1).n(0xC0, 1).n(ab, 1).n(1, 1).n(0xA4, 1).n(0xDC, 1).n(2, 1);
        }
        w.n(0xd222, 2).n(4, 2).n(1, 1).n(1, 1).n(17, 2).n(dest, 2).n(2, 1).n(3, 2).n(1, 2).n(17, 2).n(16, 2);
        return w.b();
    }

    public static void main(String[] a) throws Exception {
        FakeCamera c = new FakeCamera(15740);
        c.verbose = true;
        c.fillCard();
        System.out.println("ZV-E10 simulada em 127.0.0.1:" + c.port());
        java.io.File drop = new java.io.File("build/derrubar"); // quem testa cria este arquivo para a conexão cair
        drop.delete();
        while (true) {
            Thread.sleep(300);
            if (!drop.delete()) continue;
            System.out.println("CAIU");
            c.drop();
        }
    }
}
