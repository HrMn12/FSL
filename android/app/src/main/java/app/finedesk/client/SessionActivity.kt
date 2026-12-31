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
    private lateinit var typeRow: LinearLayout
    private lateinit var typeBox: EditText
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
        if (!pointerDown || longPressFired) return@Runnable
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
        typeRow = findViewById(R.id.typeRow)
        typeBox = findViewById(R.id.typeBox)
        findViewById<Button>(R.id.stopButton).setOnClickListener { stopSession("viewer_stop") }
        findViewById<Button>(R.id.keyEsc).setOnClickListener { RemoteInput.tapKey(inputChannel, "Escape") }
        findViewById<Button>(R.id.keyTab).setOnClickListener { RemoteInput.tapKey(inputChannel, "Tab") }
        findViewById<Button>(R.id.keyBackspace).setOnClickListener { RemoteInput.tapKey(inputChannel, "Backspace") }
        findViewById<Button>(R.id.keyEnter).setOnClickListener { RemoteInput.tapKey(inputChannel, "Enter") }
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
        host = app.trust.peers().firstOrNull()
        if (host == null) {
            status.text = "No paired PC."
            return
        }
        app.signaling.addListener(this)
        app.signaling.connect(host!!.signalingUrl, host!!.certPin)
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
        sessionId = UUID.randomUUID().toString()
        val body = JSONObject()
            .put("sessionId", sessionId)
            .put("actions", org.json.JSONArray().put("view_screen").put("control_input"))
        app.signaling.send("session_request", peerHost.deviceId, body)
        status.text = "Waiting for ${peerHost.name} to Allow or Deny."
        app.log("Asked ${peerHost.name} to view and control the PC.")
    }

    private fun createAndSendOffer() {
        ensureFactory()
        val rtcConfig = PeerConnection.RTCConfiguration(emptyList())
        peer = factory!!.createPeerConnection(rtcConfig, observer())
        peer!!.addTransceiver(
            org.webrtc.MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY),
        )
        inputChannel = peer!!.createDataChannel(RemoteInput.CHANNEL, DataChannel.Init())
        inputChannel?.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}
            override fun onStateChange() {
                runOnUiThread { refreshControlUi() }
            }
            override fun onMessage(buffer: DataChannel.Buffer?) {}
        })
        peer!!.createOffer(object : SimpleSdp() {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc == null) return
                peer!!.setLocalDescription(SimpleSdp(), desc)
                val body = JSONObject()
                    .put("sessionId", sessionId)
                    .put("sdp", desc.description)
                    .put("sdpSig", Protocol.signSdp(app.identity, desc.description))
                app.signaling.send("session_offer", host!!.deviceId, body)
                status.text = "Offer sent. Waiting for the PC screen."
            }
        }, MediaConstraints())
    }

    private fun observer(): PeerConnection.Observer {
        return object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                runOnUiThread { status.text = "ICE ${state?.name ?: ""}" }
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
        controlReady = open && sessionId.isNotEmpty()
        val visibility = if (controlReady) android.view.View.VISIBLE else android.view.View.GONE
        controlHint.visibility = visibility
        keyRow.visibility = visibility
        typeRow.visibility = visibility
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
        if (event.pointerCount >= 2) {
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
                mainHandler.postDelayed(longPress, 500)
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
        RemoteInput.send(inputChannel, RemoteInput.pointer(action, x, y, button))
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
            "hello_ok" -> beginRequest()
            "session_consent" -> {
                if (body.optString("decision") == "deny") {
                    status.text = "The PC denied this session."
                    app.log("PC denied screen view.")
                } else if (body.optString("decision") == "allow") {
                    status.text = "PC allowed the session. Starting screen view."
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
        runOnUiThread { status.text = "Signaling closed." }
    }

    override fun onFailure(error: String) {
        runOnUiThread { status.text = error }
    }
}

private open class SimpleSdp : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
