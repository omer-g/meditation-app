package com.meditationgong.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

public class GongPlaybackService extends Service {

    public static final String ACTION_START_SESSION = "com.meditationgong.app.action.START_SESSION";
    public static final String ACTION_PLAY_GONG = "com.meditationgong.app.action.PLAY_GONG";
    public static final String ACTION_END_SESSION = "com.meditationgong.app.action.END_SESSION";

    private static final String CHANNEL_ID = "meditation-session";
    private static final int NOTIFICATION_ID = 2;
    private static final long PLAYBACK_SAFETY_TIMEOUT_MS = 55_000;

    private MediaPlayer mediaPlayer;
    private PowerManager.WakeLock wakeLock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable playbackSafetyTimeout = this::endSession;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), foregroundServiceType());

        if (ACTION_PLAY_GONG.equals(action)) {
            playGong();
        } else if (ACTION_END_SESSION.equals(action)) {
            endSession();
        }
        // ACTION_START_SESSION: notification is already shown above, nothing else to do yet.

        return START_NOT_STICKY;
    }

    private void playGong() {
        PowerManager powerManager = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "meditationgong:gong-playback");
        wakeLock.acquire(PLAYBACK_SAFETY_TIMEOUT_MS);

        handler.postDelayed(playbackSafetyTimeout, PLAYBACK_SAFETY_TIMEOUT_MS);

        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            );
            mediaPlayer.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            mediaPlayer.setDataSource(getResources().openRawResourceFd(R.raw.end_gong));
            mediaPlayer.setOnCompletionListener(mp -> endSession());
            mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                endSession();
                return true;
            });
            mediaPlayer.prepare();
            mediaPlayer.start();
        } catch (Exception e) {
            endSession();
        }
    }

    private int foregroundServiceType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
        }
        return 0;
    }

    private Notification buildNotification() {
        NotificationManager notificationManager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Meditation session",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setSound(null, null);
            notificationManager.createNotificationChannel(channel);
        }

        Intent openAppIntent = new Intent(this, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Session in progress")
            .setSmallIcon(R.drawable.ic_stat_session)
            .setColor(0xFF0C8599)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();
    }

    private void endSession() {
        handler.removeCallbacks(playbackSafetyTimeout);

        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (IllegalStateException ignored) {}
            mediaPlayer.release();
            mediaPlayer = null;
        }

        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;

        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        endSession();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
