package de.contentrepetition.core;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffColorFilter;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.Base64;
import android.util.DisplayMetrics;
import androidx.core.content.res.ResourcesCompat;
import androidx.core.graphics.ColorUtils;

/** Draws in the measures of CoRe's stylesheet, in dp: a widget of Android itself cannot take the app's font. */
final class WidgetCanvas {

    static final float PADDING = 16;
    /** Line boxes put the baseline here below their middle; from the metrics of Manrope. */
    private static final float BASELINE = 0.383f;

    final float width;
    final Bitmap bitmap;
    private final Context context;
    private final Canvas canvas;
    private final Typeface typeface;
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

    WidgetCanvas(Context context, float width, float height) {
        this.context = context;
        this.width = width;
        DisplayMetrics screen = context.getResources().getDisplayMetrics();
        float density = screen.density;
        bitmap = Bitmap.createBitmap(Math.max(1, Math.round(width * density)), Math.max(1, Math.round(height * density)), Bitmap.Config.ARGB_8888);
        bitmap.setDensity(screen.densityDpi);
        canvas = new Canvas(bitmap);
        canvas.scale(density, density);
        typeface = ResourcesCompat.getFont(context, R.font.manrope);
    }

    /** The text styles of the tiles on „Heute“. */
    enum Style {
        LABEL(700, 0.1f),
        META(600, 0),
        GIANT(750, -0.06f),
        SUBTITLE(650, -0.01f),
        ACTION(700, 0),
        NAME(600, 0),
        COUNT(700, 0),
        SCALE_COUNT(750, -0.02f),
        SCALE_LABEL(600, 0),
        DAY(600, 0),
        DAY_COUNT(700, 0);

        final int weight;
        final float spacing;

        Style(int weight, float spacing) {
            this.weight = weight;
            this.spacing = spacing;
        }
    }

    private TextPaint paint(Style style, float size, int color) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        paint.setTypeface(typeface);
        paint.setFontVariationSettings("'wght' " + style.weight);
        paint.setTextSize(size);
        paint.setLetterSpacing(style.spacing);
        paint.setColor(color);
        return paint;
    }

    float measure(String text, Style style, float size) {
        return paint(style, size, Color.BLACK).measureText(text);
    }

    /** The largest size up to `size` at which the text fits. */
    float fit(String text, Style style, float size, float maxWidth) {
        float width = measure(text, style, size);
        return width <= maxWidth ? size : size * maxWidth / width;
    }

    /** One line whose box starts at `top`; what does not fit ends in an ellipsis. Returns the drawn width. */
    float text(String text, Style style, float size, int color, float x, float top, float lineHeight, float maxWidth) {
        TextPaint paint = paint(style, size, color);
        String shown = TextUtils.ellipsize(text, paint, Math.max(0, maxWidth), TextUtils.TruncateAt.END).toString();
        canvas.drawText(shown, x, top + lineHeight / 2 + size * BASELINE, paint);
        return paint.measureText(shown);
    }

    void textRight(String text, Style style, float size, int color, float right, float top, float lineHeight) {
        text(text, style, size, color, right - measure(text, style, size), top, lineHeight, width);
    }

    void textCentered(String text, Style style, float size, int color, float center, float top, float lineHeight) {
        text(text, style, size, color, center - measure(text, style, size) / 2, top, lineHeight, width);
    }

    /** The big number; its box is 0.78 of its size high and it stands on its lower edge. */
    void giant(String text, float size, int color, float x, float bottom) {
        text(text, Style.GIANT, size, color, x - size * 0.05f, bottom - size * 0.78f, size * 0.78f, width * 2);
    }

    /** Words on as many lines as they need, up to `maxLines`; returns the height. */
    float paragraph(String text, Style style, float size, int color, float x, float top, float maxWidth, int maxLines, boolean draw) {
        float line = size * 1.2f;
        String[] words = text.split(" ");
        StringBuilder current = new StringBuilder();
        int lines = 0;
        for (int index = 0; index < words.length; index += 1) {
            String next = current.length() == 0 ? words[index] : current + " " + words[index];
            if (current.length() > 0 && lines < maxLines - 1 && measure(next, style, size) > maxWidth) {
                if (draw) text(current.toString(), style, size, color, x, top + lines * line, line, maxWidth);
                lines += 1;
                current = new StringBuilder(words[index]);
            } else {
                current = new StringBuilder(next);
            }
        }
        if (draw) text(current.toString(), style, size, color, x, top + lines * line, line, maxWidth);
        return (lines + 1) * line;
    }

    void rect(int color, float left, float top, float right, float bottom, float radius) {
        fill.setColor(color);
        canvas.drawRoundRect(left, top, right, bottom, radius, radius, fill);
    }

    /** Rounded on the outer ends only, like a part of a scale. */
    void bar(int color, float left, float top, float right, float bottom, boolean first, boolean last) {
        float radius = (bottom - top) / 2, start = first ? radius : 0, end = last ? radius : 0;
        Path path = new Path();
        path.addRoundRect(new RectF(left, top, right, bottom), new float[] { start, start, end, end, end, end, start, start }, Path.Direction.CW);
        fill.setColor(color);
        canvas.drawPath(path, fill);
    }

    void outline(int color, float left, float top, float right, float bottom, float radius, float stroke) {
        Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeWidth(stroke);
        line.setColor(color);
        canvas.drawRoundRect(left, top, right, bottom, radius, radius, line);
    }

    void circle(int color, float centerX, float centerY, float diameter) {
        fill.setColor(color);
        canvas.drawCircle(centerX, centerY, diameter / 2, fill);
    }

    void play(int background, int color, float centerX, float centerY, float diameter) {
        circle(background, centerX, centerY, diameter);
        float size = diameter * 0.42f;
        symbol(R.drawable.widget_play, color, centerX - size / 2 + 1, centerY - size / 2, size);
    }

    void symbol(int drawable, int color, float left, float top, float size) {
        Drawable symbol = context.getDrawable(drawable).mutate();
        symbol.setTint(color);
        canvas.save();
        canvas.translate(left, top);
        canvas.scale(size / 24, size / 24);
        symbol.setBounds(0, 0, 24, 24);
        symbol.draw(canvas);
        canvas.restore();
    }

    /** A white image as a data URL, in one color. */
    void icon(String dataUrl, int color, float left, float top, float size) {
        Bitmap icon = decode(dataUrl);
        if (icon == null) return;
        Paint tint = new Paint(Paint.FILTER_BITMAP_FLAG);
        tint.setColorFilter(new PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN));
        canvas.drawBitmap(icon, null, new RectF(left, top, left + size, top + size), tint);
    }

    private static Bitmap decode(String dataUrl) {
        int start = dataUrl.indexOf(',') + 1;
        if (start == 0) return null;
        byte[] data = Base64.decode(dataUrl.substring(start), Base64.DEFAULT);
        return BitmapFactory.decodeByteArray(data, 0, data.length);
    }

    /** `color` at this share on `background`. */
    static int mix(int color, int background, float share) {
        return ColorUtils.blendARGB(background, color, share);
    }
}
