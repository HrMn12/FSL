package app.finedesk.client

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object Notifications {
    const val SIGNAL_CHANNEL = "finedesk_ready"
    const val CAPTURE_CHANNEL = "finedesk_capture"
    const val RING_CHANNEL = "finedesk_ring"
    const val SIGNAL_ID = 41
    const val CAPTURE_ID = 42
    const val DATA_CHANNEL = "finedesk_data"
    const val DATA_ID = 43
    const val RING_ID = 44

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(SIGNAL_CHANNEL, "FineDesk ready", NotificationManager.IMPORTANCE_LOW),
        )
        manager.createNotificationChannel(
            NotificationChannel(CAPTURE_CHANNEL, "FineDesk screen share", NotificationManager.IMPORTANCE_DEFAULT),
        )
        manager.createNotificationChannel(
            NotificationChannel(DATA_CHANNEL, "FineDesk files and clipboard", NotificationManager.IMPORTANCE_DEFAULT),
        )
        manager.createNotificationChannel(
            NotificationChannel(RING_CHANNEL, "FineDesk ring", NotificationManager.IMPORTANCE_HIGH),
        )
    }

    fun signaling(context: Context): Notification {
        ensureChannels(context)
        val open = PendingIntent.getActivity(
            context,
            1,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            context,
            2,
            Intent(context, SignalingService::class.java).setAction(SignalingService.ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, SIGNAL_CHANNEL)
            .setContentTitle("FineDesk is ready")
            .setContentText("A paired device can ask to view or ring this phone. Sessions still need Allow.")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    fun capture(context: Context, peerName: String): Notification {
        ensureChannels(context)
        val open = PendingIntent.getActivity(
            context,
            3,
            Intent(context, HostSessionActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getBroadcast(
            context,
            4,
            Intent(SessionStopReceiver.ACTION).setPackage(context.packageName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, CAPTURE_CHANNEL)
            .setContentTitle("FineDesk is sharing this screen")
            .setContentText("$peerName can see this phone until you Stop.")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    fun dataSession(context: Context, peerName: String): Notification {
        ensureChannels(context)
        val open = PendingIntent.getActivity(
            context,
            5,
            Intent(context, HostSessionActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getBroadcast(
            context,
            6,
            Intent(SessionStopReceiver.ACTION).setPackage(context.packageName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, DATA_CHANNEL)
            .setContentTitle("FineDesk files or clipboard")
            .setContentText("$peerName can use files or clipboard until you Stop.")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    fun ring(context: Context, peerName: String): Notification {
        ensureChannels(context)
        val open = PendingIntent.getActivity(
            context,
            7,
            RingActivity.intent(context, peerName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getBroadcast(
            context,
            8,
            Intent(SessionStopReceiver.ACTION).setPackage(context.packageName),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, RING_CHANNEL)
            .setContentTitle("FineDesk is ringing")
            .setContentText("$peerName is ringing this phone. Stop, or press a volume key.")
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_ALARM)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    fun requestPermissionIfNeeded(activity: MainActivity) {
        if (Build.VERSION.SDK_INT >= 33) {
            activity.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 17)
        }
    }
}
