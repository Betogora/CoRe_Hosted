package de.contentrepetition.core;

import android.app.PendingIntent;
import android.content.Context;
import de.contentrepetition.core.WidgetCanvas.Style;
import java.text.NumberFormat;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/** The daily goal in the colors of its tile on „Heute“. */
public class TodayWidget extends HomeWidget {

    private static final float PADDING = WidgetCanvas.PADDING;
    private static final float GAP = 4;

    @Override
    Face draw(Context context, JSONObject widgets, boolean current, float width, float height) {
        PendingIntent learn = LearnStatusPlugin.open(context, "learn", null, null);
        JSONObject today = widgets == null ? null : widgets.optJSONObject("today");
        if (today == null || !current) {
            JSONObject poster = widgets == null ? new JSONObject() : look(widgets).optJSONObject("posters").optJSONObject("open");
            int color = poster.has("text") ? color(poster, "text") : ON_BRAND;
            return invite(context, color(poster, "background"), color, width, height, "Heute", widgets == null || current ? "Öffne CoRe, um zu lernen." : "Schau, was heute dran ist.", "Jetzt lernen", learn);
        }
        String status = today.optString("status");
        boolean open = status.equals("open");
        JSONObject poster = look(widgets).optJSONObject("posters").optJSONObject(status);
        int background = color(poster, "background"), color = color(poster, "text");
        int meta = WidgetCanvas.mix(color, background, status.equals("achieved") ? 0.9f : 0.78f);
        String count = today.optString("count"), label = today.optString("label"), progress = today.optString("progress");
        JSONObject deck = today.optJSONObject("deck");
        WidgetCanvas canvas = new WidgetCanvas(context, width, height);
        float inner = width - 2 * PADDING, bottom = height - PADDING;

        if (height < ROW_HEIGHT) {
            float play = open ? Math.min(48, height - 16) : 0;
            float size = canvas.fit(count, Style.GIANT, Math.min(62, (height - 20) / 0.78f), inner * 0.5f);
            canvas.giant(count, size, color, PADDING, height / 2 + size * 0.39f);
            float left = PADDING + canvas.measure(count, Style.GIANT, size) + 14, room = width - PADDING - play - 8 - left;
            float text = canvas.paragraph(label, Style.SUBTITLE, 16, color, 0, 0, room, 2, false);
            canvas.paragraph(label, Style.SUBTITLE, 16, color, left, (height - text) / 2, room, 2, true);
            if (open) canvas.play(color, background, width - PADDING - play / 2, height / 2, play);
        } else {
            canvas.text("HEUTE", Style.LABEL, 12, color, PADDING, PADDING, 16, inner);
            if (inner >= 60 + canvas.measure(progress, Style.META, 14)) canvas.textRight(progress, Style.META, 14, meta, width - PADDING, PADDING, 16);
            boolean wide = width >= WIDE && open;
            // Below it the button would leave no room for the number.
            boolean bar = open && !wide && height >= 180;
            float columns = wide ? Math.min(184, inner * 0.54f) : 0, room = wide ? inner - columns - 18 : inner;
            float end = bar ? bottom - 48 - 12 : bottom;
            float play = open && !wide && !bar ? 40 : 0, lineRoom = room - (play > 0 ? play + 8 : 0);
            float subtitle = canvas.fit(label, Style.SUBTITLE, 16, play > 0 ? 16 * room : Math.max(room, 1)) < 13 || play > 0 ? 14 : canvas.fit(label, Style.SUBTITLE, 16, room);
            float text = canvas.paragraph(label, Style.SUBTITLE, subtitle, color, 0, 0, lineRoom, 2, false);
            float size = canvas.fit(count, Style.GIANT, Math.min(wide ? 104 : 84, (end - text - 12 - PADDING - 26) / 0.78f), room);
            float number = end - text - Math.max(8, size * 0.13f);
            canvas.giant(count, size, color, PADDING, number);
            canvas.paragraph(label, Style.SUBTITLE, subtitle, color, PADDING, end - text, lineRoom, 2, true);
            if (play > 0) canvas.play(color, background, width - PADDING - play / 2, bottom - play / 2, play);
            if (bar) drawAction(canvas, "Jetzt lernen", null, null, background, color, PADDING, bottom, inner);
            if (wide) {
                float left = width - PADDING - columns;
                boolean named = deck != null && columns >= 150;
                drawAction(canvas, "Jetzt lernen", named ? deck : null, look(widgets), background, color, left, bottom, columns);
                float space = bottom - 48 - (PADDING + 16);
                if (space >= 60) drawScale(canvas, list(today, "counts"), poster.optJSONObject("counts"), meta, left, PADDING + 16 + (space - 36) / 2, columns);
            }
        }
        Face face = new Face(background);
        face.add(false, canvas, "Heute. " + count + " " + label + (open ? ". Jetzt lernen" : ""), learn);
        return face;
    }

    /** The parts share the width by their cards, but none is narrower than its words. */
    private static void drawScale(WidgetCanvas canvas, List<JSONObject> counts, JSONObject colors, int meta, float left, float top, float width) {
        int parts = counts.size();
        if (parts == 0) return;
        float[] least = new float[parts], widths = new float[parts];
        float leastSum = 0, sum = 0;
        for (int index = 0; index < parts; index += 1) {
            JSONObject entry = counts.get(index);
            least[index] = canvas.measure(number(entry), Style.SCALE_COUNT, 18) + 4 + canvas.measure(entry.optString("label"), Style.SCALE_LABEL, 13) + (index < parts - 1 ? 8 : 0);
            leastSum += least[index];
            sum += entry.optInt("count");
        }
        float room = width - GAP * (parts - 1);
        boolean labels = leastSum <= room;
        if (!labels) {
            for (int index = 0; index < parts; index += 1) least[index] = canvas.measure(number(counts.get(index)), Style.SCALE_COUNT, 18) + 4;
        }
        boolean[] fixed = new boolean[parts];
        for (boolean again = true; again;) {
            again = false;
            float free = room, weight = 0;
            for (int index = 0; index < parts; index += 1) {
                if (fixed[index]) free -= least[index];
                else weight += counts.get(index).optInt("count");
            }
            for (int index = 0; index < parts; index += 1) {
                widths[index] = fixed[index] ? least[index] : free * counts.get(index).optInt("count") / Math.max(1, weight);
                if (!fixed[index] && widths[index] < least[index]) fixed[index] = again = true;
            }
        }
        float x = left;
        for (int index = 0; index < parts; index += 1) {
            JSONObject entry = counts.get(index);
            int color = color(colors, entry.optString("status"));
            canvas.bar(color, x, top, x + widths[index], top + 10, index == 0, index == parts - 1);
            float end = x + canvas.text(number(entry), Style.SCALE_COUNT, 18, color, x, top + 16, 20, width);
            if (labels) canvas.text(entry.optString("label"), Style.SCALE_LABEL, 13, meta, end + 4, top + 16.5f, 20, width);
            x += widths[index] + GAP;
        }
    }

    private static String number(JSONObject entry) {
        return NumberFormat.getIntegerInstance(Locale.GERMAN).format(entry.optInt("count"));
    }
}
