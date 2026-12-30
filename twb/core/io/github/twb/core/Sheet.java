package io.github.twb.core;

import java.util.ArrayDeque;

/**
 * Acha a folha branca na imagem: parte do meio e se espalha pelos pedaços vizinhos da mesma cor. A
 * folha não precisa ocupar uma área certa, e uma sombra suave ou a borda dela não atrapalham.
 */
final class Sheet {
    /** Média da folha: vermelho, verde e azul, de 0 a 255. */
    final double[] rgb = new double[3];
    /** Parte da imagem que ela ocupa, de 0 a 1. */
    double area;

    static Sheet find(int[] px, int w, int h) {
        int t = Math.max(4, w / 32);
        int cols = w / t;
        int rows = h / t;
        double[][] tile = new double[cols * rows][];
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                double[] s = new double[3];
                for (int y = r * t; y < r * t + t; y++) {
                    for (int x = c * t; x < c * t + t; x++) {
                        int p = px[y * w + x];
                        s[0] += p >> 16 & 255;
                        s[1] += p >> 8 & 255;
                        s[2] += p & 255;
                    }
                }
                for (int i = 0; i < 3; i++) s[i] /= t * t;
                tile[r * cols + c] = s;
            }
        }
        // Semente: no meio da imagem, o pedaço de claridade mediana.
        java.util.List<Integer> middle = new java.util.ArrayList<Integer>();
        for (int r = Math.max(0, rows / 2 - 2); r <= Math.min(rows - 1, rows / 2 + 2); r++) {
            for (int c = Math.max(0, cols / 2 - 2); c <= Math.min(cols - 1, cols / 2 + 2); c++) middle.add(r * cols + c);
        }
        final double[][] tiles = tile;
        java.util.Collections.sort(middle, new java.util.Comparator<Integer>() {
            @Override
            public int compare(Integer a, Integer b) {
                return Double.compare(tiles[a][1], tiles[b][1]);
            }
        });
        int seed = middle.get(middle.size() / 2);

        boolean[] seen = new boolean[tile.length];
        ArrayDeque<Integer> next = new ArrayDeque<Integer>();
        next.add(seed);
        seen[seed] = true;
        Sheet s = new Sheet();
        int n = 0;
        while (!next.isEmpty()) {
            int i = next.poll();
            for (int k = 0; k < 3; k++) s.rgb[k] += tile[i][k];
            n++;
            int c = i % cols;
            int[] around = {c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols};
            for (int j : around) {
                if (j < 0 || j >= tile.length || seen[j] || !alike(tile[seed], tile[j])) continue;
                seen[j] = true;
                next.add(j);
            }
        }
        for (int k = 0; k < 3; k++) s.rgb[k] /= n;
        s.area = n / (double) tile.length;
        return s;
    }

    private static boolean alike(double[] a, double[] b) {
        double light = Math.log((b[1] + 1) / (a[1] + 1));
        if (Math.abs(light) > 0.3) return false;
        double slack = 0.09 + 3 / (a[1] + 1); // no escuro, a cor de cada pedaço oscila mais
        return Math.abs(Math.log((b[0] + 1) / (a[0] + 1)) - light) < slack && Math.abs(Math.log((b[2] + 1) / (a[2] + 1)) - light) < slack;
    }
}
