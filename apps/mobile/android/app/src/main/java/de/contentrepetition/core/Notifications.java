package de.contentrepetition.core;

import android.app.PendingIntent;
import android.content.Context;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/** What every notification of CoRe has in common. */
final class Notifications {

    static final int REMINDER_ID = 1;
    static final int LIVE_ID = 100;
    static final int TIMER_ENDED_ID = 101;

    private Notifications() {}

    static NotificationChannelCompat channel(String id, int importance, String name) {
        return new NotificationChannelCompat.Builder(id, importance).setName(name).build();
    }

    static NotificationCompat.Builder builder(Context context, NotificationChannelCompat channel, PendingIntent opens) {
        NotificationManagerCompat.from(context).createNotificationChannel(channel);
        return new NotificationCompat.Builder(context, channel.getId())
            .setSmallIcon(R.drawable.notification)
            .setColor(context.getColor(R.color.brand))
            .setContentIntent(opens);
    }

    static boolean allowed(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }
}
