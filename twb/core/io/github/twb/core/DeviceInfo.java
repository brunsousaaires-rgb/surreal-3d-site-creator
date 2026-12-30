package io.github.twb.core;

import java.nio.BufferUnderflowException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashSet;
import java.util.Set;

/** Resposta do GetDeviceInfo: quem é a câmera e que operações ela aceita nesta conexão. */
final class DeviceInfo {
    final Set<Integer> operations = new HashSet<Integer>();
    final String model;
    final String firmware;
    final String serial;

    DeviceInfo(byte[] d) throws CameraException {
        ByteBuffer b = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN);
        try {
            b.getShort();
            b.getInt();
            b.getShort();
            str(b);
            b.getShort();
            for (int n = b.getInt(); n > 0; n--) operations.add(b.getShort() & 0xffff);
            for (int list = 0; list < 4; list++) for (int n = b.getInt(); n > 0; n--) b.getShort();
            String maker = str(b);
            model = str(b);
            firmware = str(b);
            serial = b.hasRemaining() ? str(b) : "";
            if (!maker.toLowerCase(java.util.Locale.ROOT).contains("sony")) {
                throw new CameraException("Esta câmera (" + maker + " " + model + ") não é Sony.");
            }
        } catch (BufferUnderflowException e) {
            throw new CameraException("Não entendi a identificação da câmera.");
        }
    }

    boolean has(int op) {
        return operations.contains(op);
    }

    /** Texto do PTP: quantidade de caracteres (com o zero final) e UTF-16. */
    static String str(ByteBuffer b) {
        int n = b.get() & 0xff;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) {
            char c = b.getChar();
            if (c != 0) sb.append(c);
        }
        return sb.toString();
    }
}
