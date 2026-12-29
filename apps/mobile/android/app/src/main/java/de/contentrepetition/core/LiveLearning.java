package de.contentrepetition.core;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

/** The study session or learning timer left running, as an ongoing notification; from Android 16 on also in the status bar. */
public class LiveLearning extends BroadcastReceiver {

    /** Without sound, but not of low importance: the lock screen leaves such notifications out. */
    private static final NotificationChannelCompat LIVE_CHANNEL = new NotificationChannelCompat.Builder("laufendes-lernen", NotificationManagerCompat.IMPORTANCE_DEFAULT)
        .setName("Laufendes Lernen")
        .setSound(null, null)
        .build();
    private static final NotificationChannelCompat TIMER_CHANNEL = Notifications.channel("lerntimer", NotificationManagerCompat.IMPORTANCE_HIGH, "Lerntimer");
    /** A session nobody returns to is over; without an end it would stay for days. */
    private static final long SESSION_MILLISECONDS = 60 * 60_000L;
    private static final String KEY_LIVE = "live";
    private static final String ACTION_ENDED = "de.contentrepetition.core.TIMER_ENDED";
    private static final String ACTION_PAUSE = "de.contentrepetition.core.TIMER_PAUSE";
    private static final String ACTION_RESUME = "de.contentrepetition.core.TIMER_RESUME";
    private static final String ACTION_RESET = "de.contentrepetition.core.TIMER_RESET";

    /** The page has asked for the permission before. */
    @SuppressLint("MissingPermission")
    static void show(Context context, JSONObject live) {
        HomeWidget.preferences(context).edit().putString(KEY_LIVE, live.toString()).apply();
        long now = System.currentTimeMillis();
        JSONObject timer = live.optJSONObject("timer"), cards = live.optJSONObject("cards");
        boolean paused = timer != null && timer.has("pausedAt");
        long endsAt = timer == null || paused ? now + SESSION_MILLISECONDS : timer.optLong("endsAt");
        if (endsAt <= now) return;
        NotificationCompat.Builder card = Notifications.builder(context, LIVE_CHANNEL, learn(context, live))
            .setContentTitle(live.optString("title"))
            .setContentText(paused ? "Lerntimer pausiert, noch " + clock(timer.optLong("endsAt") - timer.optLong("pausedAt")) : live.isNull("text") ? null : live.optString("text"))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setRequestPromotedOngoing(true)
            .setTimeoutAfter(endsAt - now);
        if (cards != null) card.setProgress(cards.optInt("total"), cards.optInt("done"), false).setNumber(cards.optInt("left"));
        if (timer == null || paused) {
            card.setShowWhen(false);
            if (cards != null) card.setShortCriticalText(String.valueOf(cards.optInt("left")));
        } else {
            card.setWhen(endsAt)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                // The timeout is on time without the permission for exact alarms, and it reports here like a swipe.
                .setDeleteIntent(action(context, ACTION_ENDED))
                .addAction(0, "Pausieren", action(context, ACTION_PAUSE));
        }
        if (paused) card.addAction(0, "Fortsetzen", action(context, ACTION_RESUME)).addAction(0, "Zurücksetzen", action(context, ACTION_RESET));
        NotificationManagerCompat.from(context).notify(Notifications.LIVE_ID, card.build());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            String stored = HomeWidget.preferences(context).getString(KEY_LIVE, null);
            JSONObject live = stored == null ? null : new JSONObject(stored);
            JSONObject timer = live == null ? null : live.optJSONObject("timer");
            if (timer == null || intent.getAction() == null) return;
            if (intent.getAction().equals(ACTION_ENDED)) end(context, live, timer);
            else change(context, live, timer, intent.getAction());
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    @SuppressLint("MissingPermission")
    private static void end(Context context, JSONObject live, JSONObject timer) {
        // Before that, the person swiped the card away.
        if (timer.has("pausedAt") || System.currentTimeMillis() < timer.optLong("endsAt")) return;
        // First, so that this notification is heard.
        QuietTimer.set(context, 0);
        JSONObject cards = live.optJSONObject("cards");
        int left = cards == null ? 0 : cards.optInt("left");
        boolean session = !live.isNull("deckId");
        NotificationCompat.Builder ended = Notifications.builder(context, TIMER_CHANNEL, learn(context, live))
            .setContentTitle("Lerntimer abgelaufen")
            .setContentText(!session ? null : live.optString("title") + (left == 0 ? "" : String.format(Locale.GERMAN, ", noch %,d %s", left, left == 1 ? "Karte" : "Karten")))
            .setAutoCancel(true);
        if (session) ended.addAction(0, "Weiter lernen", learn(context, live));
        NotificationManagerCompat.from(context).notify(Notifications.TIMER_ENDED_ID, ended.build());
    }

    /** The same rules as in `pomodoroTimer.ts`: a pause moves the timer by its length. */
    private static void change(Context context, JSONObject live, JSONObject timer, String action) throws JSONException {
        long now = System.currentTimeMillis();
        boolean paused = timer.has("pausedAt");
        switch (action) {
            case ACTION_PAUSE -> {
                if (paused || timer.optLong("endsAt") <= now) return;
                timer.put("pausedAt", now);
            }
            case ACTION_RESUME -> {
                if (!paused) return;
                long pause = Math.max(0, now - timer.optLong("pausedAt"));
                timer.put("startedAt", timer.optLong("startedAt") + pause).put("endsAt", timer.optLong("endsAt") + pause);
                timer.remove("pausedAt");
            }
            default -> live.put("timer", JSONObject.NULL);
        }
        JSONObject changed = live.optJSONObject("timer");
        if (live.optBoolean("quiet")) QuietTimer.set(context, action.equals(ACTION_RESUME) ? timer.optLong("endsAt") : 0);
        if (changed == null && live.isNull("deckId")) NotificationManagerCompat.from(context).cancel(Notifications.LIVE_ID);
        else show(context, live);
        LearnStatusPlugin.reportTimer(context, new JSONObject().put("id", timer.optString("id")).put("timer", changed == null ? JSONObject.NULL : changed));
    }

    private static PendingIntent learn(Context context, JSONObject live) {
        return LearnStatusPlugin.open(context, "learn", live.isNull("deckId") ? null : live.optString("deckId"), null);
    }

    private static PendingIntent action(Context context, String action) {
        return PendingIntent.getBroadcast(context, 0, new Intent(context, LiveLearning.class).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String clock(long milliseconds) {
        long seconds = (milliseconds + 999) / 1000;
        return String.format(Locale.GERMAN, "%02d:%02d", seconds / 60, seconds % 60);
    }
}
