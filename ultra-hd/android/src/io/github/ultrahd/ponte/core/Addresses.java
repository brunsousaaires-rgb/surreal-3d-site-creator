package io.github.ultrahd.ponte.core;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;

/** Regras de endereço: a ponte só conversa com aparelhos da rede local. */
public final class Addresses {
    private Addresses() {}

    /**
     * Lê um IPv4 numérico (sem consultar DNS) e devolve-o só se for de rede local:
     * 10/8, 172.16/12, 192.168/16, 169.254/16 ou 127/8. Qualquer outra coisa: null.
     */
    public static InetAddress parseLocal(String s) {
        if (s == null || !s.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return null;
        String[] parts = s.split("\\.");
        byte[] b = new byte[4];
        for (int i = 0; i < 4; i++) {
            int v = Integer.parseInt(parts[i]);
            if (v > 255) return null;
            b[i] = (byte) v;
        }
        if (!isLocal(b)) return null;
        try {
            return InetAddress.getByAddress(b);
        } catch (UnknownHostException e) {
            return null;
        }
    }

    static boolean isLocal(byte[] b) {
        int a0 = b[0] & 0xff;
        int a1 = b[1] & 0xff;
        return a0 == 10 || a0 == 127 || (a0 == 172 && a1 >= 16 && a1 <= 31) || (a0 == 192 && a1 == 168) || (a0 == 169 && a1 == 254);
    }

    /** Todos os outros endereços da sub-rede (no máximo uma /22; redes maiores viram a /24 do aparelho). */
    public static List<InetAddress> subnetHosts(Inet4Address self, int prefix) {
        List<InetAddress> out = new ArrayList<InetAddress>();
        byte[] me = self.getAddress();
        if (!isLocal(me) || prefix >= 31) return out;
        if (prefix < 22) prefix = 24;
        int ip = ((me[0] & 0xff) << 24) | ((me[1] & 0xff) << 16) | ((me[2] & 0xff) << 8) | (me[3] & 0xff);
        int mask = prefix == 0 ? 0 : -1 << (32 - prefix);
        int net = ip & mask;
        int count = 1 << (32 - prefix);
        for (int i = 1; i < count - 1; i++) {
            int h = net + i;
            if (h == ip) continue;
            try {
                out.add(InetAddress.getByAddress(new byte[] {(byte) (h >>> 24), (byte) (h >>> 16), (byte) (h >>> 8), (byte) h}));
            } catch (UnknownHostException e) {
                // não acontece com 4 bytes
            }
        }
        return out;
    }
}
