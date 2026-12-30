package io.github.twb;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.ColorSpace;
import android.graphics.ImageDecoder;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.util.Size;
import io.github.twb.core.CameraException;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** A imagem que a pessoa escolheu no celular (ou um quadro do vídeo), reduzida e guardada no app. */
final class Picked {
    private static final int SIDE = 1280;

    private Picked() {}

    static File file(Context c, String what) {
        return new File(c.getFilesDir(), "escolhida-" + what + ".jpg");
    }

    static boolean isVideo(Context c, Uri uri) {
        String type = c.getContentResolver().getType(uri);
        return type != null && type.startsWith("video/");
    }

    /** @param end em vídeo: o último quadro, e não o primeiro */
    static void keep(Context c, Uri uri, String what, boolean end) throws IOException {
        Bitmap b = isVideo(c, uri) ? frame(c, uri, end) : ImageDecoder.decodeBitmap(ImageDecoder.createSource(c.getContentResolver(), uri), new ImageDecoder.OnHeaderDecodedListener() {
            @Override
            public void onHeaderDecoded(ImageDecoder d, ImageDecoder.ImageInfo info, ImageDecoder.Source s) {
                Size z = info.getSize();
                double k = Math.min(1, (double) SIDE / Math.max(z.getWidth(), z.getHeight()));
                d.setTargetSize(Math.max(1, (int) (z.getWidth() * k)), Math.max(1, (int) (z.getHeight() * k)));
                d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                d.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
            }
        });
        if (b == null) throw new CameraException("Não consegui abrir esse arquivo.");
        ByteArrayOutputStream o = new ByteArrayOutputStream(200_000);
        b.compress(Bitmap.CompressFormat.JPEG, 90, o);
        write(file(c, what), o.toByteArray());
    }

    static void write(File f, byte[] data) throws IOException {
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(data);
        }
    }

    private static Bitmap frame(Context c, Uri uri, boolean end) throws IOException {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(c, uri);
            String ms = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            long last = ms == null ? 0 : Long.parseLong(ms);
            if (!end) return r.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST, SIDE, SIDE);
            // O finzinho às vezes não abre: recua aos poucos.
            for (long back : new long[] {60, 250, 1000, last}) {
                Bitmap b = r.getScaledFrameAtTime(Math.max(0, last - back) * 1000, MediaMetadataRetriever.OPTION_CLOSEST, SIDE, SIDE);
                if (b != null) return b;
            }
            return null;
        } catch (RuntimeException e) {
            throw new CameraException("Não consegui ler esse vídeo.");
        } finally {
            r.release();
        }
    }
}
