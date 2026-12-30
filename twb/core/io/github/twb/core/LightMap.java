package io.github.twb.core;

import java.util.Arrays;

/**
 * A cor da luz em cada parte da cena. Em cada área pega os pontos menos coloridos, supõe que são
 * neutros e desfaz o que o celular fez com a cor (matriz e ganhos), voltando ao que o sensor viu.
 */
public final class LightMap {
    private LightMap() {}

    /**
     * @param toSrgb matriz sensor → sRGB deste quadro
     * @param gains ganhos de balanço deste quadro (vermelho, verde, azul)
     * @param sensor matrizes de fábrica, ou null para a conta aproximada
     * @return por área, em ordem de linha; null onde não dá para dizer (escuro, estourado ou colorido)
     */
    public static WhiteMath.Light[] of(int[] px, int w, int h, int cols, int rows, double[] toSrgb, double[] gains, WhiteMath.Sensor sensor) {
        WhiteMath.Light[] out = new WhiteMath.Light[cols * rows];
        double[] back = WhiteMath.inverse(toSrgb);
        if (back == null) return out;
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                double[] rgb = grayest(px, w, c * w / cols, (c + 1) * w / cols, r * h / rows, (r + 1) * h / rows);
                if (rgb == null) continue;
                double[] raw = WhiteMath.apply(back, rgb);
                for (int i = 0; i < 3; i++) raw[i] /= gains[i];
                if (!(raw[0] > 0) || !(raw[1] > 0) || !(raw[2] > 0)) continue;
                double[] neutral = {raw[0] / raw[1], 1, raw[2] / raw[1]};
                WhiteMath.Light l = sensor != null ? WhiteMath.fromSensor(sensor, neutral) : WhiteMath.fromRgbMatrix(toSrgb, neutral);
                // Muito fora da curva da luz branca é parede ou objeto colorido, não luz.
                if (l != null && Math.abs(l.gm) <= 6 && l.kelvin > WhiteMath.MIN_K && l.kelvin < WhiteMath.MAX_K) out[r * cols + c] = l;
            }
        }
        return out;
    }

    private static double linear(int v) {
        double c = v / 255.0;
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    /** Média, em luz linear, do terço menos colorido da área. */
    private static double[] grayest(int[] px, int w, int x0, int x1, int y0, int y1) {
        long[] order = new long[(x1 - x0) * (y1 - y0)];
        int n = 0;
        for (int y = y0; y < y1; y++) {
            for (int x = x0; x < x1; x++) {
                int p = px[y * w + x];
                int r = p >> 16 & 255;
                int g = p >> 8 & 255;
                int b = p & 255;
                int hi = Math.max(r, Math.max(g, b));
                int lo = Math.min(r, Math.min(g, b));
                if (hi > 248 || hi < 24) continue;
                order[n++] = (long) ((hi - lo) * 1000 / hi) << 32 | (p & 0xffffffL);
            }
        }
        if (n < order.length / 5 || n < 6) return null;
        Arrays.sort(order, 0, n);
        int take = Math.max(3, n / 3);
        double[] s = new double[3];
        for (int i = 0; i < take; i++) {
            int p = (int) order[i];
            s[0] += linear(p >> 16 & 255);
            s[1] += linear(p >> 8 & 255);
            s[2] += linear(p & 255);
        }
        for (int i = 0; i < 3; i++) s[i] /= take;
        return s;
    }
}
