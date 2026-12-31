package app.finedesk.client

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.IceCandidate

data class PendingHostSession(
    val sessionId: String,
    val peerId: String,
    val peerName: String,
    val publicKey: String,
    val actions: List<String>,
    val control: Boolean,
    val view: Boolean,
    val files: Boolean,
    val clipboard: Boolean,
    val ring: Boolean,
)

class PhoneHostController(private val app: FineDeskApp) : SignalingClient.Listener {
    private val main = Handler(Looper.getMainLooper())
    var pending: PendingHostSession? = null
        private set
    var sessionActive: Boolean = false
        private set
    var controlAllowed: Boolean = false
        private set
    var viewAllowed: Boolean = false
        private set
    var filesAllowed: Boolean = false
        private set
    var clipboardAllowed: Boolean = false
        private set
    var captureReady: Boolean = false
        private set
    var ringActive: Boolean = false
        private set
    var activePeerName: String = ""
        private set
    private var activePeerId: String = ""
    private var activePublicKey: String = ""
    private var sessionId: String = ""
    private var queuedOffer: String? = null
    private val queuedIce = mutableListOf<IceCandidate>()

    fun start() {
        app.signaling.addListener(this)
    }

    fun isAccessibilityEnabled(context: Context): Boolean {
        if (FineDeskAccessibilityService.isEnabled()) return true
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
        return enabled?.contains("${context.packageName}/${FineDeskAccessibilityService::class.java.name}") == true
    }

    fun openAccessibilitySettings(context: Context) {
        context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun allow() {
        val request = pending ?: return
        if (request.control && !isAccessibilityEnabled(app)) {
            app.log("Turn on FineDesk input before allowing control.")
            showConsent()
            return
        }
        pending = null
        sessionId = request.sessionId
        activePeerId = request.peerId
        activePublicKey = request.publicKey
        activePeerName = request.peerName
        controlAllowed = request.control
        viewAllowed = request.view
        filesAllowed = request.files
        clipboardAllowed = request.clipboard
        sessionActive = true
        captureReady = false
        ringActive = request.ring
        app.signaling.send(
            "session_consent",
            request.peerId,
            JSONObject().put("sessionId", request.sessionId).put("decision", "allow"),
        )
        if (request.ring) {
            app.log("Allowed a ring from ${request.peerName}.")
            RingService.start(app, request.peerName)
            return
        }
        if (request.view) {
            app.log("Allowed ${request.peerName}. Showing the Android screen-share prompt.")
            app.startActivity(CapturePermissionActivity.intent(app))
        } else {
            app.log("Allowed files or clipboard for ${request.peerName}.")
            app.startForegroundService(Intent(app, DataSessionService::class.java))
        }
    }

    fun deny() {
        val request = pending ?: return
        pending = null
        sessionActive = false
        ringActive = false
        captureReady = false
        controlAllowed = false
        app.signaling.send(
            "session_consent",
            request.peerId,
            JSONObject().put("sessionId", request.sessionId).put("decision", "deny"),
        )
        app.log(
            if (request.ring) {
                "Denied a ring from ${request.peerName}. No ring started."
            } else {
                "Denied a session from ${request.peerName}. No capture or transfer started."
            },
        )
        ConsentActivity.finishIfOpen()
        RingActivity.finishIfOpen()
    }

    fun onCaptureGranted(resultCode: Int, data: Intent) {
        if (!sessionActive) return
        val intent = Intent(app, CaptureService::class.java)
            .putExtra(CaptureService.EXTRA_RESULT_CODE, resultCode)
            .putExtra(CaptureService.EXTRA_RESULT_DATA, data)
        app.startForegroundService(intent)
    }

    fun onCaptureDenied() {
        app.log("The Android screen-share prompt was declined.")
        stop("capture_denied")
    }

    fun onCaptureStarted() {
        captureReady = true
        app.startActivity(Intent(app, HostSessionActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        flushQueued()
    }

    fun onDataSessionStarted() {
        captureReady = true
        app.startActivity(Intent(app, HostSessionActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        flushQueued()
    }

    fun sendAnswer(sdp: String) {
        if (!sessionActive || activePeerId.isEmpty()) return
        app.signaling.send(
            "session_answer",
            activePeerId,
            JSONObject()
                .put("sessionId", sessionId)
                .put("sdp", sdp)
                .put("sdpSig", Protocol.signSdp(app.identity, sdp)),
        )
    }

    fun sendIce(candidate: IceCandidate) {
        if (!sessionActive || activePeerId.isEmpty()) return
        app.signaling.send(
            "ice",
            activePeerId,
            JSONObject()
                .put("sessionId", sessionId)
                .put("candidate", candidate.sdp)
                .put("sdpMid", candidate.sdpMid)
                .put("sdpMLineIndex", candidate.sdpMLineIndex),
        )
    }

    fun stop(reason: String) {
        val peerId = activePeerId
        val currentSession = sessionId
        val notify = sessionActive && peerId.isNotEmpty() && currentSession.isNotEmpty()
        val wasRing = ringActive
        pending = null
        sessionActive = false
        controlAllowed = false
        viewAllowed = false
        filesAllowed = false
        clipboardAllowed = false
        captureReady = false
        ringActive = false
        sessionId = ""
        activePeerId = ""
        activePublicKey = ""
        activePeerName = ""
        queuedOffer = null
        queuedIce.clear()
        try {
            app.stopService(Intent(app, CaptureService::class.java))
        } catch (_: Exception) {
        }
        try {
            app.stopService(Intent(app, DataSessionService::class.java))
        } catch (_: Exception) {
        }
        RingService.stop(app)
        if (notify) {
            try {
                app.signaling.send(
                    "session_end",
                    peerId,
                    JSONObject().put("sessionId", currentSession).put("reason", reason),
                )
            } catch (_: Exception) {
            }
        }
        app.log(
            when {
                wasRing -> "Stopped ringing this phone."
                else -> "Stopped the session on this phone."
            },
        )
        ConsentActivity.finishIfOpen()
        RingActivity.finishIfOpen()
    }

    override fun onOpen() {}

    override fun onMessage(message: JSONObject) {
        main.post { handle(message) }
    }

    override fun onClosed(reason: String) {
        main.post {
            if (sessionActive || pending != null) {
                stop("signaling_closed")
                app.log("Signaling dropped. The session stopped. Control is not restored on reconnect.")
            }
        }
    }

    override fun onFailure(error: String) {
        main.post {
            if (sessionActive || pending != null) {
                stop("signaling_failed")
                app.log("Signaling failed. The session stopped. Control is not restored on reconnect.")
            }
        }
    }

    private fun handle(message: JSONObject) {
        val type = message.optString("type")
        val from = message.optString("from")
        val body = message.optJSONObject("body") ?: JSONObject()
        when (type) {
            "session_request" -> onSessionRequest(message, from, body)
            "session_offer" -> onOffer(message, from, body)
            "ice" -> onIce(from, body)
            "session_end" -> {
                if (body.optString("sessionId") == sessionId || pending?.sessionId == body.optString("sessionId")) {
                    pending = null
                    stop("remote_stop")
                }
            }
            "unpaired" -> stop("unpaired")
        }
    }

    private fun onSessionRequest(message: JSONObject, from: String, body: JSONObject) {
        val peer = app.trust.find(from) ?: return
        if (!Protocol.verifyEnvelope(message, peer.publicKey)) {
            app.log("Dropped a session request with a bad signature.")
            return
        }
        val actions = Protocol.normalizeSessionActions(body.optJSONArray("actions") ?: JSONArray())
        if (actions == null) {
            app.signaling.send(
                "session_end",
                from,
                JSONObject().put("sessionId", body.optString("sessionId")).put("reason", "unsupported_action"),
            )
            return
        }
        if (sessionActive || pending != null) {
            app.signaling.send(
                "session_end",
                from,
                JSONObject().put("sessionId", body.optString("sessionId")).put("reason", "busy"),
            )
            return
        }
        pending = PendingHostSession(
            sessionId = body.getString("sessionId"),
            peerId = from,
            peerName = peer.name,
            publicKey = peer.publicKey,
            actions = actions,
            control = Protocol.sessionHasControl(actions),
            view = Protocol.sessionHasView(actions),
            files = Protocol.sessionAllowsFiles(actions),
            clipboard = Protocol.sessionAllowsClipboard(actions),
            ring = Protocol.sessionIsRing(actions),
        )
        app.log(
            if (pending!!.ring) {
                "${peer.name} asked to ring this phone."
            } else {
                "${peer.name} asked to start a session on this phone."
            },
        )
        showConsent()
    }

    private fun onOffer(message: JSONObject, from: String, body: JSONObject) {
        if (ringActive || pending?.ring == true) {
            if (from == activePeerId || from == pending?.peerId) {
                app.log("Ignored a screen offer during a ring session.")
                stop("unexpected_media")
            }
            return
        }
        if (!sessionActive || from != activePeerId || body.optString("sessionId") != sessionId) return
        if (!Protocol.verifyEnvelope(message, activePublicKey) ||
            !Protocol.verifySdp(activePublicKey, body.getString("sdp"), body.getString("sdpSig"))
        ) {
            app.log("Rejected a phone-session offer with a bad signature.")
            stop("bad_sdp")
            return
        }
        val sdp = body.getString("sdp")
        if (!captureReady || !rtcReady()) {
            queuedOffer = sdp
            return
        }
        deliverOffer(sdp)
    }

    private fun onIce(from: String, body: JSONObject) {
        if (ringActive || pending?.ring == true) return
        if (!sessionActive || from != activePeerId || body.optString("sessionId") != sessionId) return
        val candidate = IceCandidate(body.optString("sdpMid"), body.optInt("sdpMLineIndex"), body.getString("candidate"))
        if (!captureReady || !rtcReady()) {
            queuedIce.add(candidate)
            return
        }
        deliverIce(candidate)
    }

    private fun rtcReady(): Boolean {
        return if (viewAllowed) CaptureService.instance != null else DataSessionService.instance != null
    }

    private fun deliverOffer(sdp: String) {
        if (viewAllowed) {
            CaptureService.instance?.handleOffer(sdp)
        } else {
            DataSessionService.instance?.handleOffer(sdp)
        }
    }

    private fun deliverIce(candidate: IceCandidate) {
        if (viewAllowed) {
            CaptureService.instance?.addIce(candidate)
        } else {
            DataSessionService.instance?.addIce(candidate)
        }
    }

    private fun flushQueued() {
        queuedOffer?.let {
            queuedOffer = null
            deliverOffer(it)
        }
        queuedIce.forEach { deliverIce(it) }
        queuedIce.clear()
    }

    private fun showConsent() {
        app.startActivity(Intent(app, ConsentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
