package io.github.twb.core;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A lista do cartão, lida o mais rápido que dá. A câmera só conta nome, data e tamanho de um arquivo
 * por vez ou, se souber, de uma pasta inteira (tenta essa antes). O resto da pressa vem de três coisas:
 * o que já foi lido fica guardado no celular (o número de cada arquivo não muda entre conexões, conforme
 * o CamPort numa ZV-E10), o tipo que a pessoa escolheu é lido primeiro, e o mais novo vem antes.
 */
public final class CardList {
    private static final int FORMAT_MP4 = 0xB982;
    /** A partir de quantos arquivos por ler compensa separar os vídeos antes. */
    public int splitFrom = 200;

    private final File dir;
    private final SonyCamera.Log log;
    private File file;
    private final Map<Integer, SonyCard.Entry> index = new HashMap<Integer, SonyCard.Entry>();

    private int count = -1;
    private int videoCount;
    /** A câmera disse quais são os vídeos; se não, a separação é só um palpite de ordem. */
    private boolean exact;
    private final ArrayDeque<Integer> videos = new ArrayDeque<Integer>();
    private final ArrayDeque<Integer> others = new ArrayDeque<Integer>();
    private final ArrayDeque<Integer> probes = new ArrayDeque<Integer>();
    private int[] unread = {};
    private String videoDate = "";
    private String otherDate = "";
    private final Set<Integer> folders = new HashSet<Integer>();
    /** Ainda vale tentar ler por pastas inteiras. */
    private boolean byFolder;
    private long spent;
    private int asked;
    private int told;

    public CardList(File dir, SonyCamera.Log log) {
        this.dir = dir;
        this.log = log;
    }

    /** Já se sabe o que há no cartão (mesmo que falte ler parte). */
    public boolean isOpen() {
        return count >= 0;
    }

    public void reset() {
        count = -1;
        videos.clear();
        others.clear();
        probes.clear();
    }

    /** Pergunta o que há no cartão agora e devolve o que já se conhece, do mais novo para o mais antigo. */
    public List<SonyCard.Item> open(SonyCard card) throws IOException {
        reset();
        long t = System.nanoTime();
        int[] handles = card.handles();
        load(new File(dir, card.identity() + ".txt"));
        List<Integer> known = new ArrayList<Integer>();
        for (int h : handles) if (index.containsKey(h)) known.add(h);
        if (!known.isEmpty() && !same(card, known)) {
            log.log("Cartão: não é o mesmo da lista guardada; lendo tudo");
            forget();
            known.clear();
        }
        unread = new int[handles.length - known.size()];
        int n = 0;
        for (int h : handles) if (!index.containsKey(h)) unread[n++] = h;
        split(card, handles.length);
        folders.clear();
        byFolder = unread.length >= splitFrom && card.hasFolders() && !noFolders().exists();
        count = handles.length;
        spent = 0;
        asked = told = 0;
        videoDate = otherDate = "";
        log.log("Cartão: " + count + " itens em " + (System.nanoTime() - t) / 1_000_000 + " ms, " + known.size() + " já conhecidos"
                + (exact ? ", " + videoCount + " vídeos" : ""));

        List<SonyCard.Item> items = new ArrayList<SonyCard.Item>();
        for (int h : known) {
            SonyCard.Item it = card.item(index.get(h));
            if (it != null) items.add(it);
        }
        return items;
    }

    /** Confere alguns arquivos espalhados: outro cartão, ou um formatado, repetiria os números com outros arquivos. */
    private boolean same(SonyCard card, List<Integer> known) throws IOException {
        int n = Math.min(6, known.size());
        for (int i = 0; i < n; i++) {
            int h = known.get(n == 1 ? 0 : (int) ((long) i * (known.size() - 1) / (n - 1)));
            if (!card.entry(h).line().equals(index.get(h).line())) return false;
        }
        return true;
    }

    private void split(SonyCard card, int total) throws IOException {
        exact = false;
        videoCount = 0;
        if (unread.length < splitFrom) {
            for (int h : unread) others.add(h);
            return;
        }
        int[] v = card.handles(FORMAT_MP4);
        if (v != null && v.length > 0 && v.length < total) {
            Set<Integer> set = new HashSet<Integer>();
            for (int h : v) set.add(h);
            for (int h : unread) (set.contains(h) ? videos : others).add(h);
            exact = true;
            videoCount = set.size();
            return;
        }
        // Não separa: uma amostra a cada tantos mostra em que trechos da lista estão os vídeos.
        int step = Math.max(8, unread.length / 64);
        for (int i = step / 2; i < unread.length; i += step) probes.add(unread[i]);
    }

    private void guess() {
        int step = Math.max(8, unread.length / 64);
        for (int i = 0; i < unread.length; i++) {
            if (index.containsKey(unread[i])) continue;
            int near = Math.min(i / step * step + step / 2, unread.length - 1);
            SonyCard.Entry e = index.get(unread[near]);
            (e != null && e.format == FORMAT_MP4 ? videos : others).add(unread[i]);
        }
    }

    /**
     * Lê mais alguns arquivos. Primeiro os do tipo pedido; quando acabam, o resto.
     *
     * @param want video, foto (inclui RAW) ou vazio para tudo
     */
    public List<SonyCard.Item> more(SonyCard card, String want, int n) throws IOException {
        List<SonyCard.Item> found = new ArrayList<SonyCard.Item>();
        List<SonyCard.Entry> fresh = new ArrayList<SonyCard.Entry>();
        if (byFolder && !complete()) {
            folder(card, want, fresh);
            for (SonyCard.Entry e : fresh) {
                SonyCard.Item it = card.item(e);
                if (it != null) found.add(it);
            }
            save(fresh);
            return found;
        }
        long t = System.nanoTime();
        try {
            for (int i = 0; i < n && !complete(); i++) {
                boolean probing = !probes.isEmpty();
                boolean video = !probing && videoNext(want);
                int h = (probing ? probes : video ? videos : others).peek();
                SonyCard.Entry e;
                try {
                    e = card.entry(h);
                } catch (IOException ex) {
                    if (card.isClosed()) throw ex;
                    (probing ? probes : video ? videos : others).poll(); // esse arquivo não abre: segue sem ele
                    log.log("Cartão: " + ex.getMessage());
                    if (probing && probes.isEmpty()) guess();
                    continue;
                }
                (probing ? probes : video ? videos : others).poll();
                asked++;
                index.put(h, e);
                fresh.add(e);
                if (!e.date.isEmpty()) {
                    if (video) videoDate = e.date;
                    else if (!probing) otherDate = e.date;
                }
                SonyCard.Item it = card.item(e);
                if (it != null) found.add(it);
                if (probing && probes.isEmpty()) guess();
            }
        } finally {
            spent += System.nanoTime() - t;
            save(fresh);
        }
        if (complete() && asked > 0) {
            log.log(String.format(java.util.Locale.ROOT, "Cartão: lista completa, %d lidos agora em %.1f s (%.1f ms cada)", asked, spent / 1e9, spent / 1e6 / asked));
            asked = 0;
        } else if (asked >= told + 300) {
            told = asked;
            log.log(String.format(java.util.Locale.ROOT, "Cartão: %d lidos um a um, %.0f ms cada", asked, spent / 1e6 / asked));
        }
        return found;
    }

    private File noFolders() {
        return new File(file.getPath() + ".um-a-um");
    }

    /** Pega um arquivo ainda não lido e pede a pasta dele inteira. Se algo não bate, volta a ler um a um. */
    private void folder(SonyCard card, String want, List<SonyCard.Entry> fresh) throws IOException {
        // Começa pela pasta dos vídeos, que costuma ser a menor, para saber se compensa.
        ArrayDeque<Integer> q = exact && folders.isEmpty() && !videos.isEmpty() || probes.isEmpty() && videoNext(want) ? videos : probes.isEmpty() ? others : probes;
        byFolder = false;
        long t = System.nanoTime();
        SonyCard.Entry first = card.entry(q.peek());
        double one = (System.nanoTime() - t) / 1e6;
        index.put(first.handle, first);
        fresh.add(first);
        if (first.parent != 0 && folders.add(first.parent)) {
            t = System.nanoTime();
            try {
                List<SonyCard.Entry> all = card.folder(first.parent);
                double ms = (System.nanoTime() - t) / 1e6;
                SonyCard.Entry twin = null;
                for (SonyCard.Entry e : all) if (e.handle == first.handle) twin = e;
                if (twin == null) log.log("Cartão: a pasta veio sem o arquivo (" + all.size() + " itens)");
                else {
                    int cut = twin.date.startsWith(first.date) ? first.date.length() : twin.date.length();
                    twin.date = twin.date.substring(0, cut);
                    if (!twin.line().equals(first.line())) log.log("Cartão: a pasta não confere: " + twin.line() + " e " + first.line());
                    else {
                        Set<Integer> missing = new HashSet<Integer>();
                        for (int h : unread) if (!index.containsKey(h)) missing.add(h);
                        for (SonyCard.Entry e : all) {
                            if (!missing.contains(e.handle) || e.name.isEmpty() || e.format == 0) continue;
                            if (e.date.length() > cut) e.date = e.date.substring(0, cut);
                            index.put(e.handle, e);
                            fresh.add(e);
                        }
                        log.log(String.format(java.util.Locale.ROOT, "Cartão: pasta com %d itens em %.1f s (%.1f ms cada; um a um, %.0f ms)", all.size(), ms / 1000, ms / all.size(), one));
                        byFolder = ms / all.size() < Math.max(20, one / 2); // senão uma pasta grande só faria esperar no escuro
                    }
                }
            } catch (IOException e) {
                log.log("Cartão: não lê por pasta: " + e.getMessage());
                if (e.getCause() instanceof java.net.SocketTimeoutException) {
                    dir.mkdirs();
                    noFolders().createNewFile(); // travou a câmera: não tenta mais com este cartão
                }
                if (card.isClosed()) {
                    save(fresh);
                    throw e;
                }
            }
        }
        for (ArrayDeque<Integer> d : java.util.Arrays.asList(videos, others, probes)) {
            for (java.util.Iterator<Integer> i = d.iterator(); i.hasNext(); ) if (index.containsKey(i.next())) i.remove();
        }
        if (videos.size() + others.size() + probes.size() < 30) byFolder = false;
        if (complete()) log.log("Cartão: lista completa, por pastas");
    }

    private boolean videoNext(String want) {
        if (videos.isEmpty() || others.isEmpty()) return others.isEmpty();
        if (want.equals("video")) return true;
        if (want.equals("foto")) return false;
        // Tudo: segue pela fila cuja última data é a mais nova, para as duas descerem juntas no tempo.
        return videoDate.isEmpty() || !otherDate.isEmpty() && videoDate.compareTo(otherDate) >= 0;
    }

    public boolean complete() {
        return videos.isEmpty() && others.isEmpty() && probes.isEmpty();
    }

    private int left(String want) {
        if (exact && want.equals("video")) return videos.size();
        if (exact && want.equals("foto")) return others.size();
        if (!probes.isEmpty()) return Math.max(1, unread.length - asked);
        return videos.size() + others.size();
    }

    public int total(String want) {
        return !exact || want.isEmpty() ? Math.max(0, count) : want.equals("video") ? videoCount : count - videoCount;
    }

    public int read(String want) {
        return Math.max(0, total(want) - left(want));
    }

    /** Tudo o que a pessoa pediu já está na tela. */
    public boolean done(String want) {
        return left(want) == 0;
    }

    // ---- guardado no celular: uma linha por arquivo ----

    private void load(File f) {
        file = f;
        index.clear();
        if (!f.exists()) return;
        try {
            BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8));
            try {
                for (String s; (s = r.readLine()) != null; ) {
                    SonyCard.Entry e = SonyCard.Entry.parse(s);
                    if (e != null) index.put(e.handle, e);
                }
            } finally {
                r.close();
            }
        } catch (IOException e) {
            index.clear(); // sem a lista guardada, só demora mais
        }
    }

    private void save(List<SonyCard.Entry> fresh) {
        if (fresh.isEmpty() || file == null) return;
        try {
            dir.mkdirs();
            Writer w = new OutputStreamWriter(new FileOutputStream(file, true), StandardCharsets.UTF_8);
            try {
                StringBuilder sb = new StringBuilder("\n"); // se a gravação anterior foi cortada, não emenda nela
                for (SonyCard.Entry e : fresh) sb.append(e.line()).append('\n');
                w.write(sb.toString());
            } finally {
                w.close();
            }
        } catch (IOException e) {
            log.log("Lista do cartão não guardada: " + e.getMessage());
        }
    }

    /** O guardado não vale mais: a próxima abertura lê tudo de novo. */
    public void forget() {
        index.clear();
        if (file != null) file.delete();
    }
}
