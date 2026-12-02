package io.github.ultrahd.ponte.jvm;

import io.github.ultrahd.ponte.core.PonteServer;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * A mesma ponte do app Android, rodando num computador (testes e desenvolvimento).
 * Uso: java PonteMain [--port 15741] [--origin https://exemplo] ...
 * Escreve "PONTE_PORT=<porta>" quando estiver pronta.
 */
public final class PonteMain {
    public static void main(String[] args) throws Exception {
        final PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8");
        int port = PonteServer.DEFAULT_PORT;
        Set<String> origins = new LinkedHashSet<String>();
        for (int i = 0; i < args.length; i++) {
            if ("--port".equals(args[i])) port = Integer.parseInt(args[++i]);
            else if ("--origin".equals(args[i])) origins.add(args[++i]);
        }
        PonteServer.Net net = new PonteServer.Net() {
            public Socket connect(InetAddress address, int p, int timeoutMs) throws IOException {
                Socket s = new Socket();
                try {
                    s.connect(new InetSocketAddress(address, p), timeoutMs);
                } catch (IOException e) {
                    s.close();
                    throw e;
                }
                return s;
            }

            public List<PonteServer.Iface> interfaces() {
                List<PonteServer.Iface> out = new ArrayList<PonteServer.Iface>();
                try {
                    for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                        if (!ni.isUp()) continue;
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            if (ia.getAddress() instanceof Inet4Address) {
                                out.add(new PonteServer.Iface(ni.getName(), (Inet4Address) ia.getAddress(), ia.getNetworkPrefixLength()));
                            }
                        }
                    }
                } catch (IOException e) {
                    // sem interfaces
                }
                return out;
            }
        };
        PonteServer server = new PonteServer(port, origins, net, new PonteServer.Listener() {
            public void onStatus(String message) {
                out.println("[ponte] " + message);
            }
        }, "jvm", 1);
        server.start();
        out.println("PONTE_PORT=" + server.port());
        Thread.currentThread().join();
    }
}
