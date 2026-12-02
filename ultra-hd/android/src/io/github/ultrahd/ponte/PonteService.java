package io.github.ultrahd.ponte;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import io.github.ultrahd.ponte.core.PonteServer;
import java.io.IOException;
import java.util.Collections;

/** Mantém a ponte ligada em segundo plano (com aviso fixo), enquanto o Ultra HD usa a câmera no Chrome. */
public final class PonteService extends Service {
    static final String ACTION_STOP = "io.github.ultrahd.ponte.STOP";
    private static final String CHANNEL = "ponte";
    private static final int NOTIFICATION = 1;

    static volatile boolean running;
    static volatile String status = "Ponte desligada";

    private PonteServer server;

    static void start(Context c) {
        c.startForegroundService(new Intent(c, PonteService.class));
    }

    static void stop(Context c) {
        c.startService(new Intent(c, PonteService.class).setAction(ACTION_STOP));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Ponte Wi-Fi", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Aviso enquanto a ponte entre a câmera e o Ultra HD está ligada");
        getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification n = notification("Ligada — esperando o Ultra HD");
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(NOTIFICATION, n);
        if (server == null) {
            server = new PonteServer(PonteServer.DEFAULT_PORT, Collections.singleton(BuildInfo.ORIGIN), new AndroidNet(this), new PonteServer.Listener() {
                @Override
                public void onStatus(String message) {
                    status = message;
                    getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(message));
                }
            }, BuildInfo.VERSION_NAME, BuildInfo.VERSION_CODE);
            try {
                server.start();
                running = true;
                status = "Ponte ligada — esperando o Ultra HD";
            } catch (IOException e) {
                // Porta ocupada: outra cópia da ponte já está rodando, ou outro app usa a porta.
                status = "Não consegui ligar a ponte (porta " + PonteServer.DEFAULT_PORT + " ocupada). Reinicie o celular.";
                server = null;
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
            }
        }
        return START_STICKY;
    }

    private Notification notification(String text) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stopPi = PendingIntent.getService(this, 1, new Intent(this, PonteService.class).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE);
        int icon = getResources().getIdentifier("ic_stat_ponte", "drawable", getPackageName());
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(icon != 0 ? icon : android.R.drawable.stat_sys_upload)
            .setContentTitle("Ultra HD Ponte")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPi)
            .addAction(new Notification.Action.Builder(null, "Desligar", stopPi).build())
            .build();
    }

    @Override
    public void onDestroy() {
        if (server != null) server.stop();
        server = null;
        running = false;
        if (!status.startsWith("Não consegui")) status = "Ponte desligada";
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
