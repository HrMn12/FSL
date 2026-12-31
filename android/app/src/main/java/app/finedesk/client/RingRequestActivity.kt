package app.finedesk.client

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

class RingRequestActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private lateinit var status: TextView
    private var sessionId: String = ""
    private var peer: TrustedPeer? = null
    private var ringing = false
    private var allowAutoStart = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_ring_request)
        status = findViewById(R.id.ringRequestStatus)
        findViewById<Button>(R.id.ringRequestStop).setOnClickListener {
            stopRing("viewer_stop")
            status.text = "Ring stopped."
        }
        val deviceId = intent.getStringExtra(EXTRA_DEVICE_ID)
        peer = if (deviceId.isNullOrBlank()) null else app.trust.find(deviceId)
        val target = peer
        if (target == null || !target.isAndroidHost) {
            status.text = "Ring is only available for a paired phone or tablet."
            return
        }
        app.signaling.addListener(this)
        if (app.signaling.isConnectedTo(target.signalingUrl, target.certPin)) {
            beginRequest()
        } else {
            app.signaling.connect(target.signalingUrl, target.certPin)
        }
    }

    override fun onDestroy() {
        stopRing("viewer_closed")
        app.signaling.removeListener(this)
        super.onDestroy()
    }

    private fun beginRequest() {
        val target = peer ?: return
        if (sessionId.isNotEmpty()) return
        sessionId = UUID.randomUUID().toString()
        val body = JSONObject()
            .put("sessionId", sessionId)
            .put("actions", JSONArray().put("ring"))
        app.signaling.send("session_request", target.deviceId, body)
        status.text = "Waiting for ${target.name} to Allow or Deny the ring."
        app.log("Asked ${target.name} to ring.")
    }

    private fun stopRing(reason: String) {
        val target = peer
        if (sessionId.isNotEmpty() && target != null) {
            try {
                app.signaling.send(
                    "session_end",
                    target.deviceId,
                    JSONObject().put("sessionId", sessionId).put("reason", reason),
                )
            } catch (_: Exception) {
            }
        }
        sessionId = ""
        ringing = false
    }

    override fun onOpen() {
        runOnUiThread { beginRequest() }
    }

    override fun onMessage(message: JSONObject) {
        runOnUiThread { handle(message) }
    }

    override fun onClosed(reason: String) {
        runOnUiThread {
            allowAutoStart = false
            stopRing("signaling_closed")
            status.text = "Signaling dropped. The ring request stopped and was not restored."
        }
    }

    override fun onFailure(error: String) {
        runOnUiThread {
            allowAutoStart = false
            stopRing("signaling_failed")
            status.text = error
        }
    }

    private fun handle(message: JSONObject) {
        val body = message.optJSONObject("body") ?: JSONObject()
        if (body.optString("sessionId").isNotEmpty() && sessionId.isNotEmpty() && body.optString("sessionId") != sessionId) {
            return
        }
        when (message.optString("type")) {
            "hello_ok" -> if (allowAutoStart) beginRequest()
            "session_consent" -> {
                val target = peer ?: return
                if (message.optString("from") != target.deviceId || !Protocol.verifyEnvelope(message, target.publicKey)) {
                    status.text = "Dropped a ring reply with a bad signature."
                    stopRing("bad_consent")
                    return
                }
                when (body.optString("decision")) {
                    "deny" -> {
                        ringing = false
                        sessionId = ""
                        status.text = "${target.name} denied the ring. No session started."
                        app.log("${target.name} denied the ring.")
                    }
                    "allow" -> {
                        ringing = true
                        status.text = "${target.name} allowed the ring. Stop here, or Stop on that phone."
                        app.log("${target.name} allowed the ring.")
                    }
                }
            }
            "session_end" -> {
                ringing = false
                sessionId = ""
                status.text = "Ring stopped: ${body.optString("reason")}"
            }
            "error" -> status.text = body.optString("message")
        }
    }

    companion object {
        const val EXTRA_DEVICE_ID = "deviceId"
    }
}
