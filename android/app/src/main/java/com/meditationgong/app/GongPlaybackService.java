package com.meditationgong.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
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

    // Gong-state events forwarded to JS — fired ONLY on the irregular (delayed)
    // path. The normal gong plays exactly at endAt, which the web already knows,
    // so it needs no signal. A wait is the only thing that shifts the timeline.
    private static final String EVENT_WAIT_STARTED = "gongWaitStarted";
    private static final String EVENT_WAIT_ENDED = "gongWaitEnded";

    private static final String CHANNEL_ID = "meditation-session";
    private static final int NOTIFICATION_ID = 2;
    private static final int ALARM_REQUEST_CODE = 1001;
    private static final long PLAYBACK_SAFETY_TIMEOUT_MS = 55_000;
    // How long the gong will wait for audio focus (e.g. a phone call to end)
    // before giving up. Mirrors the web-side MAX_PAUSE_MS grace window.
    private static final long GONG_GRACE_TIMEOUT_MS = 32_000;

    /**
     * The PendingIntent the exact alarm fires to play the gong. Built here so the
     * plugin (which schedules/cancels the alarm) and this service (which cancels
     * it on swipe-away, see {@link #onTaskRemoved}) share one identical definition
     * — AlarmManager.cancel() only matches an intent with the same action, request
     * code, and flags.
     */
    static PendingIntent buildGongPendingIntent(Context context) {
        Intent intent = new Intent(context, GongPlaybackService.class);
        intent.setAction(ACTION_PLAY_GONG);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getForegroundService(context, ALARM_REQUEST_CODE, intent, flags);
    }

    /**
     * True if the gong alarm is currently registered. FLAG_NO_CREATE returns null
     * when no matching PendingIntent exists — which is the case after a force-stop
     * (the OS drops the app's alarms). Note this only distinguishes force-stop from
     * a live session BEFORE the alarm fires; once it fires the one-shot alarm is
     * consumed, so callers must not rely on this during the gong tail.
     */
    static boolean isGongAlarmScheduled(Context context) {
        Intent intent = new Intent(context, GongPlaybackService.class);
        intent.setAction(ACTION_PLAY_GONG);
        int flags = PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getForegroundService(context, ALARM_REQUEST_CODE, intent, flags) != null;
    }

    /** Start this foreground service, using the API-appropriate entry point. */
    static void startService(Context context, Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }

    private static final AudioAttributes GONG_AUDIO_ATTRIBUTES =
        new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();

    private MediaPlayer mediaPlayer;
    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private boolean playbackStarted = false;
    private boolean waitingForFocus = false;
    private boolean pausedForFocus = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable playbackSafetyTimeout = this::endSession;
    private final Runnable graceTimeout = this::onGraceTimeout;

    // The gong waits on a call symmetrically, before OR during playback:
    //  - Before the gong (focus DELAYED at request time): we don't play into the
    //    call; the system delivers GAIN when it ends and we start from 0.
    //  - During the gong (focus LOSS while playing): we pause and resume from the
    //    paused position when GAIN arrives.
    // Either way we cap the wait at GONG_GRACE_TIMEOUT_MS; if focus hasn't come
    // back by then the session ends without (finishing) the gong. Both cases emit
    // gongWaitStarted/gongWaitEnded so the web holds and re-anchors the bar.
    private final AudioManager.OnAudioFocusChangeListener focusChangeListener =
        focusChange -> {
            if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                if (waitingForFocus) {
                    handler.removeCallbacks(graceTimeout);
                    startPlayback();
                } else if (pausedForFocus) {
                    handler.removeCallbacks(graceTimeout);
                    resumePlayback();
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                if (playbackStarted && !pausedForFocus) {
                    pausePlayback();
                }
            }
        };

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
        // Cover both the grace wait and the playback that follows it.
        wakeLock.acquire(GONG_GRACE_TIMEOUT_MS + PLAYBACK_SAFETY_TIMEOUT_MS);

        int result = requestAudioFocus();

        if (result == AudioManager.AUDIOFOCUS_REQUEST_DELAYED) {
            // Focus is held by a call. The system will deliver GAIN to our
            // listener when the call ends; play then. Give up after the grace
            // window so a long call doesn't leave the service hanging. Tell the
            // web to hold the progress bar — the gong's end time is now unknown.
            waitingForFocus = true;
            GongAlarmPlugin.emitGongEvent(EVENT_WAIT_STARTED);
            handler.postDelayed(graceTimeout, GONG_GRACE_TIMEOUT_MS);
        } else {
            // GRANTED, FAILED, or pre-O (no delayed focus): play now. The gong
            // is the whole point of the app, so we play even if focus was not
            // granted rather than suppress it.
            startPlayback();
        }
    }

    private void onGraceTimeout() {
        // The call never ended within the grace window; give up on the gong.
        // Tell the web the wait ended without playing so it ends the session.
        GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", 0);
        endSession();
    }

    private void startPlayback() {
        // If this playback is resolving a wait, tell the web the gong is finally
        // starting so it re-anchors the progress bar to the real start time.
        if (waitingForFocus) {
            waitingForFocus = false;
            GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", System.currentTimeMillis());
        }
        playbackStarted = true;
        handler.postDelayed(playbackSafetyTimeout, PLAYBACK_SAFETY_TIMEOUT_MS);

        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setAudioAttributes(GONG_AUDIO_ATTRIBUTES);
            mediaPlayer.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            AssetFileDescriptor afd = getResources().openRawResourceFd(R.raw.end_gong);
            mediaPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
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

    private void pausePlayback() {
        // A call took focus mid-gong. Pause (don't tear down) and wait for it to
        // end, capped at the grace window. Freeze the web progress bar. The 55s
        // playback safety timeout must not fire while we're parked, so drop it.
        if (mediaPlayer == null) return;
        try {
            if (mediaPlayer.isPlaying()) mediaPlayer.pause();
        } catch (IllegalStateException ignored) {
            return;
        }
        pausedForFocus = true;
        handler.removeCallbacks(playbackSafetyTimeout);
        GongAlarmPlugin.emitGongEvent(EVENT_WAIT_STARTED);
        handler.postDelayed(graceTimeout, GONG_GRACE_TIMEOUT_MS);
    }

    private void resumePlayback() {
        if (mediaPlayer == null) {
            endSession();
            return;
        }
        pausedForFocus = false;
        // Re-anchor the web bar: we resume from the paused position, so the new
        // visual end is now + (gongDurationMs - position). Reporting
        // startedAt = now - position makes the web's (startedAt + gongDurationMs)
        // land exactly there, reusing its normal re-anchor math. Trailing silence
        // in the gong file counts as remaining time — that's fine.
        long startedAt = System.currentTimeMillis() - mediaPlayer.getCurrentPosition();
        GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", startedAt);
        handler.postDelayed(playbackSafetyTimeout, PLAYBACK_SAFETY_TIMEOUT_MS);
        try {
            // A focus loss only pauses the MediaPlayer; it does not tear down the
            // audio track. A bare start() from the paused position resumes audibly
            // (verified on-device with a mid-gong call). No seek/re-prime needed.
            mediaPlayer.start();
        } catch (IllegalStateException e) {
            endSession();
        }
    }

    private int requestAudioFocus() {
        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (audioManager == null) return AudioManager.AUDIOFOCUS_REQUEST_FAILED;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest =
                new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(GONG_AUDIO_ATTRIBUTES)
                    .setAcceptsDelayedFocusGain(true)
                    .setOnAudioFocusChangeListener(focusChangeListener)
                    .build();
            return audioManager.requestAudioFocus(audioFocusRequest);
        } else {
            return audioManager.requestAudioFocus(
                focusChangeListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            );
        }
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
                audioFocusRequest = null;
            }
        } else {
            audioManager.abandonAudioFocus(focusChangeListener);
        }
        audioManager = null;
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
            // Some devices pulse the notification LED on the first post of even a
            // silent, low-importance ongoing notification (seen right after the
            // start gong, and again at the end gong). Disable the light at the
            // channel level, which is where that behavior is controlled. NOTE:
            // channel settings are immutable once created, so this only takes
            // effect on a FRESH install (uninstall / clear data), not an update.
            channel.enableLights(false);
            channel.setLightColor(0);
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
            // The service re-posts this same notification when the gong-play
            // intent fires at endAt; without this, that re-post re-alerts and
            // pulses the notification LED / ambient display exactly as the gong
            // starts. Alert only on the first (session-start) post.
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();
    }

    /**
     * Clear the session-end marker that JS persists via @capacitor/preferences,
     * so the UI does not restore a "still playing" state on reopen after the user
     * swiped the session away. Capacitor stores keys verbatim in the
     * "CapacitorStorage" SharedPreferences group; this must stay in sync with
     * SESSION_END_AT_KEY in src/utils/androidGong.ts.
     */
    private void clearPersistedSessionEnd() {
        SharedPreferences prefs = getSharedPreferences("CapacitorStorage", MODE_PRIVATE);
        prefs.edit().remove("session-end-at").apply();
    }

    private void endSession() {
        handler.removeCallbacks(playbackSafetyTimeout);
        handler.removeCallbacks(graceTimeout);
        // If we were parked waiting for focus (before the gong, or paused mid-gong)
        // and get torn down another way (e.g. swipe-away), tell the web the wait
        // ended without (re)playing so its held progress bar doesn't stay stuck.
        if (waitingForFocus || pausedForFocus) {
            waitingForFocus = false;
            pausedForFocus = false;
            GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", 0);
        }
        playbackStarted = false;

        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (IllegalStateException ignored) {}
            mediaPlayer.release();
            mediaPlayer = null;
        }

        abandonAudioFocus();

        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;

        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The user swiped the app away from recents. Treat that as an explicit
        // "stop, don't ring" — a quick way to abort a session (e.g. a call came
        // in) without waiting for the gong. Cancel the pending alarm and tear the
        // session down. A silent OS kill (memory/Doze) does NOT call this, so
        // those sessions survive and still ring, with the UI restored on reopen.
        AlarmManager alarmManager = (AlarmManager) getSystemService(ALARM_SERVICE);
        if (alarmManager != null) {
            alarmManager.cancel(buildGongPendingIntent(this));
        }
        clearPersistedSessionEnd();
        endSession();
        super.onTaskRemoved(rootIntent);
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
