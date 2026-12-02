package io.github.ultrahd.ponte.core;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/** Lado servidor de um WebSocket (RFC 6455), só o necessário para a ponte. */
final class WebSocket {
    private static final String MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_MESSAGE = 16 << 20;

    private final InputStream in;
    private final OutputStream out;
    private boolean closeSent;

    private WebSocket(InputStream in, OutputStream out) {
        this.in = in;
        this.out = out;
    }

    static WebSocket accept(InputStream in, OutputStream out, String key) throws IOException {
        String acceptKey;
        try {
            byte[] sha = MessageDigest.getInstance("SHA-1").digest((key.trim() + MAGIC).getBytes(StandardCharsets.US_ASCII));
            acceptKey = Base64.getEncoder().encodeToString(sha);
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        String head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.flush();
        return new WebSocket(in, out);
    }

    void sendText(String s) throws IOException {
        byte[] b = s.getBytes(StandardCharsets.UTF_8);
        frame(0x1, b, 0, b.length);
    }

    void sendBinary(byte[] b, int off, int len) throws IOException {
        frame(0x2, b, off, len);
    }

    void sendTextAndClose(String s) throws IOException {
        sendText(s);
        close();
    }

    /** Manda o aviso de fechamento (código 1000), uma vez só. */
    void close() {
        synchronized (this) {
            if (closeSent) return;
            closeSent = true;
        }
        try {
            frameUnchecked(0x8, new byte[] {0x03, (byte) 0xe8}, 0, 2);
        } catch (IOException e) {
            // já fechado
        }
    }

    private void frame(int opcode, byte[] b, int off, int len) throws IOException {
        synchronized (this) {
            if (closeSent) throw new IOException("websocket fechado");
        }
        frameUnchecked(opcode, b, off, len);
    }

    private synchronized void frameUnchecked(int opcode, byte[] b, int off, int len) throws IOException {
        byte[] head;
        if (len < 126) {
            head = new byte[] {(byte) (0x80 | opcode), (byte) len};
        } else if (len <= 0xffff) {
            head = new byte[] {(byte) (0x80 | opcode), 126, (byte) (len >> 8), (byte) len};
        } else {
            head = new byte[10];
            head[0] = (byte) (0x80 | opcode);
            head[1] = 127;
            long l = len;
            for (int i = 0; i < 8; i++) head[9 - i] = (byte) (l >>> (8 * i));
        }
        out.write(head);
        out.write(b, off, len);
        out.flush();
    }

    /**
     * Próxima mensagem de dados (texto ou binária), já juntando as continuações.
     * Responde ping sozinho. Devolve null quando a página fecha.
     */
    byte[] readMessage() throws IOException {
        ByteArrayOutputStream msg = null;
        for (;;) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = readByte();
            boolean fin = (b0 & 0x80) != 0;
            int opcode = b0 & 0x0f;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7f;
            if (len == 126) len = (readByte() << 8) | readByte();
            else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | readByte();
            }
            if (!masked) throw new IOException("quadro sem máscara vindo do navegador");
            if (len > MAX_MESSAGE) throw new IOException("mensagem grande demais");
            byte[] mask = readFully(4);
            byte[] payload = readFully((int) len);
            for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];

            if (opcode == 0x8) {
                close();
                return null;
            }
            if (opcode == 0x9) {
                synchronized (this) {
                    if (!closeSent) frameUnchecked(0xA, payload, 0, payload.length);
                }
                continue;
            }
            if (opcode == 0xA) continue;
            if (opcode == 0x1 || opcode == 0x2) {
                if (fin) return payload;
                msg = new ByteArrayOutputStream();
                msg.write(payload);
                continue;
            }
            if (opcode == 0x0 && msg != null) {
                msg.write(payload);
                if (msg.size() > MAX_MESSAGE) throw new IOException("mensagem grande demais");
                if (fin) return msg.toByteArray();
                continue;
            }
            throw new IOException("quadro WebSocket inesperado: " + opcode);
        }
    }

    private int readByte() throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b;
    }

    private byte[] readFully(int n) throws IOException {
        byte[] b = new byte[n];
        int o = 0;
        while (o < n) {
            int r = in.read(b, o, n - o);
            if (r < 0) throw new EOFException();
            o += r;
        }
        return b;
    }
}
