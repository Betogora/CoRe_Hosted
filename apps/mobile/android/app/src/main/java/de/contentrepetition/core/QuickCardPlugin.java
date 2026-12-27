package de.contentrepetition.core;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** What the page in the small window needs of the window around it. */
@CapacitorPlugin(name = "QuickCard")
public class QuickCardPlugin extends Plugin {

    private QuickCardActivity window() {
        return (QuickCardActivity) getActivity();
    }

    @PluginMethod
    public void text(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("text", window().text());
        call.resolve(answer);
    }

    @PluginMethod
    public void shrink(PluginCall call) {
        window().runOnUiThread(() -> {
            window().shrink(call.getInt("height"));
            call.resolve();
        });
    }

    @PluginMethod
    public void openEditor(PluginCall call) {
        window().startActivity(LearnStatusPlugin.target(getContext(), "create", null, null));
        close(call);
    }

    @PluginMethod
    public void close(PluginCall call) {
        call.resolve();
        window().finish();
    }
}
