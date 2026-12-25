package de.contentrepetition.core;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/** The daily goal as the app knew it when it was left; its numbers end with the learning day. */
public class TodayWidget extends AppWidgetProvider {

    private static final String ACTION_DAY_ENDED = "de.contentrepetition.core.DAY_ENDED";
    private static final String KEY_TODAY = "today";
    /** Below it, in dp, the number and its label stand side by side. */
    private static final int CARD_HEIGHT = 110;

    /** `today` is null when no account is open. */
    static void setToday(Context context, JSONObject today) {
        preferences(context).edit().putString(KEY_TODAY, today == null ? null : today.toString()).apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, TodayWidget.class));
        for (int id : ids) manager.updateAppWidget(id, render(context, manager.getAppWidgetOptions(id)));
        if (today != null) followDayEnd(context, today.optLong("until"));
    }

    /** Also runs after a restart of the device, which forgets the alarm. */
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, render(context, manager.getAppWidgetOptions(id)));
        JSONObject today = readToday(context);
        if (today != null) followDayEnd(context, today.optLong("until"));
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        manager.updateAppWidget(id, render(context, options));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (!ACTION_DAY_ENDED.equals(intent.getAction())) return;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        onUpdate(context, manager, manager.getAppWidgetIds(new ComponentName(context, TodayWidget.class)));
    }

    private static void followDayEnd(Context context, long until) {
        if (until <= System.currentTimeMillis()) {
            IconCount.set(context, 0);
            return;
        }
        Intent ended = new Intent(context, TodayWidget.class).setAction(ACTION_DAY_ENDED);
        // Not exact and without waking the device: nobody sees the home screen before.
        context.getSystemService(AlarmManager.class).set(AlarmManager.RTC, until, PendingIntent.getBroadcast(context, 0, ended, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static RemoteViews render(Context context, Bundle options) {
        JSONObject today = readToday(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new RemoteViews(Map.of(
                new SizeF(110, 40), fill(context, R.layout.widget_row, today),
                new SizeF(110, CARD_HEIGHT), fill(context, R.layout.widget_card, today)
            ));
        }
        // The height in portrait orientation.
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, CARD_HEIGHT);
        return fill(context, height < CARD_HEIGHT ? R.layout.widget_row : R.layout.widget_card, today);
    }

    private static RemoteViews fill(Context context, int layout, JSONObject today) {
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);
        views.setOnClickPendingIntent(android.R.id.background, LearnStatusPlugin.learn(context, null));
        boolean known = today != null && System.currentTimeMillis() < today.optLong("until");
        String status = known ? today.optString("status") : "";
        views.setInt(android.R.id.background, "setBackgroundResource", switch (status) {
            case "achieved" -> R.drawable.widget_achieved;
            case "waiting" -> R.drawable.widget_waiting;
            default -> R.drawable.widget_open;
        });
        // On the card its empty space keeps the button at the bottom.
        views.setViewVisibility(R.id.widget_count, known ? View.VISIBLE : layout == R.layout.widget_card ? View.INVISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_action, known && !status.equals("open") ? View.GONE : View.VISIBLE);
        views.setTextViewText(R.id.widget_label, known ? today.optString("label") : context.getString(today == null ? R.string.widget_empty : R.string.widget_new_day));
        if (known) views.setTextViewText(R.id.widget_count, today.optString("count"));
        if (layout == R.layout.widget_card) views.setTextViewText(R.id.widget_progress, known ? today.optString("progress") : "");
        return views;
    }

    private static JSONObject readToday(Context context) {
        String stored = preferences(context).getString(KEY_TODAY, null);
        try {
            return stored == null ? null : new JSONObject(stored);
        } catch (JSONException error) {
            return null;
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("core-learn-status", Context.MODE_PRIVATE);
    }
}
