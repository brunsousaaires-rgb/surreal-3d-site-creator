package io.github.twb;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.IBinder;
import android.os.PowerManager;

/** Existe só enquanto há transferência: impede o Android de parar o app com a tela apagada ou em outro app. */
public final class TransferService extends Service {
    private static final String CHANNEL = "transferencia";
    private static final int ID = 1;
    private static final long MAX_MS = 6 * 60 * 60 * 1000L;

    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    static void start(Context c) {
        try {
            c.startService(new Intent(c, TransferService.class));
        } catch (IllegalStateException e) {
            // o app já saiu da frente: a transferência segue enquanto o Android deixar
        }
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, TransferService.class));
    }

    static void progress(Context c, String text, int percent) {
        c.getSystemService(NotificationManager.class).notify(ID, build(c, text, percent));
    }

    private static Notification build(Context c, String text, int percent) {
        PendingIntent open = PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(c, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Transferindo da câmera")
                .setContentText(text)
                .setProgress(100, percent, percent < 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open)
                .build();
    }

    @Override
    @SuppressWarnings("deprecation") // o modo que substitui este só existe do Android 10 em diante e exige a tela ligada
    public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class)
                .createNotificationChannel(new NotificationChannel(CHANNEL, "Transferências", NotificationManager.IMPORTANCE_LOW));
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "twb:transferencia");
        wake.acquire(MAX_MS);
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "twb");
        wifi.acquire();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(ID, build(this, "Preparando", -1), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wake.isHeld()) wake.release();
        if (wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
