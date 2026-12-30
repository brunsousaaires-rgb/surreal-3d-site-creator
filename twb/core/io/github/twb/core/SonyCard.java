package io.github.twb.core;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.BufferUnderflowException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * O cartão da ZV-E10 pelo Wi-Fi: lista, miniaturas e arquivos originais. Só lê, nunca apaga.
 *
 * A câmera libera o cartão na "Conexão com smartphone"; em PC Remoto ela responde que não há cartão.
 * Comportamento da ZV-E10 (firmware 2.02) conforme os projetos SonyPhotoTransfer e CamPort: leitura
 * por pedaços não funciona, então o arquivo vem inteiro num GetObject.
 */
public final class SonyCard implements Closeable {
    private static final int OP_GET_DEVICE_INFO = 0x1001;
    private static final int OP_OPEN_SESSION = 0x1002;
    private static final int OP_CLOSE_SESSION = 0x1003;
    private static final int OP_GET_STORAGE_IDS = 0x1004;
    private static final int OP_GET_OBJECT_HANDLES = 0x1007;
    private static final int OP_GET_OBJECT_INFO = 0x1008;
    private static final int OP_GET_OBJECT = 0x1009;
    private static final int OP_GET_THUMB = 0x100A;
    private static final int OP_GET_OBJECT_PROP = 0x9803;
    private static final int OP_SDIO_CONNECT = 0x9201;
    private static final int OP_GET_EXT_DEVICE_INFO = 0x9202;
    private static final int OP_SDIO_OPEN_SESSION = 0x9210;
    private static final int OP_SET_TRANSFER_MODE = 0x9212;

    private static final int PROP_SIZE = 0xDC04;
    /** Extensões da Sony: JPEG de cerca de 1600 px e miniatura já na posição certa. */
    private static final int PROP_PREVIEW = 0xD8B0;
    private static final int PROP_THUMB = 0xD8B1;

    private static final long UNKNOWN_SIZE = 0xffffffffL;
    private static final int FORMAT_FOLDER = 0x3001;
    private static final int RC_OK = 0x2001;
    private static final int RC_SESSION_ALREADY_OPEN = 0x201e;

    /** A câmera conversa, mas não mostra o cartão nesta conexão. */
    public static final class NoCard extends CameraException {
        private static final long serialVersionUID = 1L;

        NoCard() {
            super("A ZV-E10 não liberou o cartão nesta conexão.");
        }
    }

    public static final class Item {
        public int handle;
        public String name;
        public long size;
        /** Data da captura como a câmera informa: AAAAMMDDThhmmss. */
        public String date;
        /** foto, raw ou video */
        public String kind;

        /** Identidade do arquivo, para as miniaturas guardadas. */
        public String key() {
            return (name + "_" + size + "_" + date).replaceAll("[^A-Za-z0-9_.-]", "-");
        }
    }

    // As miniaturas dos vídeos ficam em arquivos ao lado (C0001T01.JPG) e os proxies em C0001S03.MP4.
    private static final Pattern MOVIE_THUMB = Pattern.compile("(.+)T\\d\\d\\.JPG", Pattern.CASE_INSENSITIVE);
    private static final Pattern PROXY = Pattern.compile("C\\d{4}S\\d\\d\\.MP4", Pattern.CASE_INSENSITIVE);

    private final PtpIp ptp;
    private final SonyCamera.Log log;
    private DeviceInfo device;
    private int[] storages = {};
    private boolean transferMode;
    private final Map<String, Integer> movieThumbs = new HashMap<String, Integer>();
    private int sonyThumbs;
    private int sonyThumbFailures;
    public String model = "";
    /** Espera entre as tentativas de ver o cartão depois de pedir a transferência. */
    public int pollMs = 400;

    public SonyCard(PtpIp ptp, SonyCamera.Log log) {
        this.ptp = ptp;
        this.log = log;
    }

    private int code(int op, int... params) throws IOException {
        return ptp.transaction(op, params, null).code;
    }

    private byte[] data(int op, int... params) throws IOException {
        PtpIp.Response r = ptp.transaction(op, params, null);
        if (r.code != RC_OK) throw new CameraException(String.format("A câmera respondeu 0x%04X à operação 0x%04X.", r.code, op), r.code);
        return r.data;
    }

    public void open() throws IOException {
        try {
            ptp.open();
            device = new DeviceInfo(data(OP_GET_DEVICE_INFO));
            model = device.model;
            int rc = code(OP_OPEN_SESSION, 1);
            if (rc != RC_OK && rc != RC_SESSION_ALREADY_OPEN) throw new CameraException(String.format("A câmera não abriu a sessão (0x%04X).", rc), rc);
            findStorages();
            if (storages.length == 0 && device.has(OP_SDIO_OPEN_SESSION)) askForCard();
            if (storages.length == 0) throw new NoCard();
            log.log("Cartão liberado" + (transferMode ? " pelo modo de transferência" : "") + ": " + storages.length);
        } catch (IOException e) {
            close();
            throw e;
        }
    }

    /** O caminho do aplicativo da Sony: sessão de transferência e "quem escolhe é o celular". */
    private void askForCard() throws IOException {
        code(OP_CLOSE_SESSION);
        int[] steps = {code(OP_SDIO_OPEN_SESSION, 1, 1), code(OP_SDIO_CONNECT, 1, 0, 0), code(OP_SDIO_CONNECT, 2, 0, 0),
            code(OP_GET_EXT_DEVICE_INFO, 0x12c), code(OP_SDIO_CONNECT, 3, 0, 0), code(OP_SET_TRANSFER_MODE, 2, 1, 0)};
        log.log(String.format("Pedido do cartão: %04X %04X %04X %04X %04X %04X", steps[0], steps[1], steps[2], steps[3], steps[4], steps[5]));
        transferMode = steps[5] == RC_OK;
        if (!transferMode) return;
        for (int i = 0; i < 8 && storages.length == 0; i++) {
            try {
                Thread.sleep(pollMs);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
            findStorages();
        }
    }

    private void findStorages() throws IOException {
        PtpIp.Response r = ptp.transaction(OP_GET_STORAGE_IDS, new int[0], null);
        if (r.code != RC_OK) {
            log.log(String.format("Cartão: a câmera respondeu 0x%04X", r.code));
            return;
        }
        List<Integer> ok = new ArrayList<Integer>();
        for (int id : ints(r.data)) if ((id & 0xffff) != 0) ok.add(id); // sem a parte baixa = sem cartão no lugar
        storages = new int[ok.size()];
        for (int i = 0; i < storages.length; i++) storages[i] = ok.get(i);
    }

    private static int[] ints(byte[] d) throws CameraException {
        ByteBuffer b = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN);
        int n = d.length < 4 ? 0 : b.getInt();
        if (n < 0 || n > b.remaining() / 4) throw new CameraException("Não entendi a lista da câmera.");
        int[] r = new int[n];
        for (int i = 0; i < n; i++) r[i] = b.getInt();
        return r;
    }

    /** Tudo que há no cartão, do mais novo para o mais antigo (inclui pastas e arquivos auxiliares). */
    public int[] handles() throws IOException {
        List<Integer> all = new ArrayList<Integer>();
        for (int s : storages) for (int h : ints(data(OP_GET_OBJECT_HANDLES, s, 0, 0))) all.add(h);
        int[] r = new int[all.size()];
        for (int i = 0; i < r.length; i++) r[i] = all.get(r.length - 1 - i);
        return r;
    }

    /** @return null quando não é uma foto nem um vídeo */
    public Item info(int handle) throws IOException {
        ByteBuffer b = ByteBuffer.wrap(data(OP_GET_OBJECT_INFO, handle)).order(ByteOrder.LITTLE_ENDIAN);
        Item it = new Item();
        try {
            b.getInt();
            int format = b.getShort() & 0xffff;
            b.getShort();
            it.size = b.getInt() & 0xffffffffL;
            if (format == FORMAT_FOLDER) return null;
            b.position(52);
            it.name = DeviceInfo.str(b);
            it.date = DeviceInfo.str(b);
        } catch (BufferUnderflowException | IllegalArgumentException e) {
            throw new CameraException("Não entendi os dados de um arquivo da câmera.");
        }
        it.handle = handle;
        it.kind = kind(it.name);
        Matcher m = MOVIE_THUMB.matcher(it.name);
        if (m.matches()) {
            movieThumbs.put(m.group(1).toUpperCase(Locale.ROOT), handle);
            return null;
        }
        if (it.kind == null || PROXY.matcher(it.name).matches()) return null;
        if (it.size == UNKNOWN_SIZE && device.has(OP_GET_OBJECT_PROP)) { // 4 GB ou mais não cabe no campo normal
            PtpIp.Response r = ptp.transaction(OP_GET_OBJECT_PROP, new int[] {handle, PROP_SIZE}, null);
            if (r.code == RC_OK && r.data.length >= 8) it.size = ByteBuffer.wrap(r.data).order(ByteOrder.LITTLE_ENDIAN).getLong();
        }
        return it;
    }

    static String kind(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (ext.equals("jpg") || ext.equals("jpeg") || ext.equals("hif") || ext.equals("heif")) return "foto";
        if (ext.equals("arw")) return "raw";
        if (ext.equals("mp4") || ext.equals("mov") || ext.equals("mts") || ext.equals("m2ts")) return "video";
        return null;
    }

    /** Miniatura em JPEG, ou null se a câmera não tiver. */
    public byte[] thumb(Item it) throws IOException {
        // A da Sony já vem na posição certa; se as primeiras falharem, esta câmera não tem.
        if (device.has(OP_GET_OBJECT_PROP) && (sonyThumbs > 0 || sonyThumbFailures < 3)) {
            byte[] j = prop(it.handle, PROP_THUMB);
            if (j != null) {
                sonyThumbs++;
                return j;
            }
            if (!it.kind.equals("video")) sonyThumbFailures++;
        }
        PtpIp.Response r = ptp.transaction(OP_GET_THUMB, new int[] {it.handle}, null);
        if (r.code == RC_OK && isJpeg(r.data, 0)) return r.data;
        if (!it.kind.equals("video")) return null;
        Integer side = movieThumbs.get(it.name.substring(0, it.name.lastIndexOf('.')).toUpperCase(Locale.ROOT));
        if (side == null) return null;
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        r = ptp.download(OP_GET_OBJECT, new int[] {side}, o, null);
        return r.code == RC_OK && isJpeg(o.toByteArray(), 0) ? o.toByteArray() : null;
    }

    /** Imagem de cerca de 1600 px, sem baixar a foto inteira; null se a câmera não tiver. */
    public byte[] preview(Item it) throws IOException {
        return device.has(OP_GET_OBJECT_PROP) && it.kind.equals("foto") ? prop(it.handle, PROP_PREVIEW) : null;
    }

    /** JPEG guardado numa propriedade do arquivo: tamanho (u32) e bytes. */
    private byte[] prop(int handle, int prop) throws IOException {
        PtpIp.Response r = ptp.transaction(OP_GET_OBJECT_PROP, new int[] {handle, prop}, null);
        return r.code == RC_OK && isJpeg(r.data, 4) ? java.util.Arrays.copyOfRange(r.data, 4, r.data.length) : null;
    }

    private static boolean isJpeg(byte[] d, int at) {
        return d.length > at + 100 && (d[at] & 0xff) == 0xff && (d[at + 1] & 0xff) == 0xd8;
    }

    /** O arquivo original, direto para `out`, sem passar inteiro pela memória. */
    public void download(Item it, OutputStream out, PtpIp.Progress progress) throws IOException {
        PtpIp.Response r = ptp.download(OP_GET_OBJECT, new int[] {it.handle}, out, progress);
        if (r.code != RC_OK) throw new CameraException(String.format("A câmera não mandou o arquivo (0x%04X).", r.code), r.code);
        // Se a câmera não disse o tamanho real de um arquivo de 4 GB ou mais, só dá para exigir que passe disso.
        if (it.size == UNKNOWN_SIZE ? r.streamed < UNKNOWN_SIZE : r.streamed != it.size) throw new CameraException("O arquivo chegou incompleto.");
    }

    /** Para a câmera não encerrar a conexão parada (ela faz isso em uns 30 s). */
    public void ping() throws IOException {
        data(OP_GET_DEVICE_INFO);
    }

    public boolean isClosed() {
        return ptp.isClosed();
    }

    /** Corta na hora, no meio de um arquivo: não há como cancelar de outro jeito. */
    public void abort() {
        ptp.close();
    }

    @Override
    public void close() {
        if (!ptp.isClosed()) {
            try {
                if (transferMode) code(OP_SET_TRANSFER_MODE, 2, 0, 0);
                code(OP_CLOSE_SESSION);
            } catch (IOException e) {
                // já desconectada
            }
        }
        ptp.close();
    }
}
