package de.contentrepetition.core;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** A phone left lying in a study session still switches its screen off. */
    private static final long SCREEN_ON_MILLIS = 5 * 60_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable releaseScreen = () -> getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    private boolean learning;

    void setLearning(boolean learning) {
        this.learning = learning;
        if (learning) {
            keepScreenOn();
        } else {
            handler.removeCallbacks(releaseScreen);
            releaseScreen.run();
        }
    }

    private void keepScreenOn() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        handler.removeCallbacks(releaseScreen);
        handler.postDelayed(releaseScreen, SCREEN_ON_MILLIS);
    }

    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        if (learning) keepScreenOn();
    }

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
