package io.github.ultrahd.ponte;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import io.github.ultrahd.ponte.core.PonteServer;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Rede no Android. Quando o celular está no Wi-Fi da câmera (sem internet), o Android manda o
 * tráfego pelos dados móveis; por isso cada conexão é presa à rede onde a câmera está.
 */
final class AndroidNet implements PonteServer.Net {
    private final ConnectivityManager cm;

    AndroidNet(Context context) {
        cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    @Override
    public Socket connect(InetAddress address, int port, int timeoutMs) throws IOException {
        Socket s = new Socket();
        try {
            Network n = networkFor(address);
            if (n != null) n.bindSocket(s);
            s.connect(new InetSocketAddress(address, port), timeoutMs);
        } catch (IOException e) {
            s.close();
            throw e;
        }
        return s;
    }

    @SuppressWarnings("deprecation") // getAllNetworks: a alternativa exige registrar callbacks; esta funciona em todas as versões
    private Network networkFor(InetAddress target) {
        for (Network n : cm.getAllNetworks()) {
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp == null) continue;
            for (LinkAddress la : lp.getLinkAddresses()) {
                if (la.getAddress() instanceof Inet4Address && sameSubnet(la.getAddress(), target, la.getPrefixLength())) return n;
            }
        }
        return null; // ex.: roteador do próprio celular, que já é alcançável sem prender
    }

    static boolean sameSubnet(InetAddress a, InetAddress b, int prefix) {
        byte[] x = a.getAddress();
        byte[] y = b.getAddress();
        if (x.length != 4 || y.length != 4) return false;
        int xi = ((x[0] & 0xff) << 24) | ((x[1] & 0xff) << 16) | ((x[2] & 0xff) << 8) | (x[3] & 0xff);
        int yi = ((y[0] & 0xff) << 24) | ((y[1] & 0xff) << 16) | ((y[2] & 0xff) << 8) | (y[3] & 0xff);
        int mask = prefix <= 0 ? 0 : -1 << (32 - Math.min(prefix, 32));
        return (xi & mask) == (yi & mask);
    }

    @Override
    @SuppressWarnings("deprecation")
    public List<PonteServer.Iface> interfaces() {
        List<PonteServer.Iface> out = new ArrayList<PonteServer.Iface>();
        Set<String> seen = new HashSet<String>();
        // Redes que o Android conhece (Wi-Fi, inclusive o da câmera), menos a de dados móveis.
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(n);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) continue;
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp == null) continue;
            for (LinkAddress la : lp.getLinkAddresses()) {
                if (!(la.getAddress() instanceof Inet4Address)) continue;
                String name = lp.getInterfaceName() != null ? lp.getInterfaceName() : "wifi";
                if (seen.add(la.getAddress().getHostAddress())) {
                    out.add(new PonteServer.Iface(name, (Inet4Address) la.getAddress(), la.getPrefixLength()));
                }
            }
        }
        // O roteador do próprio celular (câmera conectada no S23) não aparece acima.
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                String name = ni.getName();
                if (!ni.isUp() || ni.isLoopback() || name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") || name.startsWith("dummy")) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    if (ia.getAddress() instanceof Inet4Address && seen.add(ia.getAddress().getHostAddress())) {
                        out.add(new PonteServer.Iface(name, (Inet4Address) ia.getAddress(), ia.getNetworkPrefixLength()));
                    }
                }
            }
        } catch (Exception e) {
            // o Android pode restringir esta lista; seguimos com o que já temos
        }
        return out;
    }
}
