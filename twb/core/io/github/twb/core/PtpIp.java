package io.github.twb.core;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/**
 * PTP/IP: o protocolo de câmeras por Wi-Fi (TCP, porta 15740), em duas conexões, uma de comandos
 * e outra de eventos. Formato dos pacotes conforme o libgphoto2 (camlibs/ptp2/ptpip.c):
 * tamanho u32 (inclui o cabeçalho) + tipo u32, tudo little-endian.
 */
public final class PtpIp implements Closeable {
    public static final int PORT = 15740;

    private static final int INIT_COMMAND_REQUEST = 1;
    private static final int INIT_COMMAND_ACK = 2;
    private static final int INIT_EVENT_REQUEST = 3;
    private static final int INIT_EVENT_ACK = 4;
    private static final int INIT_FAIL = 5;
    private static final int CMD_REQUEST = 6;
    private static final int CMD_RESPONSE = 7;
    private static final int EVENT = 8;
    private static final int START_DATA = 9;
    private static final int DATA = 10;
    private static final int END_DATA = 12;
    private static final int PING = 13;
    private static final int PONG = 14;

    private static final int MAX_PACKET = 16 << 20;

    /** Abre uma conexão TCP com a câmera (no Android, presa à rede Wi-Fi dela). */
    public interface Connector {
        Socket connect() throws IOException;
    }

    public static final class Response {
        public final int code;
        public final byte[] data;

        Response(int code, byte[] data) {
            this.code = code;
            this.data = data;
        }
    }

    private final Connector connector;
    private final byte[] guid;
    private final String name;
    private Socket cmd;
    private Socket evt;
    private DataInputStream in;
    private OutputStream out;
    private int tid;
    private volatile boolean closed;
    public String cameraName = "";
    /** Tempo máximo sem nenhum byte da câmera no meio de uma operação. */
    public int timeoutMs = 10_000;

    /**
     * @param guid 16 bytes que identificam este celular (sempre os mesmos, para o pareamento valer)
     * @param name nome que aparece na câmera
     */
    public PtpIp(Connector connector, byte[] guid, String name) {
        this.connector = connector;
        this.guid = guid;
        this.name = name.length() > 40 ? name.substring(0, 40) : name;
    }

    private static ByteBuffer le(int size) {
        return ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN);
    }

    private static byte[] packet(int type, byte[] body) {
        ByteBuffer b = le(8 + body.length);
        b.putInt(8 + body.length).putInt(type).put(body);
        return b.array();
    }

    private static final class Packet {
        int type;
        ByteBuffer body;
    }

    private static Packet read(DataInputStream in) throws IOException {
        byte[] h = new byte[8];
        in.readFully(h);
        ByteBuffer hb = ByteBuffer.wrap(h).order(ByteOrder.LITTLE_ENDIAN);
        int len = hb.getInt();
        Packet p = new Packet();
        p.type = hb.getInt();
        if (len < 8 || len > MAX_PACKET) throw new CameraException("Resposta inválida da câmera (pacote de " + len + " bytes).");
        byte[] body = new byte[len - 8];
        in.readFully(body);
        p.body = ByteBuffer.wrap(body).order(ByteOrder.LITTLE_ENDIAN);
        return p;
    }

    private static CameraException initFail(Packet p) {
        int reason = p.body.remaining() >= 4 ? p.body.getInt() : 0;
        if (reason == 1) {
            return new CameraException("A câmera recusou este celular. Nela, abra MENU → Rede → Função PC Remoto → Pareamento e confirme.");
        }
        if (reason == 2) {
            return new CameraException("A câmera já está conectada a outro aplicativo. Feche o outro aplicativo e tente de novo.");
        }
        return new CameraException("A câmera recusou a conexão (motivo " + reason + ").");
    }

    public void open() throws IOException {
        try {
            cmd = connector.connect();
            cmd.setTcpNoDelay(true);
            cmd.setSoTimeout(60_000); // a câmera pode estar esperando o OK do pareamento
            in = new DataInputStream(new java.io.BufferedInputStream(cmd.getInputStream(), 65536));
            out = cmd.getOutputStream();
            byte[] n = (name + "\0").getBytes(StandardCharsets.UTF_16LE);
            ByteBuffer b = le(16 + n.length + 4);
            b.put(guid, 0, 16).put(n).putShort((short) 0).putShort((short) 1); // versão 1.0
            out.write(packet(INIT_COMMAND_REQUEST, b.array()));
            Packet ack = read(in);
            if (ack.type == INIT_FAIL) throw initFail(ack);
            if (ack.type != INIT_COMMAND_ACK || ack.body.remaining() < 20) {
                throw new CameraException("Este aparelho não respondeu como uma câmera (tipo " + ack.type + ").");
            }
            int connection = ack.body.getInt();
            ack.body.position(20);
            StringBuilder sb = new StringBuilder();
            while (ack.body.remaining() >= 2) {
                char c = ack.body.getChar();
                if (c == 0) break;
                sb.append(c);
            }
            cameraName = sb.toString();
            cmd.setSoTimeout(timeoutMs);

            evt = openEvents();
            evt.setSoTimeout(timeoutMs);
            DataInputStream ein = new DataInputStream(evt.getInputStream());
            evt.getOutputStream().write(packet(INIT_EVENT_REQUEST, le(4).putInt(connection).array()));
            Packet eack = read(ein);
            if (eack.type == INIT_FAIL) throw initFail(eack);
            if (eack.type != INIT_EVENT_ACK) throw new CameraException("A câmera não abriu o canal de eventos (tipo " + eack.type + ").");
            evt.setSoTimeout(0);
            startEventThread(ein, evt);
        } catch (SocketTimeoutException e) {
            close();
            throw new CameraException("A câmera não respondeu a tempo.");
        } catch (IOException e) {
            close();
            throw e;
        }
    }

    /** Algumas câmeras demoram um instante para aceitar a segunda conexão. */
    private Socket openEvents() throws IOException {
        IOException last = null;
        for (int i = 0; i < 3; i++) {
            try {
                return connector.connect();
            } catch (IOException e) {
                last = e;
                try {
                    Thread.sleep(300);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw e;
                }
            }
        }
        throw last;
    }

    /** Lê os eventos (para a câmera não acumular) e responde aos pings. */
    private void startEventThread(final DataInputStream ein, final Socket socket) {
        Thread t = new Thread("twb-eventos") {
            @Override
            public void run() {
                try {
                    while (!closed) {
                        Packet p = read(ein);
                        if (p.type == PING) socket.getOutputStream().write(packet(PONG, new byte[0]));
                    }
                } catch (IOException e) {
                    // conexão fechada: quem percebe e avisa é o canal de comandos
                }
            }
        };
        t.setDaemon(true);
        t.start();
    }

    /**
     * Executa uma operação PTP.
     *
     * @param send dados do celular para a câmera, ou null
     */
    public synchronized Response transaction(int op, int[] params, byte[] send) throws IOException {
        if (closed || cmd == null) throw new CameraException("Sem conexão com a câmera.");
        try {
            return exchange(op, params, send);
        } catch (IOException e) {
            // No meio de uma operação não há como retomar o fluxo de bytes: a conexão acabou.
            close();
            if (e instanceof CameraException) throw e;
            throw new CameraException("A conexão com a câmera caiu.");
        }
    }

    private Response exchange(int op, int[] params, byte[] send) throws IOException {
        int id = op == 0x1002 ? 0 : ++tid; // OpenSession usa transaction id 0
        ByteBuffer b = le(10 + params.length * 4);
        b.putInt(send != null ? 2 : 1).putShort((short) op).putInt(id); // fase de dados: 2 = celular → câmera
        for (int p : params) b.putInt(p);
        out.write(packet(CMD_REQUEST, b.array()));
        if (send != null) {
            out.write(packet(START_DATA, le(12).putInt(id).putLong(send.length).array()));
            out.write(packet(END_DATA, le(4 + send.length).putInt(id).put(send).array()));
        }
        ByteArrayOutputStream data = null;
        while (true) {
            Packet p = read(in);
            switch (p.type) {
                case START_DATA:
                    data = new ByteArrayOutputStream();
                    break;
                case DATA:
                case END_DATA:
                    if (data == null || p.body.remaining() < 4) throw new CameraException("Dados inesperados da câmera.");
                    p.body.getInt(); // transaction id
                    data.write(p.body.array(), p.body.position(), p.body.remaining());
                    if (data.size() > MAX_PACKET) throw new CameraException("A câmera mandou dados demais.");
                    break;
                case CMD_RESPONSE:
                    if (p.body.remaining() < 2) throw new CameraException("Resposta incompleta da câmera.");
                    return new Response(p.body.getShort() & 0xffff, data == null ? new byte[0] : data.toByteArray());
                case PING:
                    out.write(packet(PONG, new byte[0]));
                    break;
                case EVENT:
                    break;
                default:
                    throw new CameraException("Pacote inesperado da câmera (tipo " + p.type + ").");
            }
        }
    }

    public boolean isClosed() {
        return closed;
    }

    @Override
    public void close() {
        closed = true;
        closeQuietly(cmd);
        closeQuietly(evt);
    }

    private static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (IOException e) {
            // já fechado
        }
    }
}
