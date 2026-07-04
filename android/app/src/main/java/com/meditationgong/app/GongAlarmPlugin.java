package com.meditationgong.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.media.MediaPlayer;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "GongAlarm")
public class GongAlarmPlugin extends Plugin {

    // GongPlaybackService (a plain Service) owns the real gong timeline but can't
    // reach JS. It calls emitGongEvent() to forward state transitions through the
    // live plugin instance. Static so the service can find it; null-guarded so a
    // missing plugin just means "no UI event" — never affects native playback.
    private static GongAlarmPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /** Forward a gong-state transition to JS, if a plugin instance is live. */
    static void emitGongEvent(String event) {
        GongAlarmPlugin plugin = instance;
        if (plugin != null) {
            plugin.notifyListeners(event, new JSObject());
        }
    }

    /** Forward a gong-state transition carrying a numeric payload. */
    static void emitGongEvent(String event, String key, long value) {
        GongAlarmPlugin plugin = instance;
        if (plugin != null) {
            plugin.notifyListeners(event, new JSObject().put(key, value));
        }
    }

    /** Forward a gong-state transition carrying two numeric payloads. */
    static void emitGongEvent(String event, String k1, long v1, String k2, long v2) {
        GongAlarmPlugin plugin = instance;
        if (plugin != null) {
            plugin.notifyListeners(event, new JSObject().put(k1, v1).put(k2, v2));
        }
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        Long endAt = call.getLong("endAt");
        if (endAt == null) {
            call.reject("endAt is required");
            return;
        }

        Context context = getContext();

        // Guard AlarmManager before starting anything: without it the closing
        // gong can never be scheduled, so bail rather than leave an orphan
        // foreground service running toward an alarm that will never fire.
        // (Matches the null-guarding the service side already does; in practice
        // this core system service is never null.)
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) {
            call.reject("AlarmManager unavailable");
            return;
        }

        Intent startIntent = new Intent(context, GongPlaybackService.class);
        startIntent.setAction(GongPlaybackService.ACTION_START_SESSION);
        // Pass the nominal end so the service can push it natively if a call
        // delays the opening gong (JS may be dead during the call).
        startIntent.putExtra(GongPlaybackService.EXTRA_END_AT, endAt.longValue());
        GongPlaybackService.startService(context, startIntent);

        PendingIntent pendingIntent = GongPlaybackService.buildGongPendingIntent(context);
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAt, pendingIntent);

        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Context context = getContext();
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        // Cancel the pending alarm if we can. If AlarmManager is somehow null we
        // still tear the session down below — stopping the service is the more
        // important half, and a live alarm without it is the lesser evil.
        if (alarmManager != null) {
            PendingIntent pendingIntent = GongPlaybackService.buildGongPendingIntent(context);
            alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }

        Intent endIntent = new Intent(context, GongPlaybackService.class);
        endIntent.setAction(GongPlaybackService.ACTION_END_SESSION);
        GongPlaybackService.startService(context, endIntent);

        call.resolve();
    }

    @PluginMethod
    public void isSessionScheduled(PluginCall call) {
        JSObject result = new JSObject();
        result.put("value", GongPlaybackService.isGongAlarmScheduled(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void canScheduleExactAlarms(PluginCall call) {
        Context context = getContext();
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);

        JSObject result = new JSObject();
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            result.put("value", alarmManager.canScheduleExactAlarms());
        } else {
            result.put("value", true);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void getGongDurationMs(PluginCall call) {
        MediaPlayer probe = new MediaPlayer();
        try {
            AssetFileDescriptor afd = getContext().getResources().openRawResourceFd(R.raw.end_gong);
            probe.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            afd.close();
            probe.prepare();

            JSObject result = new JSObject();
            result.put("value", probe.getDuration());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to read gong duration", e);
        } finally {
            probe.release();
        }
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            Context context = getContext();
            Intent intent = new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
            intent.setData(android.net.Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        }
        call.resolve();
    }
}
