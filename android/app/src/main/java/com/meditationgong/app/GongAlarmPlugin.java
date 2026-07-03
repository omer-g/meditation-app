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

    private static final int REQUEST_CODE = 1001;

    @PluginMethod
    public void schedule(PluginCall call) {
        Long endAt = call.getLong("endAt");
        if (endAt == null) {
            call.reject("endAt is required");
            return;
        }

        Context context = getContext();

        Intent startIntent = new Intent(context, GongPlaybackService.class);
        startIntent.setAction(GongPlaybackService.ACTION_START_SESSION);
        context.startForegroundService(startIntent);

        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pendingIntent = buildGongPendingIntent(context);
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAt, pendingIntent);

        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Context context = getContext();
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pendingIntent = buildGongPendingIntent(context);

        alarmManager.cancel(pendingIntent);
        pendingIntent.cancel();

        Intent endIntent = new Intent(context, GongPlaybackService.class);
        endIntent.setAction(GongPlaybackService.ACTION_END_SESSION);
        context.startForegroundService(endIntent);

        call.resolve();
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
            probe.setDataSource(afd);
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

    private PendingIntent buildGongPendingIntent(Context context) {
        Intent intent = new Intent(context, GongPlaybackService.class);
        intent.setAction(GongPlaybackService.ACTION_PLAY_GONG);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getForegroundService(context, REQUEST_CODE, intent, flags);
    }
}
