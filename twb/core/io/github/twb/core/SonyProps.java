package io.github.twb.core;

import java.nio.BufferUnderflowException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeSet;

/**
 * Lista de propriedades da Sony (resposta da operação 0x9209). Formato, por propriedade
 * (ptp_unpack_Sony_DPD do libgphoto2): código u16, tipo u16, getset u8, habilitada u8, valor
 * padrão, valor atual, forma u8 e depois faixa (mín, máx, passo) ou enumeração (n u16 + valores).
 * Câmeras novas mandam uma segunda enumeração logo depois, só com os valores que podem ser escritos.
 */
public final class SonyProps {
    public static final class Prop {
        public int code;
        public int type;
        public int getSet;
        /** 0 = bloqueada agora, 1 = pode mudar, 2 = só leitura. */
        public int enabled;
        public boolean numeric;
        public long value;
        /** Faixa, quando houver: min, max, step. */
        public long min;
        public long max;
        public long step;
        public boolean hasRange;
        /** Valores aceitos, quando a câmera manda uma lista. */
        public final TreeSet<Long> allowed = new TreeSet<Long>();

        public boolean writable() {
            return enabled == 1;
        }

        public boolean hasLimits() {
            return hasRange || !allowed.isEmpty();
        }

        public long low() {
            return hasRange ? min : allowed.first();
        }

        public long high() {
            return hasRange ? max : allowed.last();
        }

        /** O valor aceito mais próximo. */
        public long nearest(long v) {
            if (!allowed.isEmpty()) {
                Long a = allowed.floor(v);
                Long b = allowed.ceiling(v);
                if (a == null) return b;
                if (b == null) return a;
                return v - a <= b - v ? a : b;
            }
            if (hasRange) {
                long s = step > 0 ? step : 1;
                long k = Math.round((v - min) / (double) s);
                return Math.max(min, Math.min(max, min + k * s));
            }
            return v;
        }

        public int size() {
            return sizeOf(type);
        }

        @Override
        public String toString() {
            String lim = hasRange ? " faixa " + min + ".." + max + "/" + step : allowed.isEmpty() ? "" : " lista " + low() + ".." + high() + " (" + allowed.size() + ")";
            return String.format("0x%04X tipo %d hab %d = %d%s", code, type, enabled, value, lim);
        }
    }

    private SonyProps() {}

    static int sizeOf(int type) {
        switch (type) {
            case 1:
            case 2:
                return 1;
            case 3:
            case 4:
                return 2;
            case 5:
            case 6:
                return 4;
            case 7:
            case 8:
                return 8;
            case 9:
            case 10:
                return 16;
            default:
                return 0;
        }
    }

    /** Lê um valor; devolve null quando não é um número de até 64 bits. */
    private static Long value(ByteBuffer b, int type) {
        switch (type) {
            case 1:
                return (long) b.get();
            case 2:
                return b.get() & 0xffL;
            case 3:
                return (long) b.getShort();
            case 4:
                return b.getShort() & 0xffffL;
            case 5:
                return (long) b.getInt();
            case 6:
                return b.getInt() & 0xffffffffL;
            case 7:
            case 8:
                return b.getLong();
            case 9:
            case 10:
                skip(b, 16);
                return null;
            case 0xffff:
                skip(b, (b.get() & 0xff) * 2);
                return null;
            default:
                if ((type & 0x4000) != 0) {
                    int size = sizeOf(type & 0xff);
                    long n = b.getInt() & 0xffffffffL;
                    if (size == 0 || n * size > b.remaining()) throw new BufferUnderflowException();
                    skip(b, (int) (n * size));
                    return null;
                }
                throw new BufferUnderflowException();
        }
    }

    private static void skip(ByteBuffer b, int n) {
        if (n > b.remaining()) throw new BufferUnderflowException();
        b.position(b.position() + n);
    }

    /** Lê o que conseguir: se algo no meio vier num formato desconhecido, devolve as anteriores. */
    public static Map<Integer, Prop> parse(byte[] data) {
        Map<Integer, Prop> out = new LinkedHashMap<Integer, Prop>();
        if (data.length <= 8) return out;
        ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        b.position(8); // nº de entradas (u32) + 0 (u32)
        try {
            while (b.remaining() >= 6) {
                Prop p = new Prop();
                p.code = b.getShort() & 0xffff;
                p.type = b.getShort() & 0xffff;
                p.getSet = b.get() & 0xff;
                p.enabled = b.get() & 0xff;
                value(b, p.type); // padrão
                Long cur = value(b, p.type);
                p.numeric = cur != null;
                if (cur != null) p.value = cur;
                int form = b.get() & 0xff;
                if (form == 1) {
                    Long lo = value(b, p.type);
                    Long hi = value(b, p.type);
                    Long st = value(b, p.type);
                    if (lo != null && hi != null && st != null && hi > lo) {
                        p.hasRange = true;
                        p.min = lo;
                        p.max = hi;
                        p.step = st;
                    }
                } else if (form == 2) {
                    readEnum(b, p, b.getShort() & 0xffff);
                    if (b.remaining() >= 2) {
                        int n = b.getShort(b.position()) & 0xffff;
                        if (n < 0x200) { // os códigos de propriedade começam em 0x5000: isto é a 2ª lista
                            b.getShort();
                            if (n > 0) p.allowed.clear();
                            readEnum(b, p, n);
                        }
                    }
                }
                out.put(p.code, p);
            }
        } catch (BufferUnderflowException e) {
            // formato desconhecido daqui para a frente
        }
        return out;
    }

    private static void readEnum(ByteBuffer b, Prop p, int n) {
        for (int i = 0; i < n; i++) {
            Long v = value(b, p.type);
            if (v != null) p.allowed.add(v);
        }
    }
}
