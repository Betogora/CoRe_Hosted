package de.contentrepetition.core;

import android.app.AlarmManager;
import android.app.AutomaticZenRule;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.service.notification.Condition;
import androidx.annotation.RequiresApi;

/**
 * „Nicht stören“ while the learning timer runs, as a rule of its own: what the person has switched on stays on.
 * The receiver is the end that comes when neither the app nor the live notification lives any more, and after a restart of
 * the device, which keeps the rule but forgets its alarm.
 */
public class QuietTimer extends BroadcastReceiver {

    private static final Uri CONDITION = Uri.parse("condition://de.contentrepetition.core/lerntimer");
    private static final String KEY_RULE = "quietRule";
    /** Android moves an alarm without a permission of its own by up to that much. */
    private static final long LATE_MILLISECONDS = 10 * 60_000L;

    static boolean isSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
    }

    static boolean isAllowed(Context context) {
        return isSupported() && context.getSystemService(NotificationManager.class).isNotificationPolicyAccessGranted();
    }

    /** Until then in milliseconds since 1970, 0 ends it. */
    static void set(Context context, long until) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent end = PendingIntent.getBroadcast(context, 0, new Intent(context, QuietTimer.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean quiet = until > System.currentTimeMillis();
        if (!isAllowed(context)) return;
        setRule(context, quiet);
        if (quiet) alarms.setWindow(AlarmManager.RTC_WAKEUP, until, LATE_MILLISECONDS, end);
        else alarms.cancel(end);
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private static void setRule(Context context, boolean quiet) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String id = HomeWidget.preferences(context).getString(KEY_RULE, null);
        if (id == null || manager.getAutomaticZenRule(id) == null) {
            if (!quiet) return;
            // The rule outlives the stored id when the person clears the data of the app.
            id = manager.getAutomaticZenRules().keySet().stream().findFirst().orElse(null);
            if (id == null) {
                id = manager.addAutomaticZenRule(new AutomaticZenRule("CoRe-Lerntimer", null, new ComponentName(context, MainActivity.class), CONDITION, null, NotificationManager.INTERRUPTION_FILTER_PRIORITY, true));
            }
            HomeWidget.preferences(context).edit().putString(KEY_RULE, id).apply();
        }
        manager.setAutomaticZenRuleState(id, new Condition(CONDITION, quiet ? "Lerntimer läuft" : "Lerntimer aus", quiet ? Condition.STATE_TRUE : Condition.STATE_FALSE));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        set(context, 0);
    }
}
