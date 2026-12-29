package de.contentrepetition.core;

import android.Manifest;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** What the device shows of learning while the app is in the background, and the taps on it. */
@CapacitorPlugin(name = "LearnStatus", permissions = @Permission(alias = LearnStatusPlugin.NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class LearnStatusPlugin extends Plugin {

    static final String NOTIFICATIONS = "notifications";
    private static final String ACTION_OPEN = "de.contentrepetition.core.OPEN";
    private static final String SCHEME = "core";
    private static final String KEY_TIMER_CHANGE = "timerChange";
    private static final int SHORTCUT_DECKS = 2;
    /** The size of an adaptive icon, of which a launcher may cut a third. */
    private static final int ICON_DP = 108;
    private static final int SYMBOL_DP = 34;

    /** The open app takes what a notification changed at once. */
    private static LearnStatusPlugin open;

    static Intent target(Context context, String view, String deckId, String examId) {
        // Android tells intents apart by their address, not by their extras.
        return new Intent(context, MainActivity.class).setAction(ACTION_OPEN).setData(Uri.fromParts(SCHEME, view, deckId == null ? examId : deckId));
    }

    /** `view` as in `LaunchTarget` of the page. */
    static PendingIntent open(Context context, String view, String deckId, String examId) {
        return PendingIntent.getActivity(context, 0, target(context, view, deckId, examId), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void reportTimer(Context context, JSONObject change) throws JSONException {
        if (open != null) open.notifyListeners("timerChanged", JSObject.fromJSONObject(change), true);
        else HomeWidget.preferences(context).edit().putString(KEY_TIMER_CHANGE, change.toString()).apply();
    }

    @Override
    public void load() {
        open = this;
        execute(() -> setShortcuts(null));
    }

    @Override
    protected void handleOnDestroy() {
        if (open == this) open = null;
    }

    /** Set from here instead of a resource: Android restarts the running app for the shortcuts of a resource. */
    private void setShortcuts(JSONObject widgets) {
        Context context = getContext();
        List<ShortcutInfoCompat> shortcuts = new ArrayList<>(List.of(
            shortcut("learn", null, 0, context.getString(R.string.learn), context.getString(R.string.learn_now), IconCompat.createWithResource(context, R.drawable.shortcut_learn)),
            shortcut("create", null, 1, context.getString(R.string.create_card), context.getString(R.string.create_card_long), IconCompat.createWithResource(context, R.drawable.shortcut_create))
        ));
        if (widgets != null) {
            JSONObject icons = HomeWidget.look(widgets).optJSONObject("icons");
            List<JSONObject> decks = HomeWidget.list(widgets.optJSONObject("decks"), "rows");
            for (JSONObject deck : decks.subList(0, Math.min(SHORTCUT_DECKS, decks.size()))) {
                String name = deck.optString("name");
                shortcuts.add(shortcut("learn", deck.optString("id"), shortcuts.size(), name, name, deckIcon(deck, icons.optString(deck.optString("iconKey")))));
            }
        }
        ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts);
    }

    private ShortcutInfoCompat shortcut(String view, String deckId, int rank, String shortLabel, String longLabel, IconCompat icon) {
        return new ShortcutInfoCompat.Builder(getContext(), deckId == null ? view : view + "-" + deckId)
            .setRank(rank)
            // Android refuses a shortcut without a name.
            .setShortLabel(shortLabel.isBlank() ? "Stapel" : shortLabel)
            .setLongLabel(longLabel.isBlank() ? "Stapel" : longLabel)
            .setIcon(icon)
            .setIntent(target(getContext(), view, deckId, null))
            .build();
    }

    private IconCompat deckIcon(JSONObject deck, String symbol) {
        WidgetCanvas canvas = new WidgetCanvas(getContext(), ICON_DP, ICON_DP);
        canvas.rect(HomeWidget.color(deck, "color"), 0, 0, ICON_DP, ICON_DP, 0);
        canvas.icon(symbol, Color.WHITE, (ICON_DP - SYMBOL_DP) / 2f, (ICON_DP - SYMBOL_DP) / 2f, SYMBOL_DP);
        return IconCompat.createWithAdaptiveBitmap(canvas.bitmap);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (!ACTION_OPEN.equals(intent.getAction()) || intent.getData() == null) return;
        // A recreated activity gets the same intent again.
        intent.setAction(Intent.ACTION_MAIN);
        String view = intent.getData().getSchemeSpecificPart();
        JSObject target = new JSObject();
        target.put("view", view);
        target.put(view.equals("exam") ? "examId" : "deckId", intent.getData().getFragment());
        notifyListeners("opened", target, true);
    }

    @PluginMethod
    public void setWidgets(PluginCall call) {
        JSONObject widgets = call.getObject("widgets");
        HomeWidget.setWidgets(getContext(), widgets);
        setShortcuts(widgets);
        call.resolve();
    }

    @PluginMethod
    public void setIconCount(PluginCall call) {
        IconCount.set(getContext(), call.getInt("count", 0));
        call.resolve();
    }

    @PluginMethod
    public void setReminders(PluginCall call) {
        Reminders.set(getContext(), call.getArray("reminders"));
        call.resolve();
    }

    @PluginMethod
    public void showLive(PluginCall call) {
        LiveLearning.show(getContext(), call.getData());
        call.resolve();
    }

    @PluginMethod
    public void takeTimerChange(PluginCall call) throws JSONException {
        SharedPreferences preferences = HomeWidget.preferences(getContext());
        String change = preferences.getString(KEY_TIMER_CHANGE, null);
        preferences.edit().remove(KEY_TIMER_CHANGE).apply();
        JSObject result = new JSObject();
        result.put("change", change == null ? JSONObject.NULL : new JSObject(change));
        call.resolve(result);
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
        offers.put("widgets", AppWidgetManager.getInstance(getContext()).isRequestPinAppWidgetSupported());
        offers.put("iconCount", IconCount.isSupported(getContext()));
        offers.put("quiet", QuietTimer.isSupported());
        offers.put("quietAllowed", QuietTimer.isAllowed(getContext()));
        call.resolve(offers);
    }

    @PluginMethod
    public void addWidget(PluginCall call) {
        AppWidgetManager.getInstance(getContext()).requestPinAppWidget(HomeWidget.component(getContext(), call.getString("widget", "today")), null, null);
        call.resolve();
    }

    /** Also false when the person has switched the notifications off in the settings of the device. */
    @Override
    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject states = new JSObject();
        states.put(NOTIFICATIONS, Notifications.allowed(getContext()) ? "granted" : "denied");
        call.resolve(states);
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || Notifications.allowed(getContext())) checkPermissions(call);
        else requestPermissionForAlias(NOTIFICATIONS, call, "answerPermission");
    }

    @PermissionCallback
    private void answerPermission(PluginCall call) {
        checkPermissions(call);
    }

    @PluginMethod
    public void allowQuiet(PluginCall call) {
        if (!QuietTimer.isSupported() || QuietTimer.isAllowed(getContext())) {
            answerQuiet(call, null);
            return;
        }
        startActivityForResult(call, new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS), "answerQuiet");
    }

    @ActivityCallback
    private void answerQuiet(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        answer.put("allowed", QuietTimer.isAllowed(getContext()));
        call.resolve(answer);
    }

    @PluginMethod
    public void setQuiet(PluginCall call) {
        QuietTimer.set(getContext(), call.getData().optLong("until", 0));
        call.resolve();
    }
}
