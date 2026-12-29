package de.contentrepetition.core;

import android.app.PendingIntent;
import android.content.Context;
import de.contentrepetition.core.WidgetCanvas.Style;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/** The decks of the tile „Angepinnte Stapel“; a tap on one starts learning it. */
public class DecksWidget extends HomeWidget {

    private static final float PADDING = WidgetCanvas.PADDING;
    /** The height of `widget_heading`. */
    private static final float HEADING = 34;
    private static final float ROW = 52;

    @Override
    Face draw(Context context, JSONObject widgets, boolean current, float width, float height) {
        PendingIntent app = LearnStatusPlugin.open(context, "learn", null, null);
        List<JSONObject> rows = widgets == null ? List.of() : list(widgets.optJSONObject("decks"), "rows");
        if (rows.isEmpty()) return invite(context, BRAND, ON_BRAND, width, height, "Stapel", "Öffne CoRe, um zu lernen.", "Jetzt lernen", app);
        JSONObject look = look(widgets), tile = look.optJSONObject("tile");
        Face face = new Face(color(tile, "background"));
        boolean titled = height >= HEADING + 2 * ROW;
        float space = titled ? height - HEADING : height;
        int shown = Math.max(1, Math.min(rows.size(), (int) (space / ROW)));
        if (titled) {
            WidgetCanvas heading = new WidgetCanvas(context, width, HEADING);
            String title = widgets.optJSONObject("decks").optString("title");
            heading.text(title.toUpperCase(Locale.GERMAN), Style.LABEL, 12, color(tile, "text"), PADDING, 14, 16, width - 2 * PADDING);
            face.add(true, heading, title, app);
        }
        for (int index = 0; index < shown; index += 1) {
            JSONObject row = rows.get(index);
            WidgetCanvas canvas = new WidgetCanvas(context, width, space / shown);
            String spoken = drawRow(canvas, row, look, tile, current, width, space / shown);
            if (index < shown - 1) canvas.rect(color(tile, "border"), PADDING, space / shown - 1, width - PADDING, space / shown, 0);
            face.add(false, canvas, spoken, LearnStatusPlugin.open(context, "learn", row.optString("id"), null));
        }
        return face;
    }

    private static String drawRow(WidgetCanvas canvas, JSONObject row, JSONObject look, JSONObject tile, boolean current, float width, float height) {
        int text = color(tile, "text");
        float middle = height / 2, play = width < WIDE ? 36 : Math.min(44, height - 8);
        boolean startable = !current || row.optBoolean("startable");
        float left = PADDING + 32, room = width - PADDING - left - (startable ? play + 10 : 0);
        canvas.icon(look.optJSONObject("icons").optString(row.optString("iconKey")), color(row, "color"), PADDING, middle - 10, 20);
        if (startable) canvas.play(color(tile, "play"), text, width - PADDING - play / 2, middle, play);
        String name = row.optString("name");
        List<JSONObject> counts = current ? list(row, "counts") : new ArrayList<>();
        // After the learning day nobody knows the numbers.
        if (!current) {
            canvas.text(name, Style.NAME, 15, text, left, middle - 10, 20, room);
            return name + ". Lernen";
        }
        canvas.text(name, Style.NAME, 15, text, left, middle - 19, 20, room);
        float top = middle + 3;
        if (!row.isNull("note")) {
            String note = row.optString("note");
            boolean done = row.optBoolean("done");
            if (done) canvas.symbol(R.drawable.widget_check, color(tile, "success"), left, top + 1, 14);
            canvas.text(note, Style.COUNT, 12, color(tile, done ? "success" : "muted"), left + (done ? 18 : 0), top, 16, room - (done ? 18 : 0));
            return name + ". " + note;
        }
        StringBuilder spoken = new StringBuilder(name);
        float full = 0;
        for (JSONObject count : counts) {
            spoken.append(", ").append(count.optInt("count")).append(' ').append(count.optString("label"));
            full += canvas.measure(count.optInt("count") + " " + count.optString("label"), Style.COUNT, 12) + 12;
        }
        float x = left;
        for (JSONObject count : counts) {
            String words = full - 12 <= room ? count.optInt("count") + " " + count.optString("label") : String.valueOf(count.optInt("count"));
            x += canvas.text(words, Style.COUNT, 12, color(look.optJSONObject("counts"), count.optString("status")), x, top, 16, left + room - x) + 12;
        }
        return spoken.append(". Lernen").toString();
    }
}
