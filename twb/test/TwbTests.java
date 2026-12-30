import io.github.twb.core.Calibrator;
import io.github.twb.core.CameraException;
import io.github.twb.core.CardList;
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

    /** Como no celular: confirma na hora cada pacote recebido. */
    static class Quick implements PtpIp.Connector {
        final int port;

        Quick(int port) {
            this.port = port;
        }

        @Override
        public Socket connect() throws java.io.IOException {
            return new Socket("127.0.0.1", port);
        }

        @Override
        public void hurry(Socket s) {
            try {
                s.setOption(jdk.net.ExtendedSocketOptions.TCP_QUICKACK, true);
            } catch (java.io.IOException | UnsupportedOperationException e) {
                // sistema sem a opção
            }
        }
    }

    static SonyCard openCard(FakeCamera f) throws Exception {
        Thread.sleep(60); // a câmera simulada só aceita uma conexão por vez
        PtpIp p = new PtpIp(new Quick(f.port()), new byte[16], "TWB");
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

    /** Lê com o cartão grande até o tipo pedido acabar (ou tudo) e devolve os nomes na ordem em que chegaram. */
    static java.util.List<String> read(CardList l, SonyCard c, String want, boolean all) throws Exception {
        java.util.List<String> names = new java.util.ArrayList<>();
        while (all ? !l.complete() : !l.done(want)) for (SonyCard.Item i : l.more(c, want, 12)) names.add(i.name);
        return names;
    }

    static void list() throws Exception {
        System.out.println("Lista do cartão");
        FakeCamera f = new FakeCamera(0);
        f.smart = true;
        byte[] b = new byte[10];
        // 900 fotos em 9 dias e 100 vídeos (com XML e miniatura) nos mesmos dias, em pastas separadas
        for (int i = 0; i < 900; i++) f.add(0x20000 + i, 0x3801, String.format("DSC%05d.JPG", i), String.format("202612%02dT12%02d%02d", 10 + i / 100, i % 100 / 60, i % 60), b);
        for (int i = 0; i < 100; i++) {
            String day = String.format("202612%02dT13%02d00", 10 + i * 9 / 100, i % 60);
            f.add(0x30000 + i * 2, 0xB982, String.format("C%04d.MP4", i), day, b);
            f.add(0x30001 + i * 2, 0x3000, String.format("C%04dM01.XML", i), day, b);
            f.add(0x40000 + i, 0x3801, String.format("C%04dT01.JPG", i), day, b);
        }
        java.io.File dir = java.nio.file.Files.createTempDirectory("twb").toFile();
        folders(f, dir);
        StringBuilder log = new StringBuilder();
        for (boolean byFormat : new boolean[] {true, false}) {
            f.byFormat = byFormat;
            String how = byFormat ? "" : " (câmera que não separa por tipo)";
            SonyCard c = openCard(f);
            CardList l = new CardList(new java.io.File(dir, "a" + byFormat), log::append);
            ok(l.open(c).isEmpty() && !l.done("video"), "cartão novo: nada conhecido" + how);
            f.infos = 0;
            java.util.List<String> v = new java.util.ArrayList<>();
            while (v.size() < 100) for (SonyCard.Item i : l.more(c, "video", 12)) if (i.kind.equals("video")) v.add(i.name);
            ok(f.infos <= (byFormat ? 112 : 420), "vídeos primeiro: os 100 em " + f.infos + " leituras de 1200" + how);
            if (byFormat) ok(l.done("video") && !l.done("") && l.total("video") == 100 && l.read("video") == 100 && l.total("foto") == 1100, "sabe quando os vídeos acabaram");
            long t = System.nanoTime();
            int before = f.infos;
            read(l, c, "video", true);
            double each = (System.nanoTime() - t) / 1e6 / (f.infos - before);
            ok(each < 10, String.format("cada arquivo em %.1f ms, sem a espera de 40 ms da confirmação", each));
            ok(l.complete() && l.done("") && l.read("") == 1200 && f.infos == 1200, "depois lê o resto, uma vez cada" + how);

            f.infos = 0;
            CardList again = new CardList(new java.io.File(dir, "a" + byFormat), log::append);
            int n = again.open(c).size();
            ok(n == 1000 && again.complete() && f.infos <= 6, "na outra vez já conhece os 1000, com " + f.infos + " leituras" + how);
            c.close();
            Thread.sleep(60);
        }
        f.byFormat = true;
        SonyCard c = openCard(f);
        java.io.File a = new java.io.File(dir, "b");
        CardList l = new CardList(a, log::append);
        l.open(c);
        java.util.List<String> first = new java.util.ArrayList<>();
        for (int i = 0; i < 12; i++) for (SonyCard.Item i2 : l.more(c, "", 12)) first.add(i2.date.substring(0, 8));
        java.util.List<String> sorted = new java.util.ArrayList<>(first);
        sorted.sort(java.util.Comparator.reverseOrder());
        ok(first.equals(sorted) && first.get(0).equals("20261218"), "em Tudo, fotos e vídeos chegam do dia mais novo para o mais antigo");
        ok(new CardList(a, log::append).open(c).size() == first.size(), "interrompida, continua de onde parou");
        java.nio.file.Files.write(a.listFiles()[0].toPath(), "20001\t3801\t1".getBytes(), java.nio.file.StandardOpenOption.APPEND);
        l = new CardList(a, log::append);
        l.open(c);
        read(l, c, "foto", false);
        ok(l.done("foto") && !l.done("video"), "fotos primeiro");
        read(l, c, "", true);
        ok(new CardList(a, log::append).open(c).size() == 1000, "gravação cortada no meio não estraga a lista");

        f.add(0x20900, 0x3801, "DSC00900.JPG", "20261230T120000", b);
        f.card.remove(0x20005);
        f.infos = 0;
        l = new CardList(a, log::append);
        int known = l.open(c).size();
        java.util.List<String> fresh = read(l, c, "", true);
        ok(known == 999 && fresh.equals(java.util.Arrays.asList("DSC00900.JPG")) && f.infos <= 7, "foto nova e foto apagada: só lê a nova");
        for (FakeCamera.Obj o : f.card.values()) o.date = o.date.replace("202612", "202711"); // formatado: mesmos números, outros arquivos
        ok(new CardList(a, log::append).open(c).isEmpty() && log.toString().contains("não é o mesmo"), "outro cartão com os mesmos números: percebe e lê tudo");
        c.close();
    }

    /** Pastas inteiras num pedido só; e, se a câmera se atrapalhar, a volta ao um a um. */
    static void folders(FakeCamera f, java.io.File dir) throws Exception {
        java.util.Set<String> all = new java.util.HashSet<>();
        for (String mode : new String[] {"ok", "erro", "errado", "nada"}) {
            f.bulk = mode;
            StringBuilder log = new StringBuilder();
            SonyCard c = openCard(f);
            CardList l = new CardList(new java.io.File(dir, "pasta-" + mode), log::append);
            l.open(c);
            f.infos = 0;
            java.util.List<String> names = read(l, c, "", true);
            if (mode.equals("ok")) {
                all.addAll(names);
                ok(names.size() == 1000 && all.size() == 1000 && f.infos == 3, "por pastas: 1200 itens com " + f.infos + " perguntas");
            } else ok(names.size() == 1000 && all.equals(new java.util.HashSet<>(names)) && f.infos == 1200, "pasta com resposta '" + mode + "': volta ao um a um");
            f.infos = 0;
            ok(new CardList(new java.io.File(dir, "pasta-" + mode), log::append).open(c).size() == 1000 && !log.toString().contains("não é o mesmo"), "e guarda igual");
            c.close();
        }
        f.bulk = "trava";
        StringBuilder log = new StringBuilder();
        SonyCard c = openCard(f);
        CardList l = new CardList(new java.io.File(dir, "trava"), log::append);
        l.open(c);
        c.folderWaitMs = 300;
        ok(fails(() -> l.more(c, "", 12)).contains("caiu") && c.isClosed(), "pasta que trava a câmera: desiste");
        SonyCard d = openCard(f);
        l.open(d);
        ok(l.more(d, "", 12).size() > 0 && !d.isClosed(), "e não tenta de novo na próxima conexão");
        d.close();
        f.bulk = null;
        Thread.sleep(60);
    }

    static Calibrator calibrator(SonyCamera c) {
        Calibrator k = new Calibrator(c, jpeg -> {
            java.awt.image.BufferedImage im = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(jpeg));
            Calibrator.Picture p = new Calibrator.Picture();
            p.width = im.getWidth();
            p.height = im.getHeight();
            p.px = im.getRGB(0, 0, p.width, p.height, null, 0, p.width);
            return p;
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
        f.paper = 40;
        f.lightK = 4300;
        f.lightGm = -1;
        Calibrator.Result dark = calibrator(c).run(5000, 0);
        near(1e6 / dark.kelvin, 1e6 / 4300, 10, "com pouca luz ainda calibra (mired)");
        near(dark.gm, -1, 0.6, "com pouca luz ainda calibra (G-M)");
        f.paper = 24;
        ok(fails(() -> calibrator(c).run(4000, 0)).contains("escura demais"), "avisa folha escura demais");
        f.paper = 165;
        f.smallSheet = true;
        near(calibrator(c).run(5000, 0).gm, -1, 0.35, "folha pequena e com sombra: calibra do mesmo jeito");
        f.smallSheet = false;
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
        list();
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
