package io.github.twb;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Size;
import io.github.twb.core.CameraException;
import io.github.twb.core.SonyCard;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** As fotos e os vídeos já transferidos: DCIM/TWB, visível na galeria do celular. */
final class Album {
    private static final String FOLDER = Environment.DIRECTORY_DCIM + "/TWB/";

    interface Writer {
        void write(OutputStream out) throws IOException;
    }

    private final Context context;
    private final ContentResolver resolver;

    Album(Context context) {
        this.context = context;
        this.resolver = context.getContentResolver();
    }

    private static Uri collection(boolean video) {
        return video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
    }

    private static String mime(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (ext.equals("arw")) return "image/x-sony-arw";
        if (ext.equals("hif") || ext.equals("heif")) return "image/heif";
        if (ext.equals("mov")) return "video/quicktime";
        if (ext.equals("mts") || ext.equals("m2ts")) return "video/mp2t";
        return ext.equals("mp4") ? "video/mp4" : "image/jpeg";
    }

    static long freeBytes() {
        return new android.os.StatFs(Environment.getExternalStorageDirectory().getPath()).getAvailableBytes();
    }

    /** Só aparece na galeria depois de completo; se algo falhar, não sobra pedaço. */
    void save(SonyCard.Item it, Writer writer) throws IOException {
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, it.name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime(it.name));
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, FOLDER);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(collection(it.kind.equals("video")), v);
        if (uri == null) throw new CameraException("O celular não deixou criar o arquivo na galeria.");
        boolean ok = false;
        try {
            OutputStream out = resolver.openOutputStream(uri);
            if (out == null) throw new CameraException("O celular não deixou gravar na galeria.");
            try {
                writer.write(out);
            } finally {
                out.close();
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            ok = resolver.update(uri, done, null, null) > 0;
            if (!ok) throw new CameraException("O celular não concluiu a gravação na galeria.");
        } finally {
            if (!ok) resolver.delete(uri, null, null);
        }
    }

    /** O que este app já transferiu, do mais novo para o mais antigo. */
    JSONArray list() {
        JSONArray out = new JSONArray();
        String[] columns = {MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_ADDED};
        for (int video = 0; video < 2; video++) {
            Cursor c = resolver.query(collection(video == 1), columns, MediaStore.MediaColumns.RELATIVE_PATH + "=?", new String[] {FOLDER}, null);
            if (c == null) continue;
            try {
                while (c.moveToNext()) {
                    String name = c.getString(1);
                    JSONObject o = new JSONObject();
                    o.put("id", (video == 1 ? "v" : "i") + c.getLong(0));
                    o.put("name", name);
                    o.put("size", c.getLong(2));
                    o.put("added", c.getLong(3));
                    o.put("kind", video == 1 ? "video" : name.toLowerCase(Locale.ROOT).endsWith(".arw") ? "raw" : "foto");
                    out.put(o);
                }
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            } finally {
                c.close();
            }
        }
        return out;
    }

    private static Uri uri(String id) {
        return ContentUris.withAppendedId(collection(id.charAt(0) == 'v'), Long.parseLong(id.substring(1)));
    }

    /** Miniatura feita pelo Android, inclusive de vídeo (um quadro dele). */
    byte[] thumb(String id) throws IOException {
        Bitmap b = resolver.loadThumbnail(uri(id), new Size(360, 360), null);
        ByteArrayOutputStream o = new ByteArrayOutputStream(32768);
        b.compress(Bitmap.CompressFormat.JPEG, 82, o);
        b.recycle();
        return o.toByteArray();
    }

    /** Abre na galeria ou no player do celular. */
    void open(String id) {
        Uri u = uri(id);
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, resolver.getType(u))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(i);
    }
}
