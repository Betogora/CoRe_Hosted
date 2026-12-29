package de.contentrepetition.core;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationChannelCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The reminders the app planned when it was left; only the next one has an alarm. */
public class Reminders extends BroadcastReceiver {

    private static final NotificationChannelCompat CHANNEL = Notifications.channel("lernerinnerungen", NotificationManagerCompat.IMPORTANCE_DEFAULT, "Lernerinnerungen");
    private static final String ACTION_DUE = "de.contentrepetition.core.REMINDER_DUE";
    private static final String ACTION_LATER = "de.contentrepetition.core.REMINDER_LATER";
    private static final String KEY_REMINDERS = "reminders";
    private static final String EXTRA_REMINDER = "reminder";
    private static final long LATER_MILLISECONDS = 60 * 60_000L;
    /** On a device that was off, an older one would name the cards of another day. */
    private static final long VALID_MILLISECONDS = 3 * 60 * 60_000L;

    /** Replaces the planned ones and takes back every shown notification. */
    static void set(Context context, JSONArray reminders) {
        NotificationManagerCompat.from(context).cancelAll();
        plan(context, reminders);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        JSONArray reminders = read(context);
        if (ACTION_LATER.equals(intent.getAction())) {
            NotificationManagerCompat.from(context).cancel(Notifications.REMINDER_ID);
            try {
                reminders.put(new JSONObject(intent.getStringExtra(EXTRA_REMINDER)).put("at", System.currentTimeMillis() + LATER_MILLISECONDS));
            } catch (JSONException error) {
                throw new IllegalStateException(error);
            }
            plan(context, reminders);
            return;
        }
        // The alarm, or a restart of the device, which forgets it.
        long now = System.currentTimeMillis();
        JSONArray later = new JSONArray();
        JSONObject due = null;
        for (int index = 0; index < reminders.length(); index += 1) {
            JSONObject reminder = reminders.optJSONObject(index);
            if (reminder.optLong("at") > now) later.put(reminder);
            else if (reminder.optLong("at") > now - VALID_MILLISECONDS && (due == null || reminder.optLong("at") > due.optLong("at"))) due = reminder;
        }
        if (due != null && Notifications.allowed(context)) show(context, due);
        plan(context, later);
    }

    @SuppressLint("MissingPermission")
    private static void show(Context context, JSONObject reminder) {
        PendingIntent learn = LearnStatusPlugin.open(context, "learn", null, null);
        Intent later = new Intent(context, Reminders.class).setAction(ACTION_LATER).putExtra(EXTRA_REMINDER, reminder.toString());
        NotificationCompat.Builder notification = Notifications.builder(context, CHANNEL, learn)
            .setContentTitle("Zeit zum Lernen")
            .setContentText(reminder.optString("text"))
            .setAutoCancel(true)
            .setNumber(reminder.optInt("count"))
            .addAction(0, "Jetzt lernen", learn)
            .addAction(0, "In 1 Stunde erinnern", PendingIntent.getBroadcast(context, 0, later, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        NotificationManagerCompat.from(context).notify(Notifications.REMINDER_ID, notification.build());
    }

    private static void plan(Context context, JSONArray reminders) {
        HomeWidget.preferences(context).edit().putString(KEY_REMINDERS, reminders.toString()).apply();
        long next = Long.MAX_VALUE;
        for (int index = 0; index < reminders.length(); index += 1) next = Math.min(next, reminders.optJSONObject(index).optLong("at"));
        PendingIntent due = PendingIntent.getBroadcast(context, 0, new Intent(context, Reminders.class).setAction(ACTION_DUE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        // Android may be late by some minutes, on a device at rest by up to an hour; exact alarms need a permission of their own.
        if (next == Long.MAX_VALUE) alarms.cancel(due);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, due);
    }

    private static JSONArray read(Context context) {
        try {
            return new JSONArray(HomeWidget.preferences(context).getString(KEY_REMINDERS, "[]"));
        } catch (JSONException error) {
            return new JSONArray();
        }
    }
}
