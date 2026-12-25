package de.contentrepetition.core;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import java.util.List;

/** The number at the app icon without a notification: Android itself has none, Samsung's launcher takes it this way. */
final class IconCount {

    private static final String ACTION = "android.intent.action.BADGE_COUNT_UPDATE";

    private IconCount() {}

    static boolean isSupported(Context context) {
        return !launchers(context).isEmpty();
    }

    static void set(Context context, int count) {
        for (ResolveInfo launcher : launchers(context)) {
            ActivityInfo receiver = launcher.activityInfo;
            context.sendBroadcast(
                new Intent(ACTION)
                    // Android delivers it to a closed launcher only by name.
                    .setComponent(new ComponentName(receiver.packageName, receiver.name))
                    .putExtra("badge_count", count)
                    .putExtra("badge_count_package_name", context.getPackageName())
                    .putExtra("badge_count_class_name", MainActivity.class.getName())
            );
        }
    }

    private static List<ResolveInfo> launchers(Context context) {
        return context.getPackageManager().queryBroadcastReceivers(new Intent(ACTION), 0);
    }
}
