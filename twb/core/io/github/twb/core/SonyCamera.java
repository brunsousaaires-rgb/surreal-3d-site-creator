package io.github.twb.core;

import java.io.Closeable;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Map;

/**
 * Câmera Sony em modo PC Remoto: aperto de mão, leitura das propriedades e escrita do balanço de
 * branco. Sequência e códigos conforme o libgphoto2 (camlibs/ptp2).
 */
public final class SonyCamera implements Closeable {
    static final int OP_GET_DEVICE_INFO = 0x1001;
    static final int OP_OPEN_SESSION = 0x1002;
    static final int OP_CLOSE_SESSION = 0x1003;
    static final int OP_GET_OBJECT_INFO = 0x1008;
    static final int OP_GET_OBJECT = 0x1009;
    static final int OP_SDIO_CONNECT = 0x9201;
    static final int OP_SDIO_OPEN_SESSION = 0x9210;
    static final int OP_GET_EXT_DEVICE_INFO = 0x9202;
    static final int OP_SET_EXT_PROP = 0x9205;
    static final int OP_GET_ALL_PROPS = 0x9209;

    static final int RC_OK = 0x2001;
    static final int RC_INVALID_HANDLE = 0x2009;
    static final int RC_ACCESS_DENIED = 0x200f;
    static final int RC_DEVICE_BUSY = 0x2019;
    static final int RC_SESSION_ALREADY_OPEN = 0x201e;

    public static final int P_WHITE_BALANCE = 0x5005;
    public static final int P_COLOR_TEMP = 0xD20F;
    public static final int P_GREEN_MAGENTA = 0xD210;
    public static final int P_AMBER_BLUE = 0xD21C;
    static final int P_SAVE_DESTINATION = 0xD222;
    static final int P_PRIORITY = 0xD25A;

    /** Valor da propriedade 0x5005 para "Temp./filtro cor". */
    public static final int WB_COLOR_TEMP = 0x8012;
    static final int SAVE_TO_CARD = 0x0010;

    /**
     * Ajuste fino conforme a referência do Camera Remote SDK da Sony: 0xC0 = 0 e cada unidade vale
     * 0,25 casa. No G-M o número cresce para o verde; no A-B, para o âmbar.
     */
    static final int FINE_ZERO = 0xC0;
    static final int FINE_PER_STEP = 4;

    /** Onde a câmera deixa a imagem ao vivo (um cabeçalho e um JPEG). */
    static final int LIVE_VIEW = 0xFFFFC002;

    public interface Log {
        void log(String line);
    }

    /** O balanço de branco que está na câmera. */
    public static final class White {
        public int mode;
        public int kelvin;
        /** G-M em casas: positivo = G, negativo = M; NaN se a câmera não informar. */
        public double gm = Double.NaN;
        /** O Kelvin entrou, mas o ajuste fino não: o motivo. */
        public String warning;

        public boolean isKelvin() {
            return mode == WB_COLOR_TEMP;
        }
    }

    /** O que a câmera conta sobre si mesma; -1 = não informou. */
    public static final class Status {
        public White white;
        public int battery = -1;
        public long shots = -1;
        /** Quanto ainda dá para gravar de vídeo, em segundos. */
        public long seconds = -1;
        public int recording = -1;
        /** 0 = normal, 1 = esquentando, 2 = quente demais. */
        public int heat = -1;
        /** Obturador em fração de segundo: 1/60 = {1, 60}. */
        public int shutterTop = -1;
        public int shutterBottom = -1;
        public long iso = -1;
    }

    private final PtpIp ptp;
    private final Log log;
    private DeviceInfo device;
    private Long previousDestination;
    /** Quanto esperar a câmera confirmar um valor. */
    public int confirmMs = 3000;
    public String model = "";
    public String firmware = "";
    public int protocol;

    public SonyCamera(PtpIp ptp, Log log) {
        this.ptp = ptp;
        this.log = log;
    }

    private PtpIp.Response call(int op, int... params) throws IOException {
        PtpIp.Response r = ptp.transaction(op, params, null);
        if (r.code != RC_OK) throw new CameraException(String.format("A câmera respondeu 0x%04X à operação 0x%04X.", r.code, op), r.code);
        return r;
    }

    /** A câmera aceita escolher o modo da sessão ao abrir (na "Conexão com smartphone"). */
    public boolean hasModes() {
        return device != null && device.has(OP_SDIO_OPEN_SESSION);
    }

    public void connect() throws IOException {
        connect(false);
    }

    /** @param byMode abre pedindo o modo de controle, como o aplicativo da Sony faz fora do PC Remoto */
    public void connect(boolean byMode) throws IOException {
        try {
            ptp.open();
            log.log("Conexão aberta com \"" + ptp.cameraName + "\"");
            device = new DeviceInfo(call(OP_GET_DEVICE_INFO).data);
            model = device.model;
            firmware = device.firmware;
            if (!device.has(OP_SDIO_CONNECT)) {
                throw new CameraException("A câmera respondeu, mas não aceita ajustes agora. Nela, em MENU → Rede, confira se a Conexão com smartphone ou o PC Remoto está ligado.");
            }
            PtpIp.Response open = byMode
                    ? ptp.transaction(OP_SDIO_OPEN_SESSION, new int[] {1, 0}, null)
                    : ptp.transaction(OP_OPEN_SESSION, new int[] {1}, null);
            if (open.code != RC_OK && open.code != RC_SESSION_ALREADY_OPEN) {
                throw new CameraException(String.format("A câmera não abriu a sessão (0x%04X).", open.code), open.code);
            }
            call(OP_SDIO_CONNECT, 1, 0, 0);
            call(OP_SDIO_CONNECT, 2, 0, 0);
            for (int i = 0; i < 20 && protocol == 0; i++) {
                byte[] d = call(OP_GET_EXT_DEVICE_INFO, 0x12c, 1).data;
                if (d.length >= 2) protocol = (d[0] & 0xff) | (d[1] & 0xff) << 8;
                else sleep(100);
            }
            call(OP_SDIO_CONNECT, 3, 0, 0);
            log.log(String.format("%s, firmware %s, protocolo 0x%03X", model, firmware, protocol));

            Map<Integer, SonyProps.Prop> props = waitProps();
            if (!props.containsKey(P_WHITE_BALANCE)) throw new CameraException("A câmera conectou, mas não liberou o balanço de branco.");
            for (int code : new int[] {P_WHITE_BALANCE, P_COLOR_TEMP, P_GREEN_MAGENTA, P_AMBER_BLUE, P_SAVE_DESTINATION, P_PRIORITY}) {
                SonyProps.Prop p = props.get(code);
                log.log(p == null ? String.format("0x%04X não informada", code) : p.toString());
            }
            keepPhotosOnCard(props);
        } catch (IOException e) {
            ptp.close();
            throw e;
        }
    }

    /** Logo depois de conectar, a lista pode vir vazia por um instante. */
    private Map<Integer, SonyProps.Prop> waitProps() throws IOException {
        Map<Integer, SonyProps.Prop> props = props();
        for (int i = 0; i < 20 && !props.containsKey(P_WHITE_BALANCE); i++) {
            sleep(150);
            props = props();
        }
        return props;
    }

    public Map<Integer, SonyProps.Prop> props() throws IOException {
        return SonyProps.parse(call(OP_GET_ALL_PROPS).data);
    }

    /**
     * Em PC Remoto a câmera pode guardar cada foto na memória à espera do computador. O TWB só
     * busca fotos do cartão, então pede para gravar só no cartão enquanto está conectado.
     */
    private void keepPhotosOnCard(Map<Integer, SonyProps.Prop> props) {
        SonyProps.Prop p = props.get(P_SAVE_DESTINATION);
        if (p == null || !p.numeric || p.value == SAVE_TO_CARD || !p.allowed.contains((long) SAVE_TO_CARD)) return;
        try {
            long before = p.value;
            write(p, SAVE_TO_CARD);
            previousDestination = before;
            log.log("Fotos: gravando só no cartão enquanto conectado");
        } catch (IOException e) {
            log.log("Destino das fotos não mudou: " + e.getMessage());
        }
    }

    private void write(SonyProps.Prop p, long value) throws IOException {
        ByteBuffer b = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(value);
        byte[] data = java.util.Arrays.copyOf(b.array(), p.size());
        PtpIp.Response r = null;
        for (int i = 0; i < 10; i++) {
            r = ptp.transaction(OP_SET_EXT_PROP, new int[] {p.code}, data);
            if (r.code != RC_DEVICE_BUSY) break;
            sleep(150);
        }
        log.log(String.format("0x%04X ← %d: resposta 0x%04X", p.code, value, r.code));
        if (r.code != RC_OK) throw new CameraException(String.format("A câmera recusou a mudança (0x%04X).", r.code), r.code);
    }

    private SonyProps.Prop need(int code, String what) throws IOException {
        SonyProps.Prop p = props().get(code);
        if (p == null || !p.numeric) throw new CameraException("A câmera não oferece " + what + " neste modo.");
        return p;
    }

    /** Escreve e só volta quando a própria câmera informar o valor novo. */
    private void set(int code, long value, String what) throws IOException {
        SonyProps.Prop p = need(code, what);
        long end = System.nanoTime() + confirmMs * 1_000_000L;
        // Trocar o modo destrava o Kelvin só um instante depois.
        while (!p.writable() && p.value != value && System.nanoTime() < end) {
            sleep(100);
            p = need(code, what);
        }
        if (p.value == value) return;
        write(p, value);
        end = System.nanoTime() + confirmMs * 1_000_000L;
        while (true) {
            p = need(code, what);
            if (p.value == value) return;
            if (System.nanoTime() > end) break;
            sleep(80);
        }
        log.log(String.format("0x%04X ficou em %d (pedido %d, habilitada %d)", code, p.value, value, p.enabled));
        throw new CameraException("A câmera recebeu, mas não mudou " + what
                + ". Confira se ela não está em Auto inteligente, gravando ou com um menu aberto.");
    }

    private static long number(Map<Integer, SonyProps.Prop> props, int code) {
        SonyProps.Prop p = props.get(code);
        return p == null || !p.numeric ? -1 : p.value;
    }

    /** Códigos conforme o libgphoto2. O registro leva o que veio, para conferir com esta câmera. */
    public Status status() throws IOException {
        Map<Integer, SonyProps.Prop> props = props();
        Status s = new Status();
        s.white = white(props);
        StringBuilder sb = new StringBuilder("Estado:");
        for (int code : new int[] {0xD218, 0xD20E, 0xD249, 0xD24A, 0xD21D, 0xD251, 0xD20D, 0xD21E, 0x5007}) {
            SonyProps.Prop p = props.get(code);
            sb.append(String.format(" %04X=%s", code, p == null ? "-" : p.numeric ? String.valueOf(p.value) : "texto"));
        }
        log.log(sb.toString());
        long b = number(props, 0xD218);
        if (b >= 0 && b <= 100) s.battery = (int) b;
        s.shots = number(props, 0xD249);
        s.seconds = number(props, 0xD24A);
        s.recording = (int) number(props, 0xD21D);
        s.heat = (int) number(props, 0xD251);
        long t = number(props, 0xD20D);
        if (t > 0 && (t & 0xffff) != 0 && t >> 16 != 0) {
            s.shutterTop = (int) (t >> 16 & 0xffff);
            s.shutterBottom = (int) (t & 0xffff);
        }
        long iso = number(props, 0xD21E);
        if (iso > 0 && (iso & 0xffffff) != 0xffffff) s.iso = iso & 0xffffff;
        return s;
    }

    /** Lê o balanço que está na câmera agora. */
    public White read() throws IOException {
        return white(props());
    }

    private static White white(Map<Integer, SonyProps.Prop> props) {
        White w = new White();
        SonyProps.Prop mode = props.get(P_WHITE_BALANCE);
        SonyProps.Prop k = props.get(P_COLOR_TEMP);
        SonyProps.Prop gm = props.get(P_GREEN_MAGENTA);
        if (mode != null) w.mode = (int) mode.value;
        if (k != null) w.kelvin = (int) k.value;
        if (gm != null && gm.numeric) w.gm = (gm.value - FINE_ZERO) / (double) FINE_PER_STEP;
        return w;
    }

    /**
     * Põe a câmera em Temp./filtro cor com este valor.
     *
     * @param gm casas de G-M: positivo = G, negativo = M
     * @return o que a câmera confirmou
     */
    public White apply(int kelvin, double gm) throws IOException {
        set(P_WHITE_BALANCE, WB_COLOR_TEMP, "o balanço de branco");
        SonyProps.Prop k = need(P_COLOR_TEMP, "a temperatura de cor");
        set(P_COLOR_TEMP, k.nearest(kelvin), "a temperatura de cor");
        String warning = null;
        try {
            clearAmberBlue(); // um A-B esquecido na câmera entortaria o resultado
            SonyProps.Prop p = need(P_GREEN_MAGENTA, "o ajuste G-M");
            set(P_GREEN_MAGENTA, p.nearest(Math.round(FINE_ZERO + gm * FINE_PER_STEP)), "o ajuste G-M");
        } catch (IOException e) {
            if (ptp.isClosed()) throw e;
            warning = e.getMessage();
        }
        White w = read();
        w.warning = warning;
        log.log(String.format(java.util.Locale.ROOT, "Balanço na câmera: %d K, G-M %+.2f (pedido %d K, %+.2f)", w.kelvin, w.gm, kelvin, gm));
        return w;
    }

    private void clearAmberBlue() throws IOException {
        SonyProps.Prop p = props().get(P_AMBER_BLUE);
        if (p != null && p.numeric && p.value != FINE_ZERO) set(P_AMBER_BLUE, FINE_ZERO, "o ajuste A-B");
    }

    /** Um quadro da imagem ao vivo da câmera, em JPEG. */
    public byte[] liveFrame() throws IOException {
        int code = 0;
        for (int i = 0; i < 60; i++) {
            code = ptp.transaction(OP_GET_OBJECT_INFO, new int[] {LIVE_VIEW}, null).code;
            if (code == RC_OK) {
                PtpIp.Response r = ptp.transaction(OP_GET_OBJECT, new int[] {LIVE_VIEW}, null);
                code = r.code;
                if (code == RC_OK) {
                    byte[] jpeg = jpegIn(r.data);
                    if (jpeg != null) return jpeg;
                }
            }
            // Ainda sem imagem, ou pedimos rápido demais: é normal e passa logo.
            if (code != RC_OK && code != RC_INVALID_HANDLE && code != RC_ACCESS_DENIED && code != RC_DEVICE_BUSY) break;
            sleep(40);
        }
        log.log(String.format("Imagem ao vivo: a câmera respondeu 0x%04X", code));
        throw new CameraException("A câmera não mandou a imagem ao vivo.", code);
    }

    /** Os 4 primeiros bytes dizem onde o JPEG começa. */
    static byte[] jpegIn(byte[] d) {
        if (d.length < 8) return null;
        int at = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN).getInt();
        if (at < 0 || at + 2 > d.length || (d[at] & 0xff) != 0xff || (d[at + 1] & 0xff) != 0xd8) {
            for (at = 0; at + 1 < d.length; at++) if ((d[at] & 0xff) == 0xff && (d[at + 1] & 0xff) == 0xd8) break;
            if (at + 1 >= d.length) return null;
        }
        return java.util.Arrays.copyOfRange(d, at, d.length);
    }

    public boolean isClosed() {
        return ptp.isClosed();
    }

    /** Encerra devolvendo o destino das fotos ao que era. */
    @Override
    public void close() {
        if (!ptp.isClosed()) {
            try {
                if (previousDestination != null) {
                    SonyProps.Prop p = props().get(P_SAVE_DESTINATION);
                    if (p != null) write(p, previousDestination);
                }
                ptp.transaction(OP_CLOSE_SESSION, new int[0], null);
            } catch (IOException e) {
                // já desconectada
            }
        }
        ptp.close();
    }

    private static void sleep(int ms) throws IOException {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CameraException("Operação cancelada.");
        }
    }
}
