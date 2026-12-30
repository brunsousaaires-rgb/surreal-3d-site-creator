import io.github.twb.core.Calibrator;
import io.github.twb.core.CameraException;
import io.github.twb.core.PtpIp;
import io.github.twb.core.SonyCamera;
import io.github.twb.core.SonyCard;
import io.github.twb.core.WhiteMath;
import java.net.Socket;

/** Testes sem hardware: java -ea TwbTests */
public class TwbTests {
    static int count;

    static void ok(boolean c, String what) {
        if (!c) throw new AssertionError(what);
        count++;
        System.out.println("  ok  " + what);
    }

    static void near(double got, double want, double tol, String what) {
        ok(Math.abs(got - want) <= tol, what + ": " + String.format("%.4f", got) + " (esperado " + want + " ± " + tol + ")");
    }

    static SonyCamera open(FakeCamera f) throws Exception {
        PtpIp p = new PtpIp(() -> new Socket("127.0.0.1", f.port()), new byte[16], "TWB");
        p.timeoutMs = 2000;
        SonyCamera c = new SonyCamera(p, l -> {});
        c.confirmMs = 700;
        c.connect();
        return c;
    }

    static SonyCard openCard(FakeCamera f) throws Exception {
        Thread.sleep(60); // a câmera simulada só aceita uma conexão por vez
        PtpIp p = new PtpIp(() -> new Socket("127.0.0.1", f.port()), new byte[16], "TWB");
        p.timeoutMs = 2000;
        SonyCard c = new SonyCard(p, l -> {});
        c.pollMs = 30;
        c.open();
        return c;
    }

    static SonyCard.Item item(SonyCard c, String name) throws Exception {
        for (int h : c.handles()) {
            SonyCard.Item i = c.info(h);
            if (i != null && i.name.equals(name)) return i;
        }
        return null;
    }

    static byte[] get(SonyCard c, SonyCard.Item i) throws Exception {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        c.download(i, o, null);
        return o.toByteArray();
    }

    static void card() throws Exception {
        System.out.println("Cartão");
        FakeCamera f = new FakeCamera(0);
        ok(fails(() -> openCard(f)).contains("não liberou o cartão"), "em PC Remoto, avisa que não há cartão");
        Thread.sleep(60);
        open(f).close();
        ok(true, "e o balanço continua disponível");

        f.fillCard();
        for (boolean plain : new boolean[] {true, false}) {
            f.plainCard = plain;
            SonyCard c = openCard(f);
            StringBuilder names = new StringBuilder();
            for (int h : c.handles()) {
                SonyCard.Item i = c.info(h);
                if (i != null) names.append(i.name).append(' ');
            }
            ok(names.toString().startsWith("C0002.MP4 C0001.MP4 DSC00014.ARW DSC00014.JPG DSC00013.JPG") && names.toString().split(" ").length == 17,
                    "lista fotos, RAW e vídeos, sem pastas, XML, proxy e miniaturas soltas" + (plain ? "" : " (pedindo o cartão)"));
            c.close();
        }
        SonyCard c = openCard(f);
        SonyCard.Item photo = item(c, "DSC00013.JPG");
        ok(photo.size == f.card.get(0x2000d).data.length && photo.date.equals("20261229T153013") && photo.kind.equals("foto"), "tamanho, data e tipo da foto");
        ok(java.util.Arrays.equals(c.thumb(photo), f.card.get(0x2000d).sonyThumb), "miniatura da foto já na posição certa");
        ok(java.util.Arrays.equals(c.preview(photo), f.card.get(0x2000d).preview), "prévia grande sem baixar a foto");
        ok(java.util.Arrays.equals(c.thumb(item(c, "C0002.MP4")), f.card.get(0x30002).thumb), "miniatura do vídeo pela câmera");
        ok(java.util.Arrays.equals(c.thumb(item(c, "C0001.MP4")), f.card.get(0x30004).data), "miniatura do vídeo pelo arquivo ao lado");
        ok(java.util.Arrays.equals(c.thumb(item(c, "DSC00014.ARW")), f.card.get(0x20020).thumb), "miniatura do RAW");
        ok(java.util.Arrays.equals(get(c, photo), f.card.get(0x2000d).data), "foto original idêntica");

        byte[] movie = new byte[40 << 20]; // maior que o limite de um pacote comum
        new java.util.Random(3).nextBytes(movie);
        f.add(0x30009, 0xB982, "C0009.MP4", "20261230T100000", movie).huge = true;
        SonyCard.Item big = item(c, "C0009.MP4");
        ok(big.size == movie.length, "tamanho de vídeo que não cabe no campo normal");
        long[] seen = new long[2];
        java.security.MessageDigest got = java.security.MessageDigest.getInstance("SHA-256");
        c.download(big, new java.io.OutputStream() {
            @Override
            public void write(int b) {
                got.update((byte) b);
            }

            @Override
            public void write(byte[] b, int o, int n) {
                got.update(b, o, n);
            }
        }, n -> {
            seen[0]++;
            seen[1] = n;
        });
        ok(java.util.Arrays.equals(got.digest(), java.security.MessageDigest.getInstance("SHA-256").digest(movie)), "vídeo de 40 MB idêntico");
        ok(seen[1] == movie.length && seen[0] > 100, "informa o andamento");
        c.ping();
        ok(!c.isClosed(), "a conexão continua boa depois do vídeo");

        ok(fails(() -> {
            c.download(photo, new java.io.OutputStream() {
                @Override
                public void write(int b) throws java.io.IOException {
                    throw new java.io.IOException("ENOSPC");
                }
            }, null);
            return 0;
        }).contains("não conseguiu gravar"), "celular sem espaço: explica");
        f.slowMs = 20;
        SonyCard d = openCard(f);
        SonyCard.Item slow = item(d, "C0009.MP4");
        new Thread(() -> {
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                // segue
            }
            d.abort();
        }).start();
        long t = System.nanoTime();
        ok(fails(() -> get(d, slow)).contains("caiu") && System.nanoTime() - t < 2_000_000_000L, "cancela no meio do vídeo");
        f.slowMs = 0;
        SonyCard e = openCard(f);
        ok(item(e, "C0002.MP4") != null, "volta a conectar depois de cancelar");
        e.close();

        Thread.sleep(60);
        SonyCamera s = new SonyCamera(new PtpIp(() -> new Socket("127.0.0.1", f.port()), new byte[16], "TWB"), l -> {});
        s.connect(true);
        s.apply(5200, 1);
        ok(f.kelvin == 5200 && f.gm == 0xC4 && s.hasModes(), "na mesma conexão com smartphone, o balanço também entra");
        s.close();
    }

    static Calibrator calibrator(SonyCamera c) {
        Calibrator k = new Calibrator(c, jpeg -> {
            java.awt.image.BufferedImage im = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(jpeg));
            int n = 0;
            double[] s = new double[3];
            double sq = 0;
            for (int y = im.getHeight() * 2 / 5; y < im.getHeight() * 3 / 5; y++) {
                for (int x = im.getWidth() * 2 / 5; x < im.getWidth() * 3 / 5; x++, n++) {
                    int v = im.getRGB(x, y);
                    s[0] += v >> 16 & 255;
                    s[1] += v >> 8 & 255;
                    s[2] += v & 255;
                    sq += (v >> 8 & 255) * (v >> 8 & 255);
                }
            }
            double g = s[1] / n;
            return new double[] {s[0] / n, g, s[2] / n, Math.sqrt(Math.max(0, sq / n - g * g))};
        }, l -> {});
        k.settleMs = 60;
        return k;
    }

    static String fails(java.util.concurrent.Callable<?> c) {
        try {
            c.call();
        } catch (CameraException e) {
            return e.getMessage();
        } catch (Exception e) {
            return "OUTRO: " + e;
        }
        return "não falhou";
    }

    public static void main(String[] a) throws Exception {
        System.out.println("Câmera");
        FakeCamera f = new FakeCamera(0);
        SonyCamera c = open(f);
        ok(c.model.equals("ZV-E10") && c.protocol == 0x12c, "identifica a ZV-E10");
        ok(f.dest == 16, "fotos só no cartão enquanto conectado");
        ok(!c.read().isKelvin(), "lê o modo atual (AWB)");
        SonyCamera.White w = c.apply(5300, 0);
        ok(f.wb == 0x8012 && f.kelvin == 5300, "sai do AWB e aplica 5300 K");
        ok(w.isKelvin() && w.kelvin == 5300 && w.warning == null, "devolve o valor lido da câmera");
        ok(f.gm == 0xC0 && f.ab == 0xC0, "zera o A-B esquecido na câmera");
        c.apply(5300, -2);
        ok(f.gm == 184, "M2 é 184, como no log da câmera real");
        ok(f.writes.contains("5005=32786/2") && f.writes.contains("D20F=5300/2"), "grava com o tamanho certo (2 bytes)");
        w = c.apply(3249, -1.5);
        ok(f.kelvin == 3200, "arredonda para o passo da câmera");
        ok(f.gm == 0xC0 - 6 && f.ab == 0xC0, "G-M de 1,5 casa e A-B zerado");
        near(w.gm, -1.5, 1e-9, "lê o G-M de volta");
        c.apply(20000, 50);
        ok(f.kelvin == 9900 && f.gm == 0xDC, "respeita os limites da câmera");
        f.busyReplies = 3;
        c.apply(4000, 0);
        ok(f.kelvin == 4000, "insiste quando a câmera responde ocupada");
        int before = f.writes.size();
        c.apply(4000, 0);
        ok(f.writes.size() == before, "não regrava o que já está certo");
        ok(f.pongs > 0, "responde ao ping");
        f.locked = true;
        ok(fails(() -> c.apply(5000, 0)).contains("não mudou"), "avisa quando a câmera aceita e não muda");
        f.locked = false;
        ok(c.apply(5000, 0).kelvin == 5000, "continua funcionando depois disso");

        for (double[] t : new double[][] {{4300, -1, 5000, -2}, {3000, 2.5, 3300, 0}, {6500, 0.5, 5200, -2}, {5600, -3, 5600, 1}}) {
            f.lightK = (int) t[0];
            f.lightGm = t[1];
            Calibrator.Result r = calibrator(c).run((int) t[2], t[3]);
            near(1e6 / r.kelvin, 1e6 / t[0], 5, "calibração acha a luz (mired), partindo de " + (int) t[2] + " K");
            near(r.gm, t[1], 0.35, "calibração acha o G-M");
        }
        f.paper = 252;
        ok(fails(() -> calibrator(c).run(4000, 0)).contains("estourada"), "avisa folha estourada");
        ok(f.kelvin == 4000 && f.gm == 0xC0, "se a calibração falha, volta ao balanço de antes");
        f.paper = 165;
        f.noLive = true;
        ok(fails(() -> calibrator(c).run(4000, 0)).contains("imagem ao vivo"), "avisa quando não há imagem ao vivo");
        c.close();
        ok(f.closedCleanly && f.dest == 0x11, "ao sair, devolve o destino das fotos");

        SonyCamera d = open(f);
        f.drop();
        ok(fails(() -> d.apply(5000, 0)).contains("caiu") && d.isClosed(), "percebe a queda da conexão");
        ok(open(f).apply(6500, 0).kelvin == 6500, "reconecta");

        FakeCamera g = new FakeCamera(0);
        g.noTint = true;
        w = open(g).apply(4500, 1);
        ok(w.kelvin == 4500 && w.warning != null, "sem G-M na câmera: Kelvin entra e o app avisa");
        g.pcRemote = false;
        ok(fails(() -> open(g)).contains("não aceita ajustes"), "explica quando a câmera não aceita ajustes");
        g.requirePairing = true;
        ok(fails(() -> open(g)).contains("Pareamento"), "explica quando falta parear");

        card();
        System.out.println("Cor");
        WhiteMath.Light l = WhiteMath.fromXy(0.4476, 0.4074);
        near(l.kelvin, 2856, 15, "luz A");
        near(l.gm, 0, 0.15, "luz A sem G-M");
        l = WhiteMath.fromXy(0.31271, 0.32902);
        near(l.kelvin, 6504, 30, "D65");
        near(l.gm, 0, 0.15, "D65 sem G-M");
        l = WhiteMath.fromXy(0.34567, 0.35850);
        near(l.kelvin, 5003, 25, "D50");
        l = WhiteMath.fromXy(0.3721, 0.3751);
        near(l.kelvin, 4230, 40, "F2 (fluorescente)");
        ok(WhiteMath.fromXy(0.35, 0.40).gm < -1, "luz esverdeada pede M");
        ok(WhiteMath.fromXy(0.35, 0.32).gm > 1, "luz magenta pede G");
        ok(WhiteMath.fromXy(0.64, 0.33) == null, "vermelho puro não é luz branca");

        // Sensor de exemplo: gera o neutro de uma luz conhecida e confere a volta.
        WhiteMath.Sensor s = new WhiteMath.Sensor();
        s.color1 = new double[] {1.0, -0.35, -0.10, -0.45, 1.30, 0.15, -0.08, 0.20, 0.55};
        s.color2 = new double[] {0.85, -0.25, -0.09, -0.42, 1.25, 0.18, -0.07, 0.17, 0.60};
        s.temp1 = 2856;
        s.temp2 = 6504;
        double[][] lights = {{0.4476, 0.4074, 2856}, {0.31271, 0.32902, 6504}};
        for (int i = 0; i < 2; i++) {
            double x = lights[i][0];
            double y = lights[i][1];
            double[] m = i == 0 ? s.color1 : s.color2;
            double[] n = new double[3];
            for (int r = 0; r < 3; r++) n[r] = 0.7 * (m[r * 3] * x / y + m[r * 3 + 1] + m[r * 3 + 2] * (1 - x - y) / y);
            near(WhiteMath.fromSensor(s, n).kelvin, lights[i][2], 30, "ida e volta pelo sensor");
        }
        System.out.println(count + " verificações passaram.");
        System.exit(0);
    }
}
