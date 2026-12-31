package app.finedesk.client

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.util.UUID

class FilesActivity : AppCompatActivity(), SignalingClient.Listener {
    private val app: FineDeskApp get() = FineDeskApp.instance
    private lateinit var status: TextView
    private lateinit var remotePathView: TextView
    private lateinit var remoteList: LinearLayout
    private lateinit var localList: LinearLayout
    private lateinit var clipPending: TextView
    private var wantFiles = true
    private var wantClipboard = true
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var filesChannel: DataChannel? = null
    private var clipboardChannel: DataChannel? = null
    private var engine: ShareEngine? = null
    private var sessionId: String = ""
    private var host: TrustedPeer? = null
    private val pendingIce = mutableListOf<IceCandidate>()
    private var remoteSet = false
    private var remotePath = ""
    private var allowAutoStart = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_files)
        status = findViewById(R.id.filesStatus)
        remotePathView = findViewById(R.id.remotePath)
        remoteList = findViewById(R.id.remoteList)
        localList = findViewById(R.id.localList)
        clipPending = findViewById(R.id.clipPending)
        wantFiles = intent.getBooleanExtra(EXTRA_FILES, true)
        wantClipboard = intent.getBooleanExtra(EXTRA_CLIPBOARD, true)
        findViewById<TextView>(R.id.folderLabel).text = "Chosen folder: ${app.folder.label()}"
        findViewById<Button>(R.id.filesStop).setOnClickListener { stopSession("viewer_stop") }
        findViewById<Button>(R.id.remoteUp).setOnClickListener { goUp() }
        findViewById<Button>(R.id.remoteRefresh).setOnClickListener { refreshRemote() }
        findViewById<Button>(R.id.clipCopy).setOnClickListener { copyLocal() }
        findViewById<Button>(R.id.clipPaste).setOnClickListener { pasteLocal() }
        val deviceId = intent.getStringExtra(EXTRA_DEVICE_ID)
        host = if (deviceId.isNullOrBlank()) app.trust.peers().firstOrNull() else app.trust.find(deviceId)
        if (host == null) {
            status.text = "No paired device."
            return
        }
        engine = ShareEngine(app.folder, false, false)
        engine?.onListing = { path, entries ->
            runOnUiThread { renderRemote(path, entries) }
        }
        engine?.onClipboardPending = {
            runOnUiThread {
                clipPending.text = "Incoming clipboard text is ready. Choose Paste."
                status.text = "Clipboard text arrived. Paste is required on this phone."
            }
        }
        engine?.onStatus = { line ->
            runOnUiThread {
                status.text = line
                renderLocal()
            }
        }
        renderLocal()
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
        factory?.dispose()
        egl?.release()
        super.onDestroy()
    }

    private fun beginRequest() {
        val peerHost = host ?: return
        if (sessionId.isNotEmpty()) return
        sessionId = UUID.randomUUID().toString()
        val actions = JSONArray()
        if (wantFiles) actions.put("files")
        if (wantClipboard) actions.put("clipboard")
        app.signaling.send(
            "session_request",
            peerHost.deviceId,
            JSONObject().put("sessionId", sessionId).put("actions", actions),
        )
        status.text = "Waiting for ${peerHost.name} to Allow or Deny."
        app.log("Asked ${peerHost.name} for files or clipboard.")
    }

    private fun createAndSendOffer() {
        engine?.setAllowed(wantFiles, wantClipboard)
        ensureFactory()
        peer = factory!!.createPeerConnection(app.rtcConfig(), observer())
        if (wantFiles) {
            filesChannel = peer!!.createDataChannel(ShareEngine.FILES_CHANNEL, DataChannel.Init())
            filesChannel?.registerObserver(channelObserver(true))
        }
        if (wantClipboard) {
            clipboardChannel = peer!!.createDataChannel(ShareEngine.CLIPBOARD_CHANNEL, DataChannel.Init())
            clipboardChannel?.registerObserver(channelObserver(false))
        }
        peer!!.createOffer(object : FilesSdp() {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc == null) return
                peer!!.setLocalDescription(FilesSdp(), desc)
                app.signaling.send(
                    "session_offer",
                    host!!.deviceId,
                    JSONObject()
                        .put("sessionId", sessionId)
                        .put("sdp", desc.description)
                        .put("sdpSig", Protocol.signSdp(app.identity, desc.description)),
                )
                status.text = "Offer sent. Waiting for the files or clipboard channel."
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
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }
    }

    private fun channelObserver(files: Boolean): DataChannel.Observer {
        return object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}
            override fun onStateChange() {
                runOnUiThread {
                    if (files && filesChannel?.state() == DataChannel.State.OPEN) {
                        status.text = "Files channel open."
                        refreshRemote()
                        renderLocal()
                    }
                    if (!files && clipboardChannel?.state() == DataChannel.State.OPEN) {
                        status.text = "Clipboard channel open. Use Copy or Paste."
                    }
                }
            }
            override fun onMessage(buffer: DataChannel.Buffer?) {
                val text = ShareEngine.decode(buffer) ?: return
                runOnUiThread {
                    if (files) engine?.handleFiles(filesChannel, text) else engine?.handleClipboard(clipboardChannel, text)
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
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl!!.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl!!.eglBaseContext))
            .createPeerConnectionFactory()
    }

    private fun refreshRemote() {
        if (!wantFiles) return
        engine?.list(filesChannel, UUID.randomUUID().toString(), remotePath)
    }

    private fun goUp() {
        if (remotePath.isEmpty()) return
        remotePath = remotePath.substringBeforeLast("/", "")
        refreshRemote()
    }

    private fun renderRemote(path: String, entries: List<FolderEntry>) {
        remotePath = path
        remotePathView.text = "/$remotePath"
        remoteList.removeAllViews()
        entries.forEach { entry ->
            val button = Button(this)
            button.text = if (entry.dir) "${entry.name}/" else "${entry.name} (${entry.size} bytes)"
            button.setOnClickListener {
                if (entry.dir) {
                    remotePath = if (remotePath.isEmpty()) entry.name else "$remotePath/${entry.name}"
                    refreshRemote()
                } else {
                    val rel = if (remotePath.isEmpty()) entry.name else "$remotePath/${entry.name}"
                    engine?.pull(filesChannel, UUID.randomUUID().toString(), rel)
                    status.text = "Downloading ${entry.name} into the chosen folder."
                }
            }
            remoteList.addView(button)
        }
    }

    private fun renderLocal() {
        localList.removeAllViews()
        app.folder.localFiles().forEach { entry ->
            val button = Button(this)
            button.text = "Send ${entry.name}"
            button.setOnClickListener {
                engine?.push(filesChannel, UUID.randomUUID().toString(), entry.name, remotePath)
                status.text = "Sending ${entry.name}."
            }
            localList.addView(button)
        }
    }

    private fun copyLocal() {
        val clipboard = getSystemService(ClipboardManager::class.java)
        val text = clipboard.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        if (text.isBlank()) {
            status.text = "The clipboard is empty."
            return
        }
        engine?.copy(clipboardChannel, UUID.randomUUID().toString(), text)
        status.text = "Copied this phone clipboard. The other device still needs Paste."
    }

    private fun pasteLocal() {
        val text = engine?.paste()
        if (text.isNullOrEmpty()) {
            status.text = "Nothing to paste yet."
            return
        }
        val clipboard = getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("FineDesk", text))
        clipPending.text = "Pasted the incoming clipboard text on this phone."
        status.text = "Pasted clipboard text."
    }

    private fun stopSession(reason: String) {
        engine?.setAllowed(false, false)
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
            filesChannel?.close()
        } catch (_: Exception) {
        }
        try {
            clipboardChannel?.close()
        } catch (_: Exception) {
        }
        filesChannel = null
        clipboardChannel = null
        peer?.close()
        peer = null
        sessionId = ""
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
                    engine?.setAllowed(false, false)
                    app.log("The host denied files or clipboard. No transfer started.")
                } else if (body.optString("decision") == "allow") {
                    status.text = "The host allowed the session."
                    createAndSendOffer()
                }
            }
            "session_answer" -> {
                val peerHost = host ?: return
                if (!Protocol.verifyEnvelope(message, peerHost.publicKey) ||
                    !Protocol.verifySdp(peerHost.publicKey, body.getString("sdp"), body.getString("sdpSig"))
                ) {
                    status.text = "Rejected an answer with a bad signature."
                    stopSession("bad_sdp")
                    return
                }
                peer?.setRemoteDescription(object : FilesSdp() {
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
                engine?.setAllowed(false, false)
                stopSession("remote_stop")
            }
            "error" -> status.text = body.optString("message")
        }
    }

    override fun onClosed(reason: String) {
        runOnUiThread {
            allowAutoStart = false
            stopSession("signaling_closed")
            status.text = "Signaling dropped. The files or clipboard session stopped and was not restored."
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
        const val EXTRA_FILES = "files"
        const val EXTRA_CLIPBOARD = "clipboard"
    }
}

private open class FilesSdp : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
