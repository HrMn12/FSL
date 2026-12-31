package app.finedesk.client

import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONObject

class PairActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private var invite: JSONObject? = null
    private var signalingUrl: String = ""
    private var certPin: String = ""
    private var pairPin: String = ""
    private var hostId: String = ""
    private var hostPublicKey: String = ""
    private var hostName: String = ""
    private var hostFingerprint: String = ""
    private var hostPlatform: String = "unknown"
    private var proofOk = false

    private val scanner = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents ?: return@registerForActivityResult
        try {
            applyInvite(Protocol.parseInvite(text))
        } catch (error: Exception) {
            status("Could not read that invitation: ${error.message}")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_pair)
        app.signaling.addListener(this)
        findViewById<Button>(R.id.scanButton).setOnClickListener {
            scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the FineDesk invitation"))
        }
        findViewById<Button>(R.id.startPairButton).setOnClickListener { startPair() }
        findViewById<Button>(R.id.confirmPairButton).setOnClickListener { confirmPair() }
        findViewById<Button>(R.id.rejectPairButton).setOnClickListener { rejectPair() }
    }

    override fun onDestroy() {
        app.signaling.removeListener(this)
        super.onDestroy()
    }

    private fun applyInvite(obj: JSONObject) {
        invite = obj
        signalingUrl = obj.getString("signaling")
        certPin = obj.getString("certPin")
        findViewById<EditText>(R.id.codeInput).setText(obj.getString("code"))
        findViewById<EditText>(R.id.pinHint).setText(certPin)
        val hostPort = signalingUrl.removePrefix("wss://").substringBefore("/")
        findViewById<EditText>(R.id.addressInput).setText(hostPort.substringBefore(":"))
        status("Invitation loaded. Enter the pairing PIN shown on the inviting device.")
    }

    private fun startPair() {
        pairPin = findViewById<EditText>(R.id.pairPinInput).text.toString().trim()
        if (pairPin.length < 6) {
            status("Enter the pairing PIN from the inviting device.")
            return
        }
        if (invite == null) {
            val address = findViewById<EditText>(R.id.addressInput).text.toString().trim()
            certPin = findViewById<EditText>(R.id.pinHint).text.toString().trim()
            val code = findViewById<EditText>(R.id.codeInput).text.toString().trim().uppercase()
            if (address.isEmpty() || certPin.isEmpty() || code.isEmpty()) {
                status("Enter the signaling address, certificate pin, and short code, or scan the QR code.")
                return
            }
            signalingUrl = "wss://$address:${Protocol.DEFAULT_PORT}/signal"
            invite = JSONObject().put("code", code)
        }
        status("Connecting with TLS…")
        app.rememberSignaling(signalingUrl, certPin)
        app.signaling.connect(signalingUrl, certPin)
    }

    private fun confirmPair() {
        val current = invite ?: return
        app.signaling.send("pair_confirm", hostId, JSONObject().put("inviteId", current.getString("inviteId")))
        status("Waiting for the other device to confirm…")
    }

    private fun rejectPair() {
        val current = invite
        if (current != null && hostId.isNotEmpty() && current.has("inviteId")) {
            app.signaling.send(
                "pair_reject",
                hostId,
                JSONObject().put("inviteId", current.getString("inviteId")).put("reason", "rejected"),
            )
        }
        finish()
    }

    private fun status(text: String) {
        findViewById<TextView>(R.id.pairStatus).text = text
    }

    override fun onOpen() {}

    override fun onMessage(message: JSONObject) {
        runOnUiThread { handle(message) }
    }

    private fun handle(message: JSONObject) {
        val body = message.optJSONObject("body") ?: JSONObject()
        when (message.optString("type")) {
            "hello_ok" -> {
                val code = invite?.optString("code").orEmpty()
                app.signaling.send("invite_lookup", null, JSONObject().put("code", code))
            }
            "invite_info" -> {
                hostId = body.getString("hostId")
                hostPublicKey = body.getString("hostPublicKey")
                hostName = body.getString("hostName")
                hostFingerprint = body.getString("hostFingerprint")
                hostPlatform = body.optString("hostPlatform", invite?.optString("hostPlatform").orEmpty()).ifBlank { "unknown" }
                invite?.put("inviteId", body.getString("inviteId"))
                app.signaling.send(
                    "pair_request",
                    hostId,
                    JSONObject()
                        .put("inviteId", body.getString("inviteId"))
                        .put("viewerName", app.identity.name)
                        .put("viewerPublicKey", app.identity.publicKey)
                        .put("viewerFingerprint", app.identity.fingerprint),
                )
                status("Asked ${hostName} to pair. Checking the PIN proof next.")
            }
            "pair_proof" -> {
                if (!Protocol.verifyEnvelope(message, hostPublicKey)) {
                    status("Host signature check failed.")
                    return
                }
                val inviteId = invite?.getString("inviteId") ?: return
                val ok = Protocol.verifyPairProof(
                    pairPin,
                    inviteId,
                    "host",
                    hostPublicKey,
                    app.identity.publicKey,
                    body.getString("proof"),
                )
                if (!ok) {
                    app.signaling.send("pair_reject", hostId, JSONObject().put("inviteId", inviteId).put("reason", "pin_mismatch"))
                    status("Pairing PIN did not match.")
                    return
                }
                proofOk = true
                app.signaling.send(
                    "pair_proof",
                    hostId,
                    JSONObject()
                        .put("inviteId", inviteId)
                        .put("role", "viewer")
                        .put("proof", Protocol.pairProof(pairPin, inviteId, "viewer", app.identity.publicKey, hostPublicKey)),
                )
                findViewById<TextView>(R.id.peerFingerprint).text = "$hostName\n$hostFingerprint"
                findViewById<Button>(R.id.confirmPairButton).isEnabled = true
                status("PIN matched. Confirm this fingerprint only if it matches the other device.")
            }
            "pair_complete" -> {
                app.trust.upsert(
                    TrustedPeer(
                        deviceId = hostId,
                        name = hostName.ifBlank { body.optString("hostName") },
                        publicKey = hostPublicKey.ifBlank { body.optString("hostPublicKey") },
                        fingerprint = hostFingerprint.ifBlank { body.optString("hostFingerprint") },
                        signalingUrl = signalingUrl,
                        certPin = certPin,
                        platform = hostPlatform.ifBlank { body.optString("hostPlatform", "unknown") },
                    ),
                )
                app.rememberSignaling(signalingUrl, certPin)
                app.log("Paired with $hostName.")
                startForegroundService(Intent(this, SignalingService::class.java))
                finish()
            }
            "pair_reject" -> status("Pairing was rejected: ${body.optString("reason")}")
            "error" -> status(body.optString("message"))
        }
    }

    override fun onClosed(reason: String) {
        runOnUiThread { status("Signaling closed.") }
    }

    override fun onFailure(error: String) {
        runOnUiThread { status(error) }
    }
}
