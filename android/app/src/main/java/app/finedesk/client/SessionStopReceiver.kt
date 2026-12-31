package app.finedesk.client

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class SessionStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == ACTION) {
            FineDeskApp.instance.host.stop("host_stop")
        }
    }

    companion object {
        const val ACTION = "app.finedesk.client.STOP_SESSION"
    }
}
