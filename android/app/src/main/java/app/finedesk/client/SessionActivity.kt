package app.finedesk.client

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import org.webrtc.VideoTrack
import java.util.UUID
import kotlin.math.abs

class SessionActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private lateinit var renderer: SurfaceViewRenderer
    private lateinit var status: TextView
    private lateinit var controlHint: TextView
    private lateinit var keyRow: LinearLayout
    private lateinit var phoneNavRow: LinearLayout
    private lateinit var typeRow: LinearLayout
    private lateinit var typeBox: EditText
    private var wantControl = true
    private var phoneHost = false
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var inputChannel: DataChannel? = null
    private var sessionId: String = ""
    private var host: TrustedPeer? = null
    private val pendingIce = mutableListOf<IceCandidate>()
    private var remoteSet = false
    private var videoWidth = 0
    private var videoHeight = 0
    private var controlReady = false
    private var allowAutoStart = true
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pointerDown = false
    private var longPressFired = false
    private var downX = 0f
    private var downY = 0f
    private var lastNormX = 0.5f
    private var lastNormY = 0.5f
    private var scrollY = 0f
    private val sizeSink = VideoSink { frame: VideoFrame ->
        videoWidth = frame.rotatedWidth
        videoHeight = frame.rotatedHeight
    }
    private val longPress = Runnable {
        if (!pointerDown || longPressFired || phoneHost) return@Runnable
        longPressFired = true
        sendPointer("up", lastNormX, lastNormY, "left")
        sendPointer("down", lastNormX, lastNormY, "right")
        sendPointer("up", lastNormX, lastNormY, "right")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_session)
        renderer = findViewById(R.id.remoteView)
        status = findViewById(R.id.sessionStatus)
        controlHint = findViewById(R.id.controlHint)
        keyRow = findViewById(R.id.keyRow)
        phoneNavRow = findViewById(R.id.phoneNavRow)
        typeRow = findViewById(R.id.typeRow)
        typeBox = findViewById(R.id.typeBox)
        wantControl = intent.getBooleanExtra(EXTRA_CONTROL, true)
        findViewById<Button>(R.id.stopButton).setOnClickListener { stopSession("viewer_stop") }
        findViewById<Button>(R.id.keyEsc).setOnClickListener { sendEditKey("Escape") }
        findViewById<Button>(R.id.keyTab).setOnClickListener { sendEditKey("Tab") }
        findViewById<Button>(R.id.keyBackspace).setOnClickListener { sendEditKey("Backspace") }
        findViewById<Button>(R.id.keyEnter).setOnClickListener { sendEditKey("Enter") }
        findViewById<Button>(R.id.navBack).setOnClickListener { RemoteInput.send(inputChannel, RemoteInput.phoneNav("Back")) }
        findViewById<Button>(R.id.navHome).setOnClickListener { RemoteInput.send(inputChannel, RemoteInput.phoneNav("Home")) }
        findViewById<Button>(R.id.navRecents).setOnClickListener { RemoteInput.send(inputChannel, RemoteInput.phoneNav("Recents")) }
        findViewById<Button>(R.id.sendText).setOnClickListener { sendTypedText() }
        typeBox.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEND) {
                sendTypedText()
                true
            } else {
                false
            }
        }
        renderer.setOnTouchListener { _, event -> handlePointer(event) }
        val deviceId = intent.getStringExtra(EXTRA_DEVICE_ID)
        host = if (deviceId.isNullOrBlank()) app.trust.peers().firstOrNull() else app.trust.find(deviceId)
        if (host == null) {
            status.text = "No paired device."
            return
        }
        phoneHost = host!!.isAndroidHost
        app.signaling.addListener(this)
        if (app.signaling.isConnectedTo(host!!.signalingUrl, host!!.certPin)) {
            beginRequest()
        } else {
            app.signaling.connect(host!!.signalingUrl, host!!.certPin)
        }
    }

    override fun onDestroy() {
        stopSession("viewer_closed")
        app.signaling.removeListener(this)
        renderer.release()
        factory?.dispose()
        egl?.release()
        super.onDestroy()
    }

    private fun beginRequest() {
        val peerHost = host ?: return
        if (sessionId.isNotEmpty()) return
        sessionId = UUID.randomUUID().toString()
        val actions = org.json.JSONArray().put("view_screen")
        if (wantControl) {
            actions.put(if (phoneHost) "control" else "control_input")
        }
        val body = JSONObject()
            .put("sessionId", sessionId)
            .put("actions", actions)
        app.signaling.send("session_request", peerHost.deviceId, body)
        status.text = "Waiting for ${peerHost.name} to Allow or Deny."
        app.log(if (wantControl) "Asked ${peerHost.name} to view and control." else "Asked ${peerHost.name} to share the screen.")
    }

    private fun createAndSendOffer() {
        ensureFactory()
        peer = factory!!.createPeerConnection(app.rtcConfig(), observer())
        peer!!.addTransceiver(
            org.webrtc.MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY),
        )
        if (wantControl) {
            inputChannel = peer!!.createDataChannel(RemoteInput.CHANNEL, DataChannel.Init())
            inputChannel?.registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) {}
                override fun onStateChange() {
                    runOnUiThread { refreshControlUi() }
                }
                override fun onMessage(buffer: DataChannel.Buffer?) {}
            })
        }
        peer!!.createOffer(object : SimpleSdp() {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc == null) return
                peer!!.setLocalDescription(SimpleSdp(), desc)
                val body = JSONObject()
                    .put("sessionId", sessionId)
                    .put("sdp", desc.description)
                    .put("sdpSig", Protocol.signSdp(app.identity, desc.description))
                app.signaling.send("session_offer", host!!.deviceId, body)
                status.text = "Offer sent. Waiting for the remote screen."
            }
        }, MediaConstraints())
    }

    private fun observer(): PeerConnection.Observer {
        return object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                runOnUiThread {
                    if (state == PeerConnection.IceConnectionState.FAILED) {
                        status.text = IceConfig.FAIL_MESSAGE
                        stopSession("ice_failed")
                    } else {
                        status.text = "ICE ${state?.name ?: ""}"
                    }
                }
            }
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate == null || host == null) return
                app.signaling.send(
                    "ice",
                    host!!.deviceId,
                    JSONObject()
                        .put("sessionId", sessionId)
                        .put("candidate", candidate.sdp)
                        .put("sdpMid", candidate.sdpMid)
                        .put("sdpMLineIndex", candidate.sdpMLineIndex),
                )
            }
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {
                val track = stream?.videoTracks?.firstOrNull() ?: return
                runOnUiThread { attachTrack(track) }
            }
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {
                val track = receiver?.track() as? VideoTrack ?: return
                runOnUiThread { attachTrack(track) }
            }
        }
    }

    private fun attachTrack(track: VideoTrack) {
        track.addSink(renderer)
        track.addSink(sizeSink)
        status.text = "Viewing ${host?.name}."
        refreshControlUi()
    }

    private fun ensureFactory() {
        if (factory != null) return
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(this).createInitializationOptions(),
        )
        egl = EglBase.create()
        renderer.init(egl!!.eglBaseContext, null)
        factory = PeerConnectionFactory.builder()
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl!!.eglBaseContext))
            .createPeerConnectionFactory()
    }

    private fun refreshControlUi() {
        val open = inputChannel?.state() == DataChannel.State.OPEN
        controlReady = wantControl && open && sessionId.isNotEmpty()
        val visibility = if (controlReady) android.view.View.VISIBLE else android.view.View.GONE
        controlHint.visibility = visibility
        typeRow.visibility = visibility
        keyRow.visibility = visibility
        phoneNavRow.visibility = if (controlReady && phoneHost) android.view.View.VISIBLE else android.view.View.GONE
        controlHint.text = if (phoneHost) getString(R.string.phone_control_hint) else getString(R.string.control_hint)
        typeBox.hint = if (phoneHost) getString(R.string.type_on_phone) else getString(R.string.type_on_pc)
        if (controlReady) {
            status.text = "Viewing and controlling ${host?.name}."
        }
    }

    private fun mappedPoint(event: MotionEvent): Pair<Float, Float>? {
        return RemoteInput.mapToVideo(
            event.x,
            event.y,
            renderer.width,
            renderer.height,
            videoWidth,
            videoHeight,
        )
    }

    private fun handlePointer(event: MotionEvent): Boolean {
        if (!controlReady) {
            return false
        }
        if (!phoneHost && event.pointerCount >= 2) {
            mainHandler.removeCallbacks(longPress)
            pointerDown = false
            val mapped = mappedPoint(event) ?: Pair(lastNormX, lastNormY)
            lastNormX = mapped.first
            lastNormY = mapped.second
            when (event.actionMasked) {
                MotionEvent.ACTION_POINTER_DOWN -> scrollY = event.y
                MotionEvent.ACTION_MOVE -> {
                    val dy = event.y - scrollY
                    if (abs(dy) > 24f) {
                        RemoteInput.send(inputChannel, RemoteInput.wheel(lastNormX, lastNormY, 0f, if (dy > 0) -1f else 1f))
                        scrollY = event.y
                    }
                }
            }
            return true
        }
        val mapped = mappedPoint(event) ?: return true
        lastNormX = mapped.first
        lastNormY = mapped.second
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                pointerDown = true
                longPressFired = false
                downX = event.x
                downY = event.y
                sendPointer("down", lastNormX, lastNormY, "left")
                if (!phoneHost) {
                    mainHandler.postDelayed(longPress, 500)
                }
            }
            MotionEvent.ACTION_MOVE -> {
                if (abs(event.x - downX) > 18f || abs(event.y - downY) > 18f) {
                    mainHandler.removeCallbacks(longPress)
                }
                if (!longPressFired) {
                    sendPointer("move", lastNormX, lastNormY, "left")
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                mainHandler.removeCallbacks(longPress)
                if (!longPressFired) {
                    sendPointer("up", lastNormX, lastNormY, "left")
                }
                pointerDown = false
            }
        }
        return true
    }

    private fun sendPointer(action: String, x: Float, y: Float, button: String) {
        if (phoneHost) {
            RemoteInput.send(inputChannel, RemoteInput.phonePointer(action, x, y))
        } else {
            RemoteInput.send(inputChannel, RemoteInput.pointer(action, x, y, button))
        }
    }

    private fun sendEditKey(key: String) {
        if (phoneHost) {
            if (key == "Escape") {
                RemoteInput.send(inputChannel, RemoteInput.phoneNav("Back"))
            } else if (key == "Tab" || key == "Backspace" || key == "Enter") {
                RemoteInput.send(inputChannel, RemoteInput.phoneKey(key))
            }
        } else {
            RemoteInput.tapKey(inputChannel, key)
        }
    }

    private fun sendTypedText() {
        val value = typeBox.text?.toString().orEmpty()
        if (value.isEmpty()) return
        if (RemoteInput.send(inputChannel, RemoteInput.text(value))) {
            typeBox.setText("")
        }
    }

    private fun stopSession(reason: String) {
        mainHandler.removeCallbacks(longPress)
        controlReady = false
        if (sessionId.isNotEmpty() && host != null) {
            try {
                app.signaling.send(
                    "session_end",
                    host!!.deviceId,
                    JSONObject().put("sessionId", sessionId).put("reason", reason),
                )
            } catch (_: Exception) {
            }
        }
        try {
            inputChannel?.close()
        } catch (_: Exception) {
        }
        inputChannel = null
        peer?.close()
        peer = null
        sessionId = ""
        app.log("Stopped the screen session.")
    }

    override fun onOpen() {}

    override fun onMessage(message: JSONObject) {
        runOnUiThread { handle(message) }
    }

    private fun handle(message: JSONObject) {
        val body = message.optJSONObject("body") ?: JSONObject()
        when (message.optString("type")) {
            "hello_ok" -> if (allowAutoStart) beginRequest()
            "session_consent" -> {
                if (body.optString("decision") == "deny") {
                    status.text = "${host?.name ?: "The other device"} denied this session."
                    app.log("The host denied screen view.")
                } else if (body.optString("decision") == "allow") {
                    status.text = "The host allowed the session. Starting screen view."
                    createAndSendOffer()
                }
            }
            "session_answer" -> {
                val peerHost = host ?: return
                if (!Protocol.verifyEnvelope(message, peerHost.publicKey) ||
                    !Protocol.verifySdp(peerHost.publicKey, body.getString("sdp"), body.getString("sdpSig"))
                ) {
                    status.text = "Rejected a screen answer with a bad signature."
                    stopSession("bad_sdp")
                    return
                }
                peer?.setRemoteDescription(object : SimpleSdp() {
                    override fun onSetSuccess() {
                        remoteSet = true
                        pendingIce.forEach { peer?.addIceCandidate(it) }
                        pendingIce.clear()
                    }
                }, SessionDescription(SessionDescription.Type.ANSWER, body.getString("sdp")))
            }
            "ice" -> {
                val candidate = IceCandidate(body.optString("sdpMid"), body.optInt("sdpMLineIndex"), body.getString("candidate"))
                if (remoteSet) peer?.addIceCandidate(candidate) else pendingIce.add(candidate)
            }
            "session_end" -> {
                status.text = "Session stopped: ${body.optString("reason")}"
                controlReady = false
                try {
                    inputChannel?.close()
                } catch (_: Exception) {
                }
                inputChannel = null
                peer?.close()
                peer = null
                sessionId = ""
                refreshControlUi()
            }
            "error" -> status.text = body.optString("message")
        }
    }

    override fun onClosed(reason: String) {
        runOnUiThread {
            allowAutoStart = false
            stopSession("signaling_closed")
            status.text = "Signaling dropped. The session stopped. Control is not restored on reconnect."
        }
    }

    override fun onFailure(error: String) {
        runOnUiThread {
            allowAutoStart = false
            stopSession("signaling_failed")
            status.text = error
        }
    }

    companion object {
        const val EXTRA_DEVICE_ID = "deviceId"
        const val EXTRA_CONTROL = "control"
    }
}

private open class SimpleSdp : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
