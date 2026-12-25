package de.contentrepetition.core;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONObject;

/** The study session or learning timer left running, as an ongoing notification; from Android 16 on also in the status bar. */
public class LiveLearning extends BroadcastReceiver {

    /** The reminders use the numbers from 1 on. */
    private static final int LIVE_ID = 100;
    private static final int TIMER_ENDED_ID = 101;
    /** Without sound, but not of low importance: the lock screen leaves such notifications out. */
    private static final NotificationChannelCompat LIVE_CHANNEL = new NotificationChannelCompat.Builder("laufendes-lernen", NotificationManagerCompat.IMPORTANCE_DEFAULT)
        .setName("Laufendes Lernen")
        .setSound(null, null)
        .build();
    private static final NotificationChannelCompat TIMER_CHANNEL = new NotificationChannelCompat.Builder("lerntimer", NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName("Lerntimer")
        .build();
    /** A session nobody returns to is over; without an end it would stay for days. */
    private static final long SESSION_MILLISECONDS = 60 * 60_000L;
    private static final String EXTRA_ENDS_AT = "endsAt";
    private static final String EXTRA_TEXT = "text";
    private static final String EXTRA_DECK = "deckId";

    /** The page has asked for the permission before. */
    @SuppressLint("MissingPermission")
    static void show(Context context, JSONObject live) {
        long now = System.currentTimeMillis();
        long timerEndsAt = live.optLong("timerEndsAt", 0);
        if (timerEndsAt != 0 && timerEndsAt <= now) return;
        String text = live.isNull("text") ? null : live.optString("text");
        String deckId = live.isNull("deckId") ? null : live.optString("deckId");
        NotificationCompat.Builder card = builder(context, LIVE_CHANNEL, deckId)
            .setContentTitle(live.optString("title"))
            .setContentText(text)
            .setOngoing(true)
            .setRequestPromotedOngoing(true)
            .setTimeoutAfter((timerEndsAt == 0 ? now + SESSION_MILLISECONDS : timerEndsAt) - now);
        JSONObject cards = live.optJSONObject("cards");
        if (cards != null) card.setProgress(cards.optInt("total"), cards.optInt("done"), false).setNumber(cards.optInt("left"));
        if (timerEndsAt == 0) {
            card.setShowWhen(false);
            if (cards != null) card.setShortCriticalText(String.valueOf(cards.optInt("left")));
        } else {
            Intent ended = new Intent(context, LiveLearning.class).putExtra(EXTRA_ENDS_AT, timerEndsAt).putExtra(EXTRA_TEXT, text).putExtra(EXTRA_DECK, deckId);
            card.setWhen(timerEndsAt)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                // The timeout is on time without the permission for exact alarms, and it reports here like a swipe.
                .setDeleteIntent(PendingIntent.getBroadcast(context, 0, ended, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        NotificationManagerCompat.from(context).notify(LIVE_ID, card.build());
    }

    @Override
    @SuppressLint("MissingPermission")
    public void onReceive(Context context, Intent intent) {
        // Before that, the person swiped the card away.
        if (System.currentTimeMillis() < intent.getLongExtra(EXTRA_ENDS_AT, 0)) return;
        Notification ended = builder(context, TIMER_CHANNEL, intent.getStringExtra(EXTRA_DECK))
            .setContentTitle("Lerntimer abgelaufen")
            .setContentText(intent.getStringExtra(EXTRA_TEXT))
            .setAutoCancel(true)
            .build();
        NotificationManagerCompat.from(context).notify(TIMER_ENDED_ID, ended);
    }

    private static NotificationCompat.Builder builder(Context context, NotificationChannelCompat channel, String deckId) {
        NotificationManagerCompat.from(context).createNotificationChannel(channel);
        return new NotificationCompat.Builder(context, channel.getId())
            .setSmallIcon(R.drawable.notification)
            .setColor(context.getColor(R.color.widget_open))
            .setContentIntent(LearnStatusPlugin.learn(context, deckId));
    }
}
