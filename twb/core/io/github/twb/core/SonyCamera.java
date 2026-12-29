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
    static final int OP_SDIO_CONNECT = 0x9201;
    static final int OP_GET_EXT_DEVICE_INFO = 0x9202;
    static final int OP_SET_EXT_PROP = 0x9205;
    static final int OP_GET_ALL_PROPS = 0x9209;

    static final int RC_OK = 0x2001;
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

    /** Casas do ajuste fino para cada lado (A7..B7 e G7..M7). */
    static final int FINE_STEPS = 7;

    public interface Log {
        void log(String line);
    }

    /** O balanço de branco que está na câmera. */
    public static final class White {
        public int mode;
        public int kelvin;
        /** Posição do G-M em casas, no sentido em que o número da câmera cresce; NaN se não houver. */
        public double tintRaw = Double.NaN;
        /** O Kelvin entrou, mas o ajuste fino não: o motivo. */
        public String warning;

        public boolean isKelvin() {
            return mode == WB_COLOR_TEMP;
        }
    }

    private final PtpIp ptp;
    private final Log log;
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

    public void connect() throws IOException {
        try {
            ptp.open();
            log.log("Conexão aberta com \"" + ptp.cameraName + "\"");
            boolean sdio = readDeviceInfo(call(OP_GET_DEVICE_INFO).data);
            if (!sdio) {
                throw new CameraException("A câmera respondeu, mas não está em PC Remoto. Nela: MENU → Rede → Função PC Remoto → PC Remoto: Ligado.");
            }
            PtpIp.Response open = ptp.transaction(OP_OPEN_SESSION, new int[] {1}, null);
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

    private boolean readDeviceInfo(byte[] d) throws IOException {
        ByteBuffer b = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN);
        try {
            b.getShort();
            b.getInt();
            b.getShort();
            str(b);
            b.getShort();
            boolean sdio = false;
            for (int n = b.getInt(); n > 0; n--) sdio |= (b.getShort() & 0xffff) == OP_SDIO_CONNECT;
            for (int list = 0; list < 4; list++) for (int n = b.getInt(); n > 0; n--) b.getShort();
            String maker = str(b);
            model = str(b);
            firmware = str(b);
            if (!maker.toLowerCase(java.util.Locale.ROOT).contains("sony")) {
                throw new CameraException("Esta câmera (" + maker + " " + model + ") não é Sony.");
            }
            return sdio;
        } catch (java.nio.BufferUnderflowException e) {
            throw new CameraException("Não entendi a identificação da câmera.");
        }
    }

    private static String str(ByteBuffer b) {
        int n = b.get() & 0xff;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) {
            char c = b.getChar();
            if (c != 0) sb.append(c);
        }
        return sb.toString();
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
     * Em PC Remoto a câmera pode guardar cada foto na memória à espera do computador. O TWB não
     * baixa fotos, então pede para gravar só no cartão enquanto está conectado.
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

    /** Lê o balanço que está na câmera agora. */
    public White read() throws IOException {
        Map<Integer, SonyProps.Prop> props = props();
        White w = new White();
        SonyProps.Prop mode = props.get(P_WHITE_BALANCE);
        SonyProps.Prop k = props.get(P_COLOR_TEMP);
        SonyProps.Prop gm = props.get(P_GREEN_MAGENTA);
        if (mode != null) w.mode = (int) mode.value;
        if (k != null) w.kelvin = (int) k.value;
        if (gm != null && gm.numeric && gm.hasLimits()) w.tintRaw = (gm.value - center(gm)) / unit(gm);
        return w;
    }

    static double center(SonyProps.Prop p) {
        return (p.low() + p.high()) / 2.0;
    }

    /** Quanto o número da câmera anda por casa do ajuste fino. */
    static double unit(SonyProps.Prop p) {
        return Math.max(1e-9, (p.high() - p.low()) / (2.0 * FINE_STEPS));
    }

    /**
     * Põe a câmera em Temp./filtro cor com este valor.
     *
     * @param tintRaw casas de G-M no sentido em que o número da câmera cresce; NaN = não mexer
     * @return o que a câmera confirmou
     */
    public White apply(int kelvin, double tintRaw) throws IOException {
        set(P_WHITE_BALANCE, WB_COLOR_TEMP, "o balanço de branco");
        SonyProps.Prop k = need(P_COLOR_TEMP, "a temperatura de cor");
        set(P_COLOR_TEMP, k.nearest(kelvin), "a temperatura de cor");
        String warning = null;
        if (!Double.isNaN(tintRaw)) {
            try {
                center(P_AMBER_BLUE); // um A-B esquecido na câmera entortaria o resultado
                setTint(tintRaw);
            } catch (IOException e) {
                if (ptp.isClosed()) throw e;
                warning = e.getMessage();
            }
        }
        White w = read();
        w.warning = warning;
        return w;
    }

    private void center(int code) throws IOException {
        SonyProps.Prop p = props().get(code);
        if (p == null || !p.numeric || !p.hasLimits()) return;
        long mid = p.nearest(Math.round(center(p)));
        if (p.value != mid) set(code, mid, "o ajuste A-B");
    }

    /** Muda só o G-M. */
    public void setTint(double steps) throws IOException {
        SonyProps.Prop p = need(P_GREEN_MAGENTA, "o ajuste G-M");
        if (!p.hasLimits()) throw new CameraException("A câmera não informou os limites do ajuste G-M.");
        set(P_GREEN_MAGENTA, p.nearest(Math.round(center(p) + steps * unit(p))), "o ajuste G-M");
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
