package de.contentrepetition.core;

import android.app.PendingIntent;
import android.content.Context;
import de.contentrepetition.core.WidgetCanvas.Style;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import org.json.JSONObject;

/** The days until the next exam, in its color; they go on without the app. */
public class ExamWidget extends HomeWidget {

    private static final float PADDING = WidgetCanvas.PADDING;

    @Override
    Face draw(Context context, JSONObject widgets, boolean current, float width, float height) {
        JSONObject exam = widgets == null ? null : widgets.optJSONObject("exam");
        long days = exam == null ? -1 : ChronoUnit.DAYS.between(LocalDate.now(), LocalDate.parse(exam.optString("date")));
        PendingIntent exams = LearnStatusPlugin.open(context, "exams", null, null);
        if (days < 0) return invite(context, BRAND, ON_BRAND, width, height, "Prüfung", widgets == null ? "Öffne CoRe, um zu lernen." : "Keine Prüfung geplant.", "Zur Planung", exams);

        int background = color(exam, "color"), color = color(exam, "textColor"), meta = WidgetCanvas.mix(color, background, 0.78f);
        String name = exam.optString("name"), count = days == 0 ? "Heute" : String.valueOf(days);
        String label = days == 0 ? "ist deine Prüfung" : days == 1 ? "Tag bis zur\u00a0Prüfung" : "Tage bis zur\u00a0Prüfung";
        boolean startable = current && exam.optBoolean("startable");
        WidgetCanvas canvas = new WidgetCanvas(context, width, height);
        float inner = width - 2 * PADDING, bottom = height - PADDING;
        PendingIntent unit = LearnStatusPlugin.open(context, "exam", null, exam.optString("id"));
        Face face = new Face(background);
        String spoken = name + ". " + count + " " + label;

        if (height < ROW_HEIGHT) {
            float play = startable ? Math.min(48, height - 16) : 0;
            float size = canvas.fit(count, Style.GIANT, Math.min(62, (height - 20) / 0.78f), inner * 0.5f);
            canvas.giant(count, size, color, PADDING, height / 2 + size * 0.39f);
            float left = PADDING + canvas.measure(count, Style.GIANT, size) + 14, room = width - PADDING - play - 8 - left;
            float text = canvas.paragraph(label, Style.SUBTITLE, 16, color, 0, 0, room, 2, false);
            canvas.paragraph(label, Style.SUBTITLE, 16, color, left, (height - text) / 2, room, 2, true);
            if (startable) canvas.play(color, background, width - PADDING - play / 2, height / 2, play);
            // One line has no room for two targets.
            face.add(false, canvas, spoken, startable ? unit : exams);
            return face;
        }
        boolean wide = width >= WIDE;
        String date = exam.optString("dateLabel");
        float dateWidth = wide ? canvas.measure(date, Style.META, 14) + 12 : 0;
        canvas.text(name.toUpperCase(Locale.GERMAN), Style.LABEL, 12, color, PADDING, PADDING, 16, inner - dateWidth);
        if (wide) canvas.textRight(date, Style.META, 14, meta, width - PADDING, PADDING, 16);
        float columns = wide ? Math.min(190, inner * 0.54f) : 0, room = wide ? inner - columns - 18 : inner, play = startable && !wide ? 44 : 0;
        float subtitle = wide ? 16 : 14, lineRoom = Math.min(room - (play > 0 ? play + 8 : 0), subtitle * 6.6f);
        float text = canvas.paragraph(label, Style.SUBTITLE, subtitle, color, 0, 0, lineRoom, 2, false);
        float size = canvas.fit(count, Style.GIANT, Math.min(wide ? 88 : 84, (bottom - text - 12 - PADDING - 26) / 0.78f), room);
        canvas.giant(count, size, color, PADDING, bottom - text - Math.max(8, size * 0.14f));
        canvas.paragraph(label, Style.SUBTITLE, subtitle, color, PADDING, bottom - text, lineRoom, 2, true);
        if (play > 0) canvas.play(color, background, width - PADDING - play / 2, bottom - play / 2, play);
        if (wide) {
            float left = width - PADDING - columns, end = bottom;
            if (startable) {
                drawAction(canvas, "Einheit lernen", null, null, background, color, left, bottom, columns);
                end = bottom - 48 - 12;
            }
            if (current && !exam.isNull("cards")) {
                boolean topics = !exam.isNull("topics");
                float block = topics ? 42 : 20, top = startable ? PADDING + 16 + (end - PADDING - 16 - block) / 2 : bottom - block;
                canvas.text(exam.optString("cards"), Style.SUBTITLE, canvas.fit(exam.optString("cards"), Style.SUBTITLE, 17, columns), color, left, top, 20, columns);
                if (topics) canvas.text(exam.optString("topics"), Style.META, 13, meta, left, top + 24, 16, columns);
                spoken += ". " + exam.optString("cards") + (topics ? " " + exam.optString("topics") : "");
            }
        }
        face.add(false, canvas, spoken, exams);
        if (startable) {
            face.action = unit;
            face.actionLabel = "Einheit lernen";
        }
        return face;
    }
}
