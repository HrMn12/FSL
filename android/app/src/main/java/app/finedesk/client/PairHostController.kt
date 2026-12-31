package app.finedesk.client

import android.content.Intent
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

data class PendingHostPair(
    val deviceId: String,
    val name: String,
    val publicKey: String,
    val fingerprint: String,
    var proofOk: Boolean = false,
)

class PairHostController(private val app: FineDeskApp) : SignalingClient.Listener {
    private val main = Handler(Looper.getMainLooper())
    var pendingInviteId: String = ""
        private set
    var pendingCode: String = ""
        private set
    var pendingPin: String = ""
        private set
    var inviteUri: String = ""
        private set
    var signalingUrl: String = ""
        private set
    var certPin: String = ""
        private set
    var pendingPair: PendingHostPair? = null
        private set
    var status: String = ""
        private set
    var listener: (() -> Unit)? = null

    fun start() {
        app.signaling.addListener(this)
    }

    fun beginInvite(url: String, pin: String, pairPin: String) {
        if (pairPin.length < 6) {
            status = "Choose a pairing PIN with at least 6 characters."
            notifyUi()
            return
        }
        signalingUrl = url
        certPin = pin
        pendingPin = pairPin
        pendingInviteId = Protocol.randomId()
        pendingCode = Protocol.randomCode()
        val expiresAt = System.currentTimeMillis() + 10 * 60 * 1000
        val payload = JSONObject()
            .put("v", 1)
            .put("app", "FineDesk")
            .put("code", pendingCode)
            .put("inviteId", pendingInviteId)
            .put("hostId", app.identity.deviceId)
            .put("hostName", app.identity.name)
            .put("hostFingerprint", app.identity.fingerprint)
            .put("hostPlatform", "android")
            .put("signaling", url)
            .put("certPin", pin)
            .put("expiresAt", expiresAt)
        inviteUri = Protocol.inviteUri(payload)
        app.rememberSignaling(url, pin)
        status = "Connecting with TLS…"
        notifyUi()
        app.startForegroundService(Intent(app, SignalingService::class.java))
        if (app.signaling.isConnectedTo(url, pin)) {
            registerInvite(expiresAt)
        } else {
            app.signaling.connect(url, pin)
        }
    }

    fun confirm() {
        val pair = pendingPair ?: return
        if (!pair.proofOk || pendingInviteId.isEmpty()) return
        app.signaling.send("pair_confirm", pair.deviceId, JSONObject().put("inviteId", pendingInviteId))
        status = "Confirmed the fingerprint. Waiting for the other device."
        notifyUi()
    }

    fun reject() {
        val pair = pendingPair
        if (pair != null && pendingInviteId.isNotEmpty()) {
            app.signaling.send(
                "pair_reject",
                pair.deviceId,
                JSONObject().put("inviteId", pendingInviteId).put("reason", "rejected"),
            )
        }
        pendingPair = null
        status = "Pairing rejected on this device."
        notifyUi()
    }

    fun cancelInvite() {
        if (pendingInviteId.isNotEmpty()) {
            try {
                app.signaling.send("invite_cancel", null, JSONObject().put("inviteId", pendingInviteId))
            } catch (_: Exception) {
            }
        }
        pendingInviteId = ""
        pendingCode = ""
        pendingPin = ""
        inviteUri = ""
        pendingPair = null
        status = "Invitation cancelled."
        notifyUi()
    }

    override fun onOpen() {}

    override fun onMessage(message: JSONObject) {
        main.post { handle(message) }
    }

    override fun onClosed(reason: String) {}

    override fun onFailure(error: String) {
        main.post {
            status = error
            notifyUi()
        }
    }

    private fun registerInvite(expiresAt: Long = System.currentTimeMillis() + 10 * 60 * 1000) {
        if (pendingInviteId.isEmpty()) return
        app.signaling.send(
            "invite_register",
            null,
            JSONObject().put("inviteId", pendingInviteId).put("code", pendingCode).put("expiresAt", expiresAt),
        )
    }

    private fun handle(message: JSONObject) {
        val body = message.optJSONObject("body") ?: JSONObject()
        when (message.optString("type")) {
            "hello_ok" -> registerInvite()
            "invite_registered" -> {
                status = "Invitation ready. The other device can scan the QR code or type the short code."
                notifyUi()
            }
            "pair_request" -> onPairRequest(message, body)
            "pair_proof" -> onPairProof(message, body)
            "pair_confirm" -> {
                status = "The other device confirmed the fingerprints."
                notifyUi()
            }
            "pair_reject" -> {
                pendingPair = null
                status = "Pairing was rejected: ${body.optString("reason")}"
                notifyUi()
            }
            "pair_complete" -> onPairComplete(body)
            "error" -> {
                if (pendingInviteId.isNotEmpty()) {
                    status = body.optString("message")
                    notifyUi()
                }
            }
        }
    }

    private fun onPairRequest(message: JSONObject, body: JSONObject) {
        if (pendingInviteId.isEmpty() || body.optString("inviteId") != pendingInviteId) {
            app.signaling.send(
                "pair_reject",
                message.optString("from"),
                JSONObject().put("inviteId", body.optString("inviteId")).put("reason", "no_invite"),
            )
            return
        }
        val publicKey = body.optString("viewerPublicKey")
        if (publicKey.isBlank() || Protocol.deviceIdFromPublicKey(publicKey) != message.optString("from")) {
            app.signaling.send(
                "pair_reject",
                message.optString("from"),
                JSONObject().put("inviteId", pendingInviteId).put("reason", "bad_identity"),
            )
            return
        }
        pendingPair = PendingHostPair(
            deviceId = message.getString("from"),
            name = body.optString("viewerName", "Android device"),
            publicKey = publicKey,
            fingerprint = Protocol.fingerprintFromPublicKey(publicKey),
        )
        app.signaling.send(
            "pair_proof",
            message.getString("from"),
            JSONObject()
                .put("inviteId", pendingInviteId)
                .put("role", "host")
                .put("proof", Protocol.pairProof(pendingPin, pendingInviteId, "host", app.identity.publicKey, publicKey))
                .put("hostPublicKey", app.identity.publicKey)
                .put("hostFingerprint", app.identity.fingerprint)
                .put("hostName", app.identity.name),
        )
        status = "Pairing request from ${pendingPair?.name}."
        app.log("Pairing request from ${pendingPair?.name}.")
        notifyUi()
    }

    private fun onPairProof(message: JSONObject, body: JSONObject) {
        val pair = pendingPair ?: return
        if (!Protocol.verifyEnvelope(message, pair.publicKey)) {
            status = "Peer signature check failed."
            notifyUi()
            return
        }
        val ok = Protocol.verifyPairProof(
            pendingPin,
            pendingInviteId,
            "viewer",
            pair.publicKey,
            app.identity.publicKey,
            body.optString("proof"),
        )
        if (!ok) {
            app.signaling.send(
                "pair_reject",
                pair.deviceId,
                JSONObject().put("inviteId", pendingInviteId).put("reason", "pin_mismatch"),
            )
            pendingPair = null
            status = "Pairing PIN did not match."
            notifyUi()
            return
        }
        pair.proofOk = true
        status = "PIN matched. Confirm this fingerprint only if it matches the other device."
        notifyUi()
    }

    private fun onPairComplete(body: JSONObject) {
        val viewerId = body.optString("viewerId")
        if (viewerId.isBlank() || viewerId == app.identity.deviceId) return
        if (pendingPair != null && pendingPair?.deviceId != viewerId && body.optString("hostId") != app.identity.deviceId) {
            return
        }
        if (body.optString("hostId") != app.identity.deviceId) return
        val peer = TrustedPeer(
            deviceId = viewerId,
            name = body.optString("viewerName").ifBlank { pendingPair?.name ?: "Android device" },
            publicKey = body.optString("viewerPublicKey").ifBlank { pendingPair?.publicKey.orEmpty() },
            fingerprint = body.optString("viewerFingerprint").ifBlank { pendingPair?.fingerprint.orEmpty() },
            signalingUrl = signalingUrl.ifBlank { app.lastSignalingUrl },
            certPin = certPin.ifBlank { app.lastCertPin },
            platform = body.optString("viewerPlatform", "android"),
        )
        app.trust.upsert(peer)
        pendingPair = null
        pendingInviteId = ""
        pendingCode = ""
        pendingPin = ""
        inviteUri = ""
        status = "Paired with ${peer.name}."
        app.log("Paired with ${peer.name}.")
        notifyUi()
    }

    private fun notifyUi() {
        listener?.invoke()
    }
}
