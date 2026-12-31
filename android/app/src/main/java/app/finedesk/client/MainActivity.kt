package app.finedesk.client

import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

class MainActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private val folderPicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            app.folder.saveTree(uri)
            app.log("Files will use the chosen folder.")
            render()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        findViewById<Button>(R.id.pairButton).setOnClickListener {
            startActivity(Intent(this, PairActivity::class.java))
        }
        findViewById<Button>(R.id.inviteButton).setOnClickListener {
            startActivity(Intent(this, InviteActivity::class.java))
        }
        findViewById<Button>(R.id.inputButton).setOnClickListener { app.host.openAccessibilitySettings(this) }
        findViewById<Button>(R.id.folderButton).setOnClickListener { folderPicker.launch(null) }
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
        val peer = app.trust.peers().firstOrNull()
        val url = peer?.signalingUrl ?: app.lastSignalingUrl
        val pin = peer?.certPin ?: app.lastCertPin
        if (url.isBlank() || pin.isBlank()) return
        startForegroundService(Intent(this, SignalingService::class.java))
        if (!app.signaling.isConnectedTo(url, pin)) {
            app.signaling.connect(url, pin)
        }
    }

    private fun startShare(peer: TrustedPeer, files: Boolean, clipboard: Boolean) {
        startActivity(
            Intent(this, FilesActivity::class.java)
                .putExtra(FilesActivity.EXTRA_DEVICE_ID, peer.deviceId)
                .putExtra(FilesActivity.EXTRA_FILES, files)
                .putExtra(FilesActivity.EXTRA_CLIPBOARD, clipboard),
        )
    }

    private fun startView(peer: TrustedPeer, control: Boolean) {
        startActivity(
            Intent(this, SessionActivity::class.java)
                .putExtra(SessionActivity.EXTRA_DEVICE_ID, peer.deviceId)
                .putExtra(SessionActivity.EXTRA_CONTROL, control),
        )
    }

    private fun unpair(peer: TrustedPeer) {
        app.signaling.send("unpair", peer.deviceId, JSONObject().put("peerId", peer.deviceId))
        app.trust.remove(peer.deviceId)
        app.host.stop("unpaired")
        if (app.trust.peers().isEmpty()) {
            stopService(Intent(this, SignalingService::class.java))
            app.signaling.close()
        }
        app.log("Unpaired ${peer.name}.")
        render()
    }

    private fun render() {
        val identity = app.identity
        findViewById<TextView>(R.id.identityText).text =
            "Name: ${identity.name}\nDevice id: ${identity.deviceId}\nFingerprint:\n${identity.fingerprint}"
        val peers = app.trust.peers()
        findViewById<TextView>(R.id.peerText).text = if (peers.isEmpty()) {
            "No paired devices."
        } else {
            peers.joinToString("\n\n") { peer ->
                val kind = when (peer.platform) {
                    "android" -> "Android"
                    "windows" -> "Windows"
                    else -> "Paired device"
                }
                "$kind: ${peer.name}\n${peer.fingerprint}\n${peer.signalingUrl}"
            }
        }
        val actions = findViewById<LinearLayout>(R.id.peerActions)
        actions.removeAllViews()
        peers.forEach { peer ->
            val view = Button(this)
            view.text = "View ${peer.name}"
            view.setOnClickListener { startView(peer, false) }
            actions.addView(view)
            val control = Button(this)
            control.text = "View and control ${peer.name}"
            control.setOnClickListener { startView(peer, true) }
            actions.addView(control)
            val files = Button(this)
            files.text = "Files ${peer.name}"
            files.setOnClickListener { startShare(peer, files = true, clipboard = false) }
            actions.addView(files)
            val clipboard = Button(this)
            clipboard.text = "Clipboard ${peer.name}"
            clipboard.setOnClickListener { startShare(peer, files = false, clipboard = true) }
            actions.addView(clipboard)
            if (peer.isAndroidHost) {
                val ring = Button(this)
                ring.text = "Ring ${peer.name}"
                ring.setOnClickListener {
                    startActivity(
                        Intent(this, RingRequestActivity::class.java)
                            .putExtra(RingRequestActivity.EXTRA_DEVICE_ID, peer.deviceId),
                    )
                }
                actions.addView(ring)
            }
            val unpair = Button(this)
            unpair.text = "Unpair ${peer.name}"
            unpair.setOnClickListener { unpair(peer) }
            actions.addView(unpair)
        }
        findViewById<TextView>(R.id.folderText).text = "Files folder: ${app.folder.label()}"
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
                    app.log("A paired device unpaired this phone.")
                    render()
                }
                "pair_complete" -> render()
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
