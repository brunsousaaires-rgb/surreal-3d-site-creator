package io.github.twb.core;

import java.util.Arrays;

/**
 * Lê a pele na imagem da câmera. Peles claras e escuras diferem muito em claridade e pouco em matiz:
 * no plano de crominância caem todas perto da mesma reta (a "linha da pele" do vetorscópio). Mais
 * verde ou magenta tira a pele da reta; mais quente ou frio anda quase ao longo dela. Por isso dá
 * para acertar o G-M pelo rosto sem saber o Kelvin.
 */
public final class Skin {
    /** Matiz da pele no plano Cb-Cr, em graus (média das duas peles da ColorChecker). */
    public static final double LINE = 126;
    /** Quanto uma casa de G-M muda o verde da imagem, em logaritmo. Estimativa. */
    static final double PER_STEP = 0.028;

    public double angle;
    /** Casas de G-M a somar para a pele cair na linha: positivo = mais verde. */
    public double steps;

    private Skin() {}

    /**
     * @param x,y meio dos olhos, em pontos; ou o centro da área, sem rosto
     * @param eyes distância entre os olhos; 0 = sem rosto, usa um círculo de raio `radius`
     */
    public static Skin read(Calibrator.Picture p, double x, double y, double eyes, double radius, double line) throws CameraException {
        double[][] spots = eyes > 0
                ? new double[][] {{x - 0.52 * eyes, y + 0.72 * eyes, 0.2 * eyes}, {x + 0.52 * eyes, y + 0.72 * eyes, 0.2 * eyes}, {x, y - 0.6 * eyes, 0.2 * eyes}}
                : new double[][] {{x, y, radius}};
        int[] sum = {0, 0, 0};
        int[][] seen = new int[3][256];
        int n = 0;
        int all = 0;
        for (double[] s : spots) {
            int r = (int) Math.max(2, s[2]);
            for (int j = Math.max(0, (int) s[1] - r); j <= Math.min(p.height - 1, (int) s[1] + r); j++) {
                for (int i = Math.max(0, (int) s[0] - r); i <= Math.min(p.width - 1, (int) s[0] + r); i++) {
                    if ((i - s[0]) * (i - s[0]) + (j - s[1]) * (j - s[1]) > r * r) continue;
                    all++;
                    int v = p.px[j * p.width + i];
                    int red = v >> 16 & 255;
                    int green = v >> 8 & 255;
                    int blue = v & 255;
                    int hi = Math.max(red, Math.max(green, blue));
                    // Fora: brilho estourado, sombra, e o que não tem cor de pele nem com um desvio grande.
                    if (hi > 250 || hi < 28 || red < blue * 1.04 || red < green * 0.86) continue;
                    seen[0][red]++;
                    seen[1][green]++;
                    seen[2][blue]++;
                    n++;
                }
            }
        }
        if (all == 0 || n < all * 0.35) throw new CameraException(eyes > 0
                ? "O rosto está escuro ou estourado demais para ler a pele. Melhore a luz nele e tente de novo."
                : "Não achei um rosto. Aproxime a câmera ou deixe a pele da pessoa no círculo do meio e tente de novo.");
        for (int c = 0; c < 3; c++) {
            int acc = 0;
            while (acc < n / 2 && sum[c] < 255) acc += seen[c][++sum[c]];
        }
        Skin s = new Skin();
        double[] uv = chroma(sum[0], sum[1], sum[2]);
        if (Math.hypot(uv[0], uv[1]) < 5) throw new CameraException("A pele saiu quase sem cor na imagem da câmera. Meça a luz antes ou melhore a luz no rosto.");
        s.angle = Math.toDegrees(Math.atan2(uv[1], uv[0]));
        double lo = -0.35;
        double hi = 0.35;
        for (int i = 0; i < 30; i++) {
            double m = (lo + hi) / 2;
            double[] c = chroma(sum[0], sum[1] * Math.exp(m), sum[2]);
            // Mais verde sempre gira a pele para o mesmo lado.
            if (angle(c) < line) lo = m;
            else hi = m;
        }
        s.steps = Math.max(-5, Math.min(5, (lo + hi) / 2 / PER_STEP));
        return s;
    }

    private static double angle(double[] c) {
        double a = Math.toDegrees(Math.atan2(c[1], c[0]));
        return a < -60 ? a + 360 : a;
    }

    private static double[] chroma(double r, double g, double b) {
        return new double[] {-0.1687 * r - 0.3313 * g + 0.5 * b, 0.5 * r - 0.4187 * g - 0.0813 * b};
    }

    /** A do meio, para juntar as leituras de alguns quadros. */
    public static Skin median(java.util.List<Skin> l) {
        Skin[] a = l.toArray(new Skin[0]);
        Arrays.sort(a, new java.util.Comparator<Skin>() {
            @Override
            public int compare(Skin p, Skin q) {
                return Double.compare(p.steps, q.steps);
            }
        });
        return a[a.length / 2];
    }
}
