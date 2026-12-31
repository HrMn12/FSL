package app.finedesk.client

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class SignalingService : Service(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifications.ensureChannels(this)
        val notification = Notifications.signaling(this)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Notifications.SIGNAL_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(Notifications.SIGNAL_ID, notification)
        }
        app.signaling.addListener(this)
        connectIfPaired()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            app.host.stop("ready_stop")
            app.signaling.close()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        connectIfPaired()
        return START_STICKY
    }

    override fun onDestroy() {
        app.signaling.removeListener(this)
        super.onDestroy()
    }

    private fun connectIfPaired() {
        val peer = app.trust.peers().firstOrNull() ?: return
        if (!app.signaling.isConnectedTo(peer.signalingUrl, peer.certPin)) {
            app.signaling.connect(peer.signalingUrl, peer.certPin)
        }
    }

    override fun onOpen() {}

    override fun onMessage(message: org.json.JSONObject) {}

    override fun onClosed(reason: String) {
        connectIfPaired()
    }

    override fun onFailure(error: String) {}

    companion object {
        const val ACTION_STOP = "app.finedesk.client.STOP_READY"
    }
}
