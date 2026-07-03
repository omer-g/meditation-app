package com.meditationgong.app;

import android.graphics.Color;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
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
    }
}
