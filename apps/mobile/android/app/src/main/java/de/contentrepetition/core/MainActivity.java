package de.contentrepetition.core;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(SessionStorePlugin.class);
        registerPlugin(DeviceFilesPlugin.class);
        registerPlugin(WindowColorPlugin.class);
        registerPlugin(LearnStatusPlugin.class);
        // Android starts an ended app with the intent it was last opened with, and its file or tap was handled long ago.
        if (savedInstanceState != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            getIntent().setAction(Intent.ACTION_MAIN);
            // The tapped notification.
            getIntent().replaceExtras((Bundle) null);
        }
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
