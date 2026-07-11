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

    // The exact end-of-session time (RTC millis), passed in on ACTION_START_SESSION.
    // Needed natively so an opening-gong delay can push the closing alarm + the
    // persisted end without a JS round-trip (JS may be dead during a call).
    public static final String EXTRA_END_AT = "com.meditationgong.app.extra.END_AT";

    // Which gong a playback cycle is handling. The focus/play/pause/resume
    // machinery is identical for both; only completion and the delay-push differ.
    private static final int GONG_OPENING = 0;
    private static final int GONG_CLOSING = 1;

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

    // Stopping an actively-playing gong is faded, not hard-cut. A bare stop()/
    // reset() on this device's NuPlayer does an internal pause->stop->setVolume(1)
    // ->start->stop dance that briefly replays a buffered chunk at full volume —
    // heard as a "gap then a burst of gong" after tapping stop (confirmed in the
    // AudioTrack log). Ramping the MediaPlayer volume to 0 first means whatever
    // that teardown replays is already silent. Also just feels more intentional
    // than a hard cut. ~150ms is inaudible as a delay but long enough to mask it.
    private static final long FADE_OUT_MS = 150;
    private static final int FADE_OUT_STEPS = 8;
    // After the ramp reaches a true 0, keep the player at 0 for this many extra
    // ticks before releasing, so the last audible audio fully drains out of the
    // pipeline first. Nobody hears when we actually release, so we can be generous;
    // a too-short hold was leaving a soft tail of the gong at teardown.
    private static final int FADE_OUT_HOLD_STEPS = 6;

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
    // Set once endSession() begins, so a re-entrant call (onDestroy after
    // stopSelf, a safety timeout firing during the fade, etc.) doesn't start a
    // second teardown/fade or double stopSelf while one is already in flight.
    private boolean tearingDown = false;

    // Which gong the current focus/playback cycle is handling (GONG_OPENING or
    // GONG_CLOSING). Set before requesting focus; read by the completion and
    // delay-push logic, which is the only place the two gongs diverge.
    private int activeGong = GONG_CLOSING;

    // The nominal closing time (RTC millis) for this session, from ACTION_START_SESSION.
    // The opening-gong push moves both this-derived alarm and the persisted end.
    private long sessionEndAt = 0;

    // Wall-clock instant the opening-gong wait began (focus DELAYED or paused),
    // so on resume we can push the closing alarm + persisted end by the elapsed
    // delay. 0 = not currently waiting. Only meaningful while activeGong == OPENING.
    private long openingWaitStartedAt = 0;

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
    private boolean safeIsPlaying() {
        try { return mediaPlayer != null && mediaPlayer.isPlaying(); }
        catch (IllegalStateException e) { return false; }
    }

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
            playGong(GONG_CLOSING);
        } else if (ACTION_END_SESSION.equals(action)) {
            endSession();
        } else if (ACTION_START_SESSION.equals(action)) {
            // Remember the nominal end so an opening-gong delay can push it. Then
            // play the opening gong through the same focus path as the closing one.
            sessionEndAt = intent.getLongExtra(EXTRA_END_AT, 0);
            playGong(GONG_OPENING);
        }

        return START_NOT_STICKY;
    }

    private void playGong(int gong) {
        activeGong = gong;
        PowerManager powerManager = (PowerManager) getSystemService(POWER_SERVICE);
        // Release any prior wakelock before reassigning so a re-entry can't leak
        // one. In the normal flow finishOpeningGong() already released the opening
        // gong's lock before the closing alarm fires here; this guards future
        // changes that might not.
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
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
            if (activeGong == GONG_OPENING) openingWaitStartedAt = System.currentTimeMillis();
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
        // The call outlasted the grace window (e.g. an answered call / a real
        // conversation) — treat the session as forfeited and end it cleanly.
        forfeitSession();
    }

    // End the session cleanly when a gong can't be delivered because of a call:
    // the grace window elapsed, OR the player errored while parked in a call-wait.
    // Symmetric with the swipe-away teardown (onTaskRemoved): tell JS the wait
    // ended without a gong (startedAt:0 -> resetPlaybackState), and for the opening
    // gong cancel the still-armed closing alarm + clear the persisted end so no
    // phantom closing gong fires into a session the user already left. (For the
    // closing gong the alarm has already fired and is consumed — nothing to cancel.)
    private void forfeitSession() {
        // Note: we don't emit gongWaitEnded here — endSession() below does it via
        // its waitingForFocus/pausedForFocus guard (those flags are still set),
        // so JS gets exactly one resetPlaybackState.
        if (activeGong == GONG_OPENING) {
            AlarmManager alarmManager = (AlarmManager) getSystemService(ALARM_SERVICE);
            if (alarmManager != null) {
                alarmManager.cancel(buildGongPendingIntent(this));
            }
            clearPersistedSessionEnd();
        }
        endSession();
    }

    // A wait (pre-play DELAYED or mid-play pause) just resolved and we're about to
    // (re)start. Tell JS to un-freeze and re-anchor. The two gongs re-anchor on
    // different quantities, so the event payload differs:
    //  - Opening: the call stole meditation time. Commit the push natively first,
    //    then send the new pushed `endAt`; JS sets the whole-session visual end to
    //    endAt + closingGongDuration. (`startedAt:0` marks "not the closing math".)
    //  - Closing: re-anchor to when this gong (re)starts, so the bar tracks the
    //    gong tail. startedAt = now - position (resume) or now (fresh play).
    //    NB: if the resume falls back to reprimeAndResume() (answered call), the
    //    gong actually restarts from 0, so the bar (anchored to now - position)
    //    reaches 100% ~position ms before the audio tail ends. Negligible and only
    //    on that rare fallback; not worth complicating the common-path anchor.
    private void emitWaitEndedForResume() {
        if (activeGong == GONG_OPENING) {
            pushSessionEndByOpeningDelay();
            GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", 0, "endAt", sessionEndAt);
        } else {
            long position = mediaPlayer != null ? mediaPlayer.getCurrentPosition() : 0;
            long startedAt = System.currentTimeMillis() - position;
            GongAlarmPlugin.emitGongEvent(EVENT_WAIT_ENDED, "startedAt", startedAt);
        }
    }

    private void startPlayback() {
        // If this playback is resolving a wait, tell the web the gong is finally
        // starting so it re-anchors the progress bar to the real start time. For
        // the opening gong, the pre-play wait also stole meditation time, so push
        // the closing alarm + persisted end by however long the call lasted.
        if (waitingForFocus) {
            waitingForFocus = false;
            emitWaitEndedForResume();
        }
        playbackStarted = true;
        handler.postDelayed(playbackSafetyTimeout, PLAYBACK_SAFETY_TIMEOUT_MS);

        int rawResId = activeGong == GONG_OPENING ? R.raw.start_gong : R.raw.end_gong;
        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setAudioAttributes(GONG_AUDIO_ATTRIBUTES);
            mediaPlayer.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            AssetFileDescriptor afd = getResources().openRawResourceFd(rawResId);
            mediaPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            mediaPlayer.setOnCompletionListener(mp -> onPlaybackComplete());
            mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                onPlaybackError();
                return true;
            });
            mediaPlayer.prepare();
            mediaPlayer.start();
        } catch (Exception e) {
            onPlaybackError();
        }
    }

    // Completion + error are the ONLY places the two gongs diverge. The closing
    // gong is the end of the session, so it tears everything down. The opening
    // gong is the *start* — when it finishes (or fails), the meditation body must
    // proceed: release just the opening player and hand off to the already-armed
    // closing alarm, leaving the service (notification + wakelock) running.
    private void onPlaybackComplete() {
        // A completion delivered while we're parked in a call-wait is not a real
        // finish — it means the track was torn down under us (e.g. an answered
        // call). Forfeit cleanly rather than silently proceed to the body.
        if (waitingForFocus || pausedForFocus) {
            forfeitSession();
            return;
        }
        if (activeGong == GONG_OPENING) {
            finishOpeningGong();
        } else {
            endSession();
        }
    }

    private void onPlaybackError() {
        // If we errored while parked in a call-wait (paused mid-gong, or waiting
        // for delayed focus), do NOT silently proceed — that leaves the session
        // running toward the closing alarm with the bar climbing but no gong (the
        // "zombie" state seen when a call is answered and the paused player errors).
        // A call-time failure is a forfeit: end cleanly, same as a grace timeout.
        if (waitingForFocus || pausedForFocus) {
            forfeitSession();
            return;
        }
        if (activeGong == GONG_OPENING) {
            // A spontaneous opening-chime failure with no call in play: the sit
            // shouldn't die with it — carry on to the meditation body as if the
            // opening gong had completed normally.
            finishOpeningGong();
        } else {
            endSession();
        }
    }

    // Release the opening-gong player and drop its timeouts, but keep the service,
    // notification, and wakelock alive for the meditation body. The closing alarm
    // is already armed (and may have been pushed if a call delayed this gong), so
    // the session simply continues toward it. Focus is abandoned: the body is
    // silent and we re-request focus when the closing gong plays, matching the
    // pre-native behavior where nothing held focus during the sit.
    private void finishOpeningGong() {
        handler.removeCallbacks(playbackSafetyTimeout);
        handler.removeCallbacks(graceTimeout);
        playbackStarted = false;
        waitingForFocus = false;
        pausedForFocus = false;
        openingWaitStartedAt = 0;

        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) mediaPlayer.stop();
            } catch (IllegalStateException ignored) {}
            mediaPlayer.release();
            mediaPlayer = null;
        }
        abandonAudioFocus();

        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;
        // Service keeps running: the "Session in progress" notification stays up
        // and the closing alarm will restart playback via ACTION_PLAY_GONG.
    }

    // Push the closing alarm + persisted session-end forward by however long the
    // opening gong was delayed by a call. Committed natively (not via JS) because
    // the app may be backgrounded/killed during the call — the foreground service
    // is the only party guaranteed alive to move these durable facts. JS re-anchors
    // its display bar from the emitted gongWaitEnded event, or recovers the pushed
    // end from Preferences on resume if it was killed.
    private void pushSessionEndByOpeningDelay() {
        if (openingWaitStartedAt == 0 || sessionEndAt == 0) return;
        long delta = System.currentTimeMillis() - openingWaitStartedAt;
        openingWaitStartedAt = 0;
        if (delta <= 0) return;

        sessionEndAt += delta;

        AlarmManager alarmManager = (AlarmManager) getSystemService(ALARM_SERVICE);
        if (alarmManager != null) {
            alarmManager.setExactAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP, sessionEndAt, buildGongPendingIntent(this));
        }
        // Keep the persisted end in sync so a reopened session restores the pushed
        // (not the original) end. Mirrors SESSION_END_AT_KEY in androidGong.ts.
        SharedPreferences prefs = getSharedPreferences("CapacitorStorage", MODE_PRIVATE);
        prefs.edit().putString("session-end-at", Long.toString(sessionEndAt)).apply();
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
        if (activeGong == GONG_OPENING) openingWaitStartedAt = System.currentTimeMillis();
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
        emitWaitEndedForResume();
        handler.postDelayed(playbackSafetyTimeout, PLAYBACK_SAFETY_TIMEOUT_MS);
        try {
            // A brief focus loss (declined/ring-out call) only pauses the
            // MediaPlayer; a bare start() from the paused position resumes audibly
            // (verified on-device with a mid-gong declined call).
            mediaPlayer.start();
        } catch (IllegalStateException e) {
            // An ANSWERED call switches the audio mode (MODE_IN_CALL) and can
            // invalidate the paused track, so start() throws. Rather than give up
            // (the old path silently proceeded -> zombie), re-prime the player from
            // the saved position and try once more. If that also fails it's a true
            // forfeit — onPlaybackError ends cleanly.
            if (!reprimeAndResume()) onPlaybackError();
        }
    }

    // Rebuild the gong player from scratch after its track was invalidated (e.g.
    // by an answered call's audio-mode change) and play it from the START. We do
    // NOT seek back to the paused position: a re-primed player's saved position can
    // be stale and land in the gong file's trailing silence (resume-into-nothing),
    // and hearing the whole chime again after an interruption is the nicer result
    // anyway. Returns true if playback restarted, false if it couldn't (caller then
    // forfeits cleanly). The bar re-anchors to this fresh start via the startedAt
    // that emitWaitEndedForResume already reported.
    private boolean reprimeAndResume() {
        int rawResId = activeGong == GONG_OPENING ? R.raw.start_gong : R.raw.end_gong;
        if (mediaPlayer != null) {
            try { mediaPlayer.release(); } catch (Exception ignored) {}
            mediaPlayer = null;
        }
        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setAudioAttributes(GONG_AUDIO_ATTRIBUTES);
            mediaPlayer.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            AssetFileDescriptor afd = getResources().openRawResourceFd(rawResId);
            mediaPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            mediaPlayer.setOnCompletionListener(mp -> onPlaybackComplete());
            mediaPlayer.setOnErrorListener((mp, what, extra) -> { onPlaybackError(); return true; });
            mediaPlayer.prepare();
            mediaPlayer.start();
            return true;
        } catch (Exception e) {
            return false;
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
        // Guard against re-entry: the fade below is async, so a second endSession()
        // (onDestroy after stopSelf, a stray timeout) must not start a second fade
        // or double the teardown. The first call owns the teardown to completion.
        if (tearingDown) return;
        tearingDown = true;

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

        // Fade the gong out before tearing the player down, then finish teardown.
        // Focus + wakelock are held THROUGH the fade so audio keeps flowing while
        // it ramps; they're released in the after-fade step. If there's nothing
        // playing, fadeOutAndStop runs the finisher immediately (no delay).
        fadeOutAndStop(this::finishTeardown);
    }

    // The synchronous tail of endSession(), run once the gong has faded and the
    // player is released. Kept separate so it can be the fade's completion action.
    private void finishTeardown() {
        abandonAudioFocus();

        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;

        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    // Ramp the MediaPlayer volume to 0 over FADE_OUT_MS, then release it and run
    // afterStop. Stopping an actively-playing gong hard (see FADE_OUT_MS) lets this
    // device's NuPlayer replay a buffered chunk at full volume; fading first makes
    // that replay silent. If nothing is playing there's nothing to mask, so we
    // release and finish immediately. Every player call is guarded: another path
    // could null the player mid-fade (we own tearingDown, but be defensive).
    //
    // Steps 1..FADE_OUT_STEPS ramp the volume down, reaching a true 0 on the last
    // ramp step. Then we HOLD at 0 for FADE_OUT_HOLD_STEPS more ticks before
    // releasing, so the last audible audio fully drains out of the pipeline first —
    // a short hold left a soft tail of the gong at teardown. setVolume is async and
    // the release itself can flush a buffer, so the only reliable cure is to be at 0
    // for long enough that there's nothing left to hear. Nobody notices the extra
    // wall-clock before release, so we err generous.
    private void fadeOutAndStop(Runnable afterStop) {
        if (mediaPlayer == null || !safeIsPlaying()) {
            releasePlayer();
            afterStop.run();
            return;
        }
        final long stepDelay = Math.max(1, FADE_OUT_MS / FADE_OUT_STEPS);
        final int releaseAtStep = FADE_OUT_STEPS + FADE_OUT_HOLD_STEPS;
        handler.post(new Runnable() {
            int step = 0;

            @Override
            public void run() {
                step++;
                if (mediaPlayer == null) {
                    afterStop.run();
                    return;
                }
                // Ramp for the first FADE_OUT_STEPS (reaching 0 on the last of them),
                // then hold at 0 until releaseAtStep, then release.
                if (step >= releaseAtStep) {
                    releasePlayer();
                    afterStop.run();
                    return;
                }
                if (step <= FADE_OUT_STEPS) {
                    float volume = 1f - (float) step / FADE_OUT_STEPS; // 0 at the last ramp step
                    try {
                        mediaPlayer.setVolume(volume, volume);
                    } catch (IllegalStateException ignored) {}
                }
                handler.postDelayed(this, stepDelay);
            }
        });
    }

    // Pause and let output settle at volume 0 before releasing. The fade has already
    // ramped to a true 0 and held there (see fadeOutAndStop); pausing first stops
    // feeding the track, so release() has nothing left to flush audibly.
    private void releasePlayer() {
        if (mediaPlayer == null) return;
        try {
            if (mediaPlayer.isPlaying()) mediaPlayer.pause();
        } catch (IllegalStateException ignored) {}
        mediaPlayer.release();
        mediaPlayer = null;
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
