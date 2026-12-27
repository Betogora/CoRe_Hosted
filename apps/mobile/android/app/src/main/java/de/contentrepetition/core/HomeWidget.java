package de.contentrepetition.core;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A widget as the app described it when it was left; its numbers end with the learning day. */
public abstract class HomeWidget extends AppWidgetProvider {

    private static final String ACTION_DAY_ENDED = "de.contentrepetition.core.DAY_ENDED";
    private static final String KEY_WIDGETS = "widgets";
    /** Before the app has named its colors. */
    static final int BRAND = 0xFF003049;
    static final int ON_BRAND = 0xFFFFFFFF;
    /** Below it, in dp, everything stands in one row. */
    static final float ROW_HEIGHT = 110;
    /** From it on, in dp, there are two columns. */
    static final float WIDE = 270;

    private static final int MAX_SIZES = 4;

    /** What one widget shows at one size. */
    static final class Face {

        final int surface;
        final List<Part> parts = new ArrayList<>();
        PendingIntent action;
        String actionLabel;

        Face(int surface) {
            this.surface = surface;
        }

        void add(boolean heading, WidgetCanvas canvas, String spoken, PendingIntent opens) {
            parts.add(new Part(heading, canvas.bitmap, spoken, opens));
        }
    }

    private record Part(boolean heading, Bitmap image, String spoken, PendingIntent opens) {}

    /** `widgets` is null when no account is open, `current` false after the learning day. */
    abstract Face draw(Context context, JSONObject widgets, boolean current, float width, float height);

    static void setWidgets(Context context, JSONObject widgets) {
        // Without an account nothing of it may stay, the session last left included.
        if (widgets == null) preferences(context).edit().clear().apply();
        else preferences(context).edit().putString(KEY_WIDGETS, widgets.toString()).apply();
        updateAll(context, widgets);
        if (widgets != null) followDayEnd(context, widgets.optLong("until"));
    }

    static ComponentName component(Context context, String id) {
        return new ComponentName(context, switch (id) {
            case "decks" -> DecksWidget.class;
            case "exam" -> ExamWidget.class;
            case "streak" -> StreakWidget.class;
            default -> TodayWidget.class;
        });
    }

    /** Also runs after a restart of the device, which forgets the alarm. */
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        JSONObject widgets = read(context);
        for (int id : ids) manager.updateAppWidget(id, render(context, widgets, manager.getAppWidgetOptions(id)));
        if (widgets != null) followDayEnd(context, widgets.optLong("until"));
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        manager.updateAppWidget(id, render(context, read(context), options));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (!ACTION_DAY_ENDED.equals(intent.getAction())) return;
        JSONObject widgets = read(context);
        updateAll(context, widgets);
        if (widgets != null) followDayEnd(context, widgets.optLong("until"));
    }

    private static void updateAll(Context context, JSONObject widgets) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (HomeWidget widget : List.of(new TodayWidget(), new DecksWidget(), new ExamWidget(), new StreakWidget())) {
            for (int id : manager.getAppWidgetIds(new ComponentName(context, widget.getClass()))) {
                manager.updateAppWidget(id, widget.render(context, widgets, manager.getAppWidgetOptions(id)));
            }
        }
    }

    /** Draws anew when the learning day ends, and every midnight for the days until the exam. */
    private static void followDayEnd(Context context, long until) {
        long now = System.currentTimeMillis();
        long next = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
        if (until > now) next = Math.min(next, until);
        else IconCount.set(context, 0);
        Intent ended = new Intent(context, TodayWidget.class).setAction(ACTION_DAY_ENDED);
        // Not exact and without waking the device: nobody sees the home screen before.
        context.getSystemService(AlarmManager.class).set(AlarmManager.RTC, next, PendingIntent.getBroadcast(context, 0, ended, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private RemoteViews render(Context context, JSONObject widgets, Bundle options) {
        boolean current = widgets != null && System.currentTimeMillis() < widgets.optLong("until");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> views = new HashMap<>();
                List<SizeF> drawn = sizes.subList(0, Math.min(sizes.size(), MAX_SIZES));
                Context sharp = affordable(context, drawn);
                for (SizeF size : drawn) views.put(size, fill(sharp, widgets, current, size));
                return new RemoteViews(views);
            }
        }
        SizeF portrait = new SizeF(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0), options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0));
        SizeF landscape = new SizeF(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0), options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0));
        Context sharp = affordable(context, List.of(portrait, landscape));
        return new RemoteViews(fill(sharp, widgets, current, landscape), fill(sharp, widgets, current, portrait));
    }

    /** Android refuses a widget whose pictures need more memory than one and a half screens, so large ones are drawn less sharp. */
    private static Context affordable(Context context, List<SizeF> sizes) {
        DisplayMetrics screen = context.getResources().getDisplayMetrics();
        float pixels = 0;
        for (SizeF size : sizes) pixels += size.getWidth() * size.getHeight() * screen.density * screen.density;
        float share = screen.widthPixels * (float) screen.heightPixels / pixels;
        if (share >= 1) return context;
        Configuration lower = new Configuration(context.getResources().getConfiguration());
        lower.densityDpi = (int) (screen.densityDpi * Math.sqrt(share));
        return context.createConfigurationContext(lower);
    }

    private RemoteViews fill(Context context, JSONObject widgets, boolean current, SizeF size) {
        float width = size.getWidth(), height = size.getHeight();
        // Some launchers name no size at first.
        Face face = draw(context, widgets, current, width > 0 ? Math.max(width, 100) : 160, height > 0 ? Math.max(height, 40) : 160);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget);
        views.setInt(R.id.widget_surface, "setColorFilter", face.surface);
        views.removeAllViews(R.id.widget_parts);
        for (Part part : face.parts) {
            RemoteViews view = new RemoteViews(context.getPackageName(), part.heading ? R.layout.widget_heading : R.layout.widget_part);
            view.setImageViewBitmap(R.id.widget_image, part.image);
            view.setContentDescription(R.id.widget_image, part.spoken);
            view.setOnClickPendingIntent(R.id.widget_image, part.opens);
            views.addView(R.id.widget_parts, view);
        }
        views.setViewVisibility(R.id.widget_action, face.action == null ? View.GONE : View.VISIBLE);
        if (face.action != null) {
            views.setOnClickPendingIntent(R.id.widget_action, face.action);
            views.setContentDescription(R.id.widget_action, face.actionLabel);
        }
        return views;
    }

    /** A colored tile with a heading, a sentence and a button: before the first numbers and after the last ones. */
    static Face invite(Context context, int background, int color, float width, float height, String heading, String sentence, String action, PendingIntent opens) {
        Face face = new Face(background);
        WidgetCanvas canvas = new WidgetCanvas(context, width, height);
        float inner = width - 2 * WidgetCanvas.PADDING, bottom = height - WidgetCanvas.PADDING;
        if (height < ROW_HEIGHT) {
            canvas.play(color, background, width - WidgetCanvas.PADDING - 24, height / 2, Math.min(48, height - 16));
            float text = canvas.paragraph(sentence, WidgetCanvas.Style.SUBTITLE, 16, color, 0, 0, inner - 62, 2, false);
            canvas.paragraph(sentence, WidgetCanvas.Style.SUBTITLE, 16, color, WidgetCanvas.PADDING, (height - text) / 2, inner - 62, 2, true);
        } else {
            canvas.text(heading.toUpperCase(Locale.GERMAN), WidgetCanvas.Style.LABEL, 12, color, WidgetCanvas.PADDING, WidgetCanvas.PADDING, 16, inner);
            canvas.paragraph(sentence, WidgetCanvas.Style.SUBTITLE, 16, color, WidgetCanvas.PADDING, WidgetCanvas.PADDING + 24, inner, 3, true);
            drawAction(canvas, action, null, null, background, color, WidgetCanvas.PADDING, bottom, Math.min(inner, 220));
        }
        face.add(false, canvas, heading + ". " + sentence, opens);
        return face;
    }

    /** The button of a tile, standing on `bottom`; `deck` gives it a second line. */
    static void drawAction(WidgetCanvas canvas, String label, JSONObject deck, JSONObject look, int background, int color, float left, float bottom, float width) {
        float top = bottom - 48;
        canvas.rect(color, left, top, left + width, bottom, 12);
        float play = deck == null ? 32 : 36;
        canvas.play(background, color, left + width - 7 - play / 2, top + 24, play);
        float room = width - 13 - 7 - play - 8;
        if (deck == null) {
            canvas.text(label, WidgetCanvas.Style.ACTION, canvas.fit(label, WidgetCanvas.Style.ACTION, 14, room), background, left + 13, top + 15, 18, room);
            return;
        }
        canvas.text(label + ":", WidgetCanvas.Style.ACTION, 14, background, left + 13, top + 6, 18, room);
        canvas.icon(look.optJSONObject("icons").optString(deck.optString("iconKey")), background, left + 13, top + 25.5f, 15);
        canvas.text(deck.optString("name"), WidgetCanvas.Style.ACTION, 14, background, left + 33, top + 24, 18, room - 20);
    }

    static int color(JSONObject from, String name) {
        return from.has(name) ? Color.parseColor(from.optString(name)) : BRAND;
    }

    static JSONObject look(JSONObject widgets) {
        return widgets.optJSONObject("look");
    }

    static List<JSONObject> list(JSONObject from, String name) {
        JSONArray array = from.optJSONArray(name);
        List<JSONObject> entries = new ArrayList<>();
        for (int index = 0; array != null && index < array.length(); index += 1) entries.add(array.optJSONObject(index));
        return entries;
    }

    private static JSONObject read(Context context) {
        String stored = preferences(context).getString(KEY_WIDGETS, null);
        try {
            return stored == null ? null : new JSONObject(stored);
        } catch (JSONException error) {
            return null;
        }
    }

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("core-learn-status", Context.MODE_PRIVATE);
    }
}
