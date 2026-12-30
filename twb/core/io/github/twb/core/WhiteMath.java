package io.github.twb.core;

/**
 * Da resposta do sensor do celular ao par Kelvin + G-M que se digita na câmera.
 * As matrizes são 3×3 em ordem de linha.
 */
public final class WhiteMath {
    public static final double MIN_K = 2000;
    public static final double MAX_K = 12000;

    /**
     * Quanto de Duv vale uma casa de G-M. A Sony não publica o número: é uma estimativa (perto de um
     * filtro CC05), e a correção feita pelo usuário no app compensa a diferença.
     */
    public static final double DUV_PER_STEP = 0.0033;

    public static final class Light {
        public double kelvin;
        /** Casas de G-M a pôr na câmera: positivo = G, negativo = M. */
        public double gm;
        public double x;
        public double y;
    }

    /** Matrizes do sensor (como no DNG): XYZ → sensor em duas luzes de referência. */
    public static final class Sensor {
        public double[] color1;
        public double[] color2;
        public double[] calib1;
        public double[] calib2;
        public double temp1;
        public double temp2;
    }

    private WhiteMath() {}

    /** Temperatura da luz de referência (códigos do EXIF LightSource). */
    public static double illuminantTemp(int code) {
        switch (code) {
            case 1: // luz do dia
            case 4: // flash
            case 9: // tempo bom
            case 18: // B
            case 20: // D55
                return 5500;
            case 2: // fluorescente
            case 14:
                return 4200;
            case 3: // tungstênio
            case 17: // A
                return 2856;
            case 10: // nublado
            case 19: // C
            case 21: // D65
                return 6500;
            case 11: // sombra
            case 22: // D75
                return 7500;
            case 12:
                return 6430;
            case 13:
            case 23: // D50
                return 5000;
            case 15:
                return 3450;
            case 24:
                return 3200;
            default:
                return 0;
        }
    }

    static double[] mul(double[] a, double[] b) {
        double[] r = new double[9];
        for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) for (int k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
        return r;
    }

    static double[] apply(double[] m, double[] v) {
        return new double[] {
            m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
        };
    }

    static double[] inverse(double[] m) {
        double a = m[4] * m[8] - m[5] * m[7];
        double b = m[5] * m[6] - m[3] * m[8];
        double c = m[3] * m[7] - m[4] * m[6];
        double det = m[0] * a + m[1] * b + m[2] * c;
        if (Math.abs(det) < 1e-12) return null;
        return new double[] {
            a / det, (m[2] * m[7] - m[1] * m[8]) / det, (m[1] * m[5] - m[2] * m[4]) / det,
            b / det, (m[0] * m[8] - m[2] * m[6]) / det, (m[2] * m[3] - m[0] * m[5]) / det,
            c / det, (m[1] * m[6] - m[0] * m[7]) / det, (m[0] * m[4] - m[1] * m[3]) / det
        };
    }

    /** XYZ → sensor na temperatura dada, interpolando em 1/T como no DNG. */
    static double[] sensorMatrix(Sensor s, double kelvin) {
        double[] m1 = s.calib1 != null ? mul(s.calib1, s.color1) : s.color1;
        if (s.color2 == null || s.temp1 <= 0 || s.temp2 <= 0 || s.temp1 == s.temp2) return m1;
        double[] m2 = s.calib2 != null ? mul(s.calib2, s.color2) : s.color2;
        double g = (1 / kelvin - 1 / s.temp2) / (1 / s.temp1 - 1 / s.temp2);
        g = Math.max(0, Math.min(1, g));
        double[] r = new double[9];
        for (int i = 0; i < 9; i++) r[i] = g * m1[i] + (1 - g) * m2[i];
        return r;
    }

    /** Cor da luz a partir do que um cinza neutro vale no sensor (R, G, B). Null se não fizer sentido. */
    public static Light fromSensor(Sensor s, double[] neutral) {
        double t = 5000;
        Light l = null;
        for (int i = 0; i < 30; i++) {
            double[] inv = inverse(sensorMatrix(s, t));
            if (inv == null) return null;
            l = fromXyz(apply(inv, neutral));
            if (l == null) return null;
            if (Math.abs(l.kelvin - t) < 1) break;
            t = l.kelvin;
        }
        return l;
    }

    private static final double[] SRGB_TO_XYZ = {
        0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.0721750, 0.0193339, 0.1191920, 0.9503041
    };

    /**
     * Aproximação para celulares que não informam as matrizes do sensor: usa a matriz sensor → sRGB
     * do próprio processamento da imagem, aplicada ao neutro sem o balanço.
     */
    public static Light fromRgbMatrix(double[] sensorToSrgb, double[] neutral) {
        return fromXyz(apply(SRGB_TO_XYZ, apply(sensorToSrgb, neutral)));
    }

    public static Light fromXyz(double[] xyz) {
        double sum = xyz[0] + xyz[1] + xyz[2];
        if (!(sum > 0) || xyz[0] <= 0 || xyz[1] <= 0 || xyz[2] < 0) return null;
        return fromXy(xyz[0] / sum, xyz[1] / sum);
    }

    /** Curva do corpo negro em CIE 1960 (aproximação de Krystek, 1000 a 15000 K). */
    static double[] planckUv(double t) {
        double u = (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t);
        double v = (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t);
        return new double[] {u, v};
    }

    public static Light fromXy(double x, double y) {
        double d = -2 * x + 12 * y + 3;
        if (d <= 0) return null;
        double u = 4 * x / d;
        double v = 6 * y / d;
        // Ponto mais próximo na curva, procurando em mired (onde ela é quase uniforme).
        double lo = 1e6 / 15000;
        double hi = 1e6 / 1500;
        for (int i = 0; i < 60; i++) {
            double a = lo + (hi - lo) / 3;
            double b = hi - (hi - lo) / 3;
            if (dist2(u, v, a) < dist2(u, v, b)) hi = b;
            else lo = a;
        }
        double t = 1e6 / ((lo + hi) / 2);
        double duv = Math.sqrt(dist2(u, v, 1e6 / t));
        if (v < planckUv(t)[1]) duv = -duv;
        if (duv > 0.05 || duv < -0.05) return null; // cor saturada: não é uma luz branca
        Light l = new Light();
        l.x = x;
        l.y = y;
        l.kelvin = Math.max(MIN_K, Math.min(MAX_K, t));
        // Luz esverdeada pede compensação para o magenta, e vice-versa.
        l.gm = -(duv - neutralDuv(t)) / DUV_PER_STEP;
        return l;
    }

    private static double dist2(double u, double v, double mired) {
        double[] p = planckUv(1e6 / mired);
        return (p[0] - u) * (p[0] - u) + (p[1] - v) * (p[1] - v);
    }

    /** Onde fica o "sem G-M": corpo negro até 4000 K, luz do dia (levemente verde) de 5000 K para cima. */
    static double neutralDuv(double t) {
        return 0.0032 * Math.max(0, Math.min(1, (t - 4000) / 1000));
    }
}
