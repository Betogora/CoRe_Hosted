package de.contentrepetition.core;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/** What the device shows of learning while the app is in the background, and the taps on it. */
@CapacitorPlugin(name = "LearnStatus")
public class LearnStatusPlugin extends Plugin {

    static final String ACTION_LEARN = "de.contentrepetition.core.LEARN";
    private static final String ACTION_CREATE = "de.contentrepetition.core.CREATE";
    private static final String EXTRA_DECK = "deckId";

    static PendingIntent learn(Context context, String deckId) {
        Intent intent = new Intent(context, MainActivity.class).setAction(ACTION_LEARN).putExtra(EXTRA_DECK, deckId);
        // Android tells intents apart without their extras.
        int request = deckId == null ? 0 : 1;
        return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Set from here instead of a resource: Android restarts the running app for the shortcuts of a resource. */
    @Override
    public void load() {
        execute(() ->
            ShortcutManagerCompat.setDynamicShortcuts(getContext(), List.of(
                shortcut(ACTION_LEARN, 0, R.string.learn, R.string.learn_now, R.drawable.shortcut_learn),
                shortcut(ACTION_CREATE, 1, R.string.create_card, R.string.create_card_long, R.drawable.shortcut_create)
            ))
        );
    }

    private ShortcutInfoCompat shortcut(String action, int rank, int shortLabel, int longLabel, int icon) {
        return new ShortcutInfoCompat.Builder(getContext(), action)
            .setRank(rank)
            .setShortLabel(getContext().getString(shortLabel))
            .setLongLabel(getContext().getString(longLabel))
            .setIcon(IconCompat.createWithResource(getContext(), icon))
            .setIntent(new Intent(getContext(), MainActivity.class).setAction(action))
            .build();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        boolean learn = ACTION_LEARN.equals(intent.getAction());
        if (!learn && !ACTION_CREATE.equals(intent.getAction())) return;
        // A recreated activity gets the same intent again.
        intent.setAction(Intent.ACTION_MAIN);
        JSObject target = new JSObject();
        target.put("view", learn ? "learn" : "create");
        target.put("deckId", intent.getStringExtra(EXTRA_DECK));
        notifyListeners("opened", target, true);
    }

    @PluginMethod
    public void setToday(PluginCall call) {
        TodayWidget.setToday(getContext(), call.getObject("today"));
        call.resolve();
    }

    @PluginMethod
    public void setIconCount(PluginCall call) {
        IconCount.set(getContext(), call.getInt("count", 0));
        call.resolve();
    }

    @PluginMethod
    public void showLive(PluginCall call) {
        LiveLearning.show(getContext(), call.getData());
        call.resolve();
    }

    @PluginMethod
    public void setLearning(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> activity.setLearning(Boolean.TRUE.equals(call.getBoolean("learning"))));
        call.resolve();
    }

    @PluginMethod
    public void offers(PluginCall call) {
        JSObject offers = new JSObject();
        offers.put("widget", AppWidgetManager.getInstance(getContext()).isRequestPinAppWidgetSupported());
        offers.put("iconCount", IconCount.isSupported(getContext()));
        call.resolve(offers);
    }

    @PluginMethod
    public void addWidget(PluginCall call) {
        AppWidgetManager.getInstance(getContext()).requestPinAppWidget(new ComponentName(getContext(), TodayWidget.class), null, null);
        call.resolve();
    }
}
