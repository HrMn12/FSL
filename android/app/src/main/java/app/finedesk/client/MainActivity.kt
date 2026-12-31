package app.finedesk.client

import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

class MainActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        findViewById<Button>(R.id.pairButton).setOnClickListener {
            startActivity(Intent(this, PairActivity::class.java))
        }
        findViewById<Button>(R.id.viewButton).setOnClickListener { startView() }
        findViewById<Button>(R.id.inputButton).setOnClickListener { app.host.openAccessibilitySettings(this) }
        findViewById<Button>(R.id.unpairButton).setOnClickListener { unpair() }
        app.signaling.addListener(this)
        Notifications.requestPermissionIfNeeded(this)
        render()
        connectIfPaired()
    }

    override fun onResume() {
        super.onResume()
        render()
        connectIfPaired()
    }

    override fun onDestroy() {
        app.signaling.removeListener(this)
        super.onDestroy()
    }

    private fun connectIfPaired() {
        val peer = app.trust.peers().firstOrNull() ?: return
        startForegroundService(Intent(this, SignalingService::class.java))
        if (!app.signaling.isConnectedTo(peer.signalingUrl, peer.certPin)) {
            app.signaling.connect(peer.signalingUrl, peer.certPin)
        }
    }

    private fun startView() {
        val peer = app.trust.peers().firstOrNull()
        if (peer == null) {
            findViewById<TextView>(R.id.statusText).text = "Pair with a PC first."
            return
        }
        startActivity(Intent(this, SessionActivity::class.java))
    }

    private fun unpair() {
        val peer = app.trust.peers().firstOrNull() ?: return
        app.signaling.send("unpair", peer.deviceId, JSONObject().put("peerId", peer.deviceId))
        app.trust.remove(peer.deviceId)
        app.host.stop("unpaired")
        stopService(Intent(this, SignalingService::class.java))
        app.signaling.close()
        app.log("Unpaired ${peer.name}.")
        render()
    }

    private fun render() {
        val identity = app.identity
        findViewById<TextView>(R.id.identityText).text =
            "Name: ${identity.name}\nDevice id: ${identity.deviceId}\nFingerprint:\n${identity.fingerprint}"
        val peer = app.trust.peers().firstOrNull()
        findViewById<TextView>(R.id.peerText).text = if (peer == null) {
            "No paired PC."
        } else {
            "Paired PC: ${peer.name}\n${peer.fingerprint}\n${peer.signalingUrl}"
        }
        findViewById<TextView>(R.id.logText).text = app.logLines.joinToString("\n")
    }

    override fun onOpen() {
        runOnUiThread {
            findViewById<TextView>(R.id.statusText).text = "Connected to private signaling."
        }
    }

    override fun onMessage(message: JSONObject) {
        runOnUiThread {
            when (message.optString("type")) {
                "hello_ok" -> findViewById<TextView>(R.id.statusText).text = "Signaling ready."
                "unpaired" -> {
                    app.trust.remove(message.getJSONObject("body").getString("peerId"))
                    app.log("The PC unpaired this phone.")
                    render()
                }
                "error" -> findViewById<TextView>(R.id.statusText).text =
                    message.getJSONObject("body").optString("message")
            }
        }
    }

    override fun onClosed(reason: String) {
        runOnUiThread { findViewById<TextView>(R.id.statusText).text = "Signaling closed." }
    }

    override fun onFailure(error: String) {
        runOnUiThread { findViewById<TextView>(R.id.statusText).text = error }
    }
}
