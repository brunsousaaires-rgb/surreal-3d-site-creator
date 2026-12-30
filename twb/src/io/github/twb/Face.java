package io.github.twb;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.PointF;
import android.media.FaceDetector;

/** Acha o rosto na imagem da ZV-E10, também quando ela está virada de lado para gravar em pé. */
final class Face {
    /** A imagem com o rosto de pé. */
    Bitmap picture;
    /** Meio dos olhos e distância entre eles, em pontos de `picture`. */
    float x;
    float y;
    float eyes;
    /** Quartos de volta dados na imagem. */
    int turns;

    /** @param hint a volta que deu certo da última vez, para tentar primeiro */
    static Face find(Bitmap b, int hint) {
        for (int turns : new int[] {hint, 0, 1, 3}) {
            Bitmap p = turn(b, turns);
            try {
                FaceDetector.Face[] found = new FaceDetector.Face[4];
                int n = new FaceDetector(p.getWidth(), p.getHeight(), found.length).findFaces(p, found);
                FaceDetector.Face best = null;
                for (int i = 0; i < n; i++) {
                    if (found[i].confidence() < FaceDetector.Face.CONFIDENCE_THRESHOLD) continue;
                    if (best == null || found[i].eyesDistance() > best.eyesDistance()) best = found[i];
                }
                if (best == null) continue;
                Face f = new Face();
                PointF m = new PointF();
                best.getMidPoint(m);
                f.picture = p;
                f.x = m.x;
                f.y = m.y;
                f.eyes = best.eyesDistance();
                f.turns = turns;
                return f;
            } catch (RuntimeException | LinkageError e) {
                return null; // este Android não traz o detector: fica o círculo do meio
            }
        }
        return null;
    }

    /** O detector só aceita RGB 565 e largura par. */
    private static Bitmap turn(Bitmap b, int turns) {
        Matrix m = new Matrix();
        m.postRotate(90 * turns);
        Bitmap r = turns == 0 ? b : Bitmap.createBitmap(b, 0, 0, b.getWidth(), b.getHeight(), m, true);
        Bitmap p = Bitmap.createBitmap(r.getWidth() & ~1, r.getHeight(), Bitmap.Config.RGB_565);
        new Canvas(p).drawBitmap(r, 0, 0, null);
        return p;
    }
}
