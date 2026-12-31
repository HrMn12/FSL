package app.finedesk.client

import android.os.Bundle
import android.widget.Button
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
import org.webrtc.VideoTrack
import java.util.UUID

class SessionActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private lateinit var renderer: SurfaceViewRenderer
    private lateinit var status: TextView
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var sessionId: String = ""
    private var host: TrustedPeer? = null
    private val pendingIce = mutableListOf<IceCandidate>()
    private var remoteSet = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_session)
        renderer = findViewById(R.id.remoteView)
        status = findViewById(R.id.sessionStatus)
        findViewById<Button>(R.id.stopButton).setOnClickListener { stopSession("viewer_stop") }
        host = app.trust.peers().firstOrNull()
        if (host == null) {
            status.text = "No paired PC."
            return
        }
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
        val body = JSONObject()
            .put("sessionId", sessionId)
            .put("actions", org.json.JSONArray().put("view_screen"))
        app.signaling.send("session_request", peerHost.deviceId, body)
        status.text = "Waiting for ${peerHost.name} to Allow or Deny."
        app.log("Asked ${peerHost.name} to view the screen.")
    }

    private fun createAndSendOffer() {
        ensureFactory()
        val rtcConfig = PeerConnection.RTCConfiguration(emptyList())
        peer = factory!!.createPeerConnection(rtcConfig, observer())
        peer!!.addTransceiver(
            org.webrtc.MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY),
        )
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
                runOnUiThread {
                    track.addSink(renderer)
                    status.text = "Viewing ${host?.name}."
                }
            }
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {
                val track = receiver?.track() as? VideoTrack ?: return
                runOnUiThread {
                    track.addSink(renderer)
                    status.text = "Viewing ${host?.name}."
                }
            }
        }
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

    private fun stopSession(reason: String) {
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
                peer?.close()
                peer = null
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
