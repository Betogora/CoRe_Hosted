package de.contentrepetition.core;

import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The color behind the system bars, where the page does not reach. */
@CapacitorPlugin(name = "WindowColor")
public class WindowColorPlugin extends Plugin {

    private Integer color;

    @PluginMethod
    public void set(PluginCall call) {
        color = Color.parseColor(call.getString("color"));
        getActivity().runOnUiThread(() -> {
            apply();
            call.resolve();
        });
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        View window = getActivity().getWindow().getDecorView();
        // Capacitor's SystemBars returns to the theme's color in a task it posts for the same event.
        window.post(() -> window.post(this::apply));
    }

    private void apply() {
        if (color != null) getActivity().getWindow().getDecorView().setBackgroundColor(color);
    }
}
