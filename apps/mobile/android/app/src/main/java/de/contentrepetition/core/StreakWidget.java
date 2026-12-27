package de.contentrepetition.core;

import android.app.PendingIntent;
import android.content.Context;
import de.contentrepetition.core.WidgetCanvas.Style;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** The days learned in a row, with the week or the last seven days. */
public class StreakWidget extends HomeWidget {

    private static final float PADDING = WidgetCanvas.PADDING;
    private static final long DAY_MILLISECONDS = 24 * 60 * 60_000L;
    /** The flame does not fill its box to the right. */
    private static final float FLAME_MARGIN = 0.13f;

    @Override
    Face draw(Context context, JSONObject widgets, boolean current, float width, float height) {
        PendingIntent statistics = LearnStatusPlugin.open(context, "statistics", null, null);
        if (widgets == null) return invite(context, BRAND, ON_BRAND, width, height, "Lernserie", "Öffne CoRe, um zu lernen.", "Jetzt lernen", LearnStatusPlugin.open(context, "learn", null, null));
        JSONObject look = look(widgets), tile = look.optJSONObject("tile"), streak = widgets.optJSONObject("streak");
        JSONArray run = streak.optJSONArray("run");
        int days = streak.optInt("days");
        // The day after, the row still stands if the last day was learned; later nobody knows.
        if (!current && (!"learned".equals(run.optString(6)) || System.currentTimeMillis() >= widgets.optLong("until") + DAY_MILLISECONDS)) days = 0;
        int text = color(tile, "text"), flame = color(look, "flame");
        String count = String.valueOf(days), label = days == 1 ? "Tag in\u00a0Folge" : "Tage in\u00a0Folge";
        WidgetCanvas canvas = new WidgetCanvas(context, width, height);
        float inner = width - 2 * PADDING, bottom = height - PADDING;

        if (height < ROW_HEIGHT) {
            float size = canvas.fit(count, Style.GIANT, Math.min(62, (height - 20) / 0.78f), inner * 0.5f), symbol = Math.min(48, height - 16);
            canvas.giant(count, size, text, PADDING, height / 2 + size * 0.39f);
            float left = PADDING + canvas.measure(count, Style.GIANT, size) + 14, room = width - PADDING - symbol - 8 - left;
            float words = canvas.paragraph(label, Style.SUBTITLE, 16, text, 0, 0, room, 2, false);
            canvas.paragraph(label, Style.SUBTITLE, 16, text, left, (height - words) / 2, room, 2, true);
            canvas.symbol(R.drawable.widget_flame, flame, width - PADDING - symbol * (1 - FLAME_MARGIN), (height - symbol) / 2, symbol);
        } else if (width >= WIDE && current) {
            float cell = Math.min(54, (height - 2 * PADDING - 20) * 0.38f), week = bottom - 20 - cell, symbol = Math.min(68, week - PADDING - 14);
            float size = canvas.fit(count, Style.GIANT, Math.min(92, (week - PADDING - 16) / 0.78f), inner * 0.45f), end = PADDING + size * 0.78f;
            canvas.giant(count, size, text, PADDING, end);
            float left = PADDING + canvas.measure(count, Style.GIANT, size) + 10, line = Math.min(20, size * 0.26f);
            canvas.paragraph(label, Style.SUBTITLE, line, text, left, end - line * 2.4f, line * 3.6f, 2, true);
            canvas.symbol(R.drawable.widget_flame, flame, width - PADDING - symbol * (1 - FLAME_MARGIN), PADDING + (size * 0.78f - symbol) / 2, symbol);
            drawWeek(canvas, list(streak, "week"), look, tile, week, cell, inner);
        } else {
            float strip = current ? Math.min(44, height * 0.22f) : 0, end = height - strip - 14, symbol = Math.min(44, height * 0.22f);
            float line = canvas.fit(label, Style.SUBTITLE, 16, inner);
            float size = canvas.fit(count, Style.GIANT, Math.min(92, (end - line * 1.2f - 12 - PADDING - symbol * 0.5f) / 0.78f), inner);
            canvas.symbol(R.drawable.widget_flame, flame, width - PADDING - symbol * (1 - FLAME_MARGIN), PADDING, symbol);
            canvas.giant(count, size, text, PADDING, end - line * 1.2f - Math.max(8, size * 0.14f));
            canvas.text(label, Style.SUBTITLE, line, text, PADDING, end - line * 1.2f, line * 1.2f, inner);
            if (current) {
                canvas.rect(WidgetCanvas.mix(text, color(tile, "background"), 0.11f), 0, height - strip, width, height, 0);
                drawRun(canvas, run, flame, WidgetCanvas.mix(text, color(tile, "background"), 0.3f), height - strip, strip, width);
            }
        }
        Face face = new Face(color(tile, "background"));
        face.add(false, canvas, count + " " + label, statistics);
        return face;
    }

    private static void drawWeek(WidgetCanvas canvas, List<JSONObject> week, JSONObject look, JSONObject tile, float top, float cell, float width) {
        List<JSONObject> levels = list(look, "levels");
        float gap = 6, column = (width - 6 * gap) / 7;
        for (int index = 0; index < week.size(); index += 1) {
            JSONObject day = week.get(index), level = levels.get(day.optInt("level"));
            float left = PADDING + index * (column + gap);
            canvas.rect(color(level, "background"), left, top, left + column, top + cell, 8);
            boolean today = day.optBoolean("today");
            if (today) canvas.outline(color(tile, "outline"), left - 3, top - 3, left + column + 3, top + cell + 3, 11, 2);
            String count = day.isNull("count") ? "" : day.optString("count");
            if (!count.isEmpty() && !count.equals("0")) {
                canvas.textCentered(count, Style.DAY_COUNT, canvas.fit(count, Style.DAY_COUNT, 18, column - 6), color(level, "text"), left + column / 2, top + (cell - 20) / 2, 20);
            }
            canvas.textCentered(day.optString("label"), Style.DAY, 12, color(tile, today ? "text" : "muted"), left + column / 2, top + cell + 4, 16);
        }
    }

    private static void drawRun(WidgetCanvas canvas, JSONArray run, int flame, int missed, float top, float height, float width) {
        float column = (width - 22) / 7, size = Math.min(17, column);
        for (int index = 0; index < run.length(); index += 1) {
            float center = 11 + column * (index + 0.5f);
            canvas.symbol(R.drawable.widget_flame, run.optString(index).equals("learned") ? flame : missed, center - size / 2, top + (height - size) / 2 - 2, size);
            if (index == run.length() - 1) canvas.circle(flame, center, top + height / 2 + size / 2 + 3, 5);
        }
    }
}
