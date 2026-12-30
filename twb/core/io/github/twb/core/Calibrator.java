package io.github.twb.core;

import java.io.IOException;

/**
 * Acha o balanço que deixa uma folha branca realmente neutra na imagem da própria câmera: muda o
 * Kelvin e o G-M, olha o centro da imagem ao vivo e corrige, até R, G e B ficarem iguais. A
 * diferença para o que o celular mediu na mesma folha é a correção entre os dois.
 */
public final class Calibrator {
    /** A imagem aberta: um inteiro 0xRRGGBB por ponto. */
    public static final class Picture {
        public int[] px;
        public int width;
        public int height;
    }

    /** Abre o JPEG (cada sistema tem o seu jeito). */
    public interface Eye {
        Picture open(byte[] jpeg) throws IOException;
    }

    public static final class Result {
        public double kelvin;
        public double gm;
    }

    private static final int MIN_K = 2500;
    private static final int MAX_K = 9900;
    private static final double MAX_GM = 7;

    private final SonyCamera camera;
    private final Eye eye;
    private final SonyCamera.Log log;
    /** Tempo para a imagem ao vivo refletir a mudança. */
    public int settleMs = 450;
    /** Outra thread pode ligar para interromper. */
    public volatile boolean cancel;

    public Calibrator(SonyCamera camera, Eye eye, SonyCamera.Log log) {
        this.camera = camera;
        this.eye = eye;
        this.log = log;
    }

    /** Um balanço experimentado: x = {mired, G-M} que a câmera aceitou, e = {vermelho-azul, verde}. */
    private static final class Trial {
        double[] x;
        double[] e;
    }

    private static double[] error(double[] c) {
        return new double[] {Math.log(c[0] / c[2]), Math.log(c[1] / Math.sqrt(c[0] * c[2]))};
    }

    private Trial attempt(double mired, double gm) throws IOException {
        int k = (int) Math.max(MIN_K, Math.min(MAX_K, Math.round(1e4 / mired) * 100));
        SonyCamera.White w = camera.apply(k, Math.max(-MAX_GM, Math.min(MAX_GM, gm)));
        if (w.warning != null) throw new CameraException(w.warning);
        Trial t = new Trial();
        t.x = new double[] {1e6 / w.kelvin, w.gm};
        pause(settleMs);
        double[] before = look();
        for (int i = 0; i < 6; i++) {
            pause(70);
            double[] now = look();
            boolean still = Math.abs(now[0] - before[0]) + Math.abs(now[1] - before[1]) < 0.012;
            t.e = new double[] {(now[0] + before[0]) / 2, (now[1] + before[1]) / 2};
            if (still) break;
            before = now;
        }
        log.log(String.format(java.util.Locale.ROOT, "Calibração: %d K, G-M %+.2f → R/B %+.3f, G %+.3f", w.kelvin, w.gm, t.e[0], t.e[1]));
        return t;
    }

    private double[] look() throws IOException {
        Picture p = eye.open(camera.liveFrame());
        Sheet s = Sheet.find(p.px, p.width, p.height);
        double[] c = s.rgb;
        double hi = Math.max(c[0], Math.max(c[1], c[2]));
        double lo = Math.min(c[0], Math.min(c[1], c[2]));
        // Abaixo de 30, o JPEG arredonda a cor e a calibração erra sempre para o mesmo lado (uns 13 mired na simulação).
        String why = hi > 245 ? "A folha está estourada na ZV-E10. Escureça um pouco a exposição e tente de novo."
                : lo < 30 ? "A folha está escura demais na ZV-E10. Aumente o ISO ou abra a lente e tente de novo."
                : s.area < 0.03 ? "Não achei a folha no centro da imagem da ZV-E10. Chegue mais perto dela e tente de novo." : null;
        if (why != null) {
            log.log(String.format(java.util.Locale.ROOT, "Folha: R %.0f, G %.0f, B %.0f, %.0f%% da imagem", c[0], c[1], c[2], s.area * 100));
            throw new CameraException(why);
        }
        return error(c);
    }

    public Result run(int startK, double startGm) throws IOException {
        try {
            return solve(startK, startGm);
        } catch (IOException e) {
            if (!camera.isClosed()) camera.apply(startK, startGm);
            throw e;
        }
    }

    private Result solve(int startK, double startGm) throws IOException {
        double m0 = 1e6 / startK;
        double g0 = Math.max(-5, Math.min(5, startGm));
        Trial a = attempt(m0, g0);
        // Quanto a imagem muda com cada ajuste, medido nesta câmera e neste perfil de imagem.
        Trial k = attempt(m0 + (m0 > 250 ? -30 : 30), g0);
        Trial g = attempt(m0, g0 + (g0 > 0 ? -2 : 2));
        double dm = k.x[0] - a.x[0];
        double dg = g.x[1] - a.x[1];
        if (dm == 0 || dg == 0) throw new CameraException("A câmera não aceitou os valores da calibração.");
        double[] j = {(k.e[0] - a.e[0]) / dm, (g.e[0] - a.e[0]) / dg, (k.e[1] - a.e[1]) / dm, (g.e[1] - a.e[1]) / dg};
        // Mais mired = Kelvin menor na câmera = imagem mais azul; mais G = imagem mais verde.
        if (j[0] > -0.0005 || j[3] < 0.002) throw new CameraException("A imagem da ZV-E10 não acompanhou o balanço. Deixe a câmera e a luz paradas e tente de novo.");

        Trial best = a;
        Trial cur = a;
        for (int i = 0; i < 6; i++) {
            double[] d = step(j, cur.e);
            double m = Math.max(1e6 / MAX_K, Math.min(1e6 / MIN_K, cur.x[0] + Math.max(-90, Math.min(90, d[0]))));
            Trial n = attempt(m, cur.x[1] + Math.max(-4, Math.min(4, d[1])));
            double mx = n.x[0] - cur.x[0];
            double gx = n.x[1] - cur.x[1];
            double size = mx * mx / 225 + gx * gx; // 15 mired pesam como 1 casa
            if (size > 0.2) { // passos pequenos só trariam ruído (atualização de Broyden)
                for (int r = 0; r < 2; r++) {
                    double miss = (n.e[r] - cur.e[r] - j[r * 2] * mx - j[r * 2 + 1] * gx) / size;
                    j[r * 2] += miss * mx / 225;
                    j[r * 2 + 1] += miss * gx;
                }
            }
            if (weight(n.e) < weight(best.e)) best = n;
            cur = n;
            if (Math.abs(n.e[0]) < 0.012 && Math.abs(n.e[1]) < 0.008 || size < 0.01) break;
        }
        if (Math.abs(best.e[0]) > 0.05 || Math.abs(best.e[1]) > 0.03) {
            throw new CameraException("Não cheguei no branco. Confira se a folha está no centro da ZV-E10 e se a luz não mudou.");
        }
        // O que sobrou é menor que o passo da câmera: estima o valor exato.
        double[] d = step(j, best.e);
        Result r = new Result();
        r.kelvin = Math.max(MIN_K, Math.min(MAX_K, 1e6 / (best.x[0] + Math.max(-10, Math.min(10, d[0])))));
        r.gm = Math.max(-MAX_GM, Math.min(MAX_GM, best.x[1] + Math.max(-0.5, Math.min(0.5, d[1]))));
        log.log(String.format(java.util.Locale.ROOT, "Calibração: branco em %.0f K, G-M %+.2f", r.kelvin, r.gm));
        return r;
    }

    private static double weight(double[] e) {
        return e[0] * e[0] + 2 * e[1] * e[1];
    }

    private static double[] step(double[] j, double[] e) throws IOException {
        double det = j[0] * j[3] - j[1] * j[2];
        if (Math.abs(det) < 1e-7) throw new CameraException("A imagem da ZV-E10 não acompanhou o balanço. Tente de novo.");
        return new double[] {-(j[3] * e[0] - j[1] * e[1]) / det, -(j[0] * e[1] - j[2] * e[0]) / det};
    }

    private void pause(int ms) throws IOException {
        if (cancel) throw new CameraException("Calibração cancelada.");
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CameraException("Operação cancelada.");
        }
    }
}
