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

        // Make the WebView background TRANSPARENT rather than opaque #242424.
        //
        // The white flash on warm resume (e.g. tapping a running session's
        // lock-screen notification) is Chromium clearing its hardware surface to
        // white for a frame before re-rasterizing the page. setBackgroundColor
        // with an OPAQUE color doesn't change that surface-clear color — the page
        // background paints #242424 only a frame later, so the white still shows.
        // Transparent means the clear reveals whatever is BEHIND the WebView: the
        // window background, which is #242424 (theme windowBackground + the bars
        // painted in applyDarkSystemBars). So the "flash" is now dark, invisible.
        //
        // On modern WebView (SDK 35 here) transparent does NOT force software
        // rendering — the old LAYER_TYPE_SOFTWARE caveat was Android <=4.x — so
        // hardware acceleration and the progress bar's smoothness are unaffected.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(Color.TRANSPARENT);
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
