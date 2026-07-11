package com.meditationgong.app;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int APP_BACKGROUND = 0xFF242424;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GongAlarmPlugin.class);
        super.onCreate(savedInstanceState);

        // WebView's default surface is white; paint it dark so there's no white
        // flash between the splash dismissing and the HTML painting its own
        // #242424 background.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(Color.parseColor("#242424"));
        }

        applyDarkSystemBars();
    }

    // The app is a single flat #242424 field, but targetSdk 35 forces edge-to-edge:
    // the status/nav bars go transparent and any color set via the theme
    // (android:statusBarColor / android:navigationBarColor) is ignored. Left alone,
    // the OS draws a contrast SCRIM behind the bars — a grey strip that doesn't match
    // the app and that MIUI renders inconsistently across installs (verified on-device:
    // the dev and prod packages got different grey scrims from identical content).
    //
    // So we paint the bars #242424 to match the app and turn contrast enforcement off
    // (the scrim exists to keep icons legible; our icons are white on a dark field, so
    // they're already legible without it). Icons stay light: we do NOT set the
    // light-status/nav-bar appearance flags. Result is one continuous dark surface.
    private void applyDarkSystemBars() {
        getWindow().setStatusBarColor(APP_BACKGROUND);
        getWindow().setNavigationBarColor(APP_BACKGROUND);

        // Remove the OS-drawn contrast scrim behind the (transparent) bars. API 29+.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }

        // Ensure light (white) icons on the dark bars: clear the "light bar" appearance
        // bits. WindowInsetsControllerCompat is the forward-compatible path under
        // edge-to-edge enforcement (the legacy SYSTEM_UI_FLAG_* are deprecated).
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
    }
}
