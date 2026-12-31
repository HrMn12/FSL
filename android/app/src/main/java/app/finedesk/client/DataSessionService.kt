package app.finedesk.client

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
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

class DataSessionService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var filesChannel: DataChannel? = null
    private var clipboardChannel: DataChannel? = null
    private var engine: ShareEngine? = null
    private var remoteSet = false
    private val pendingIce = mutableListOf<IceCandidate>()
    private var started = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = FineDeskApp.instance
        val peerName = app.host.activePeerName.ifBlank { "A paired device" }
        val notification = Notifications.dataSession(this, peerName)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Notifications.DATA_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(Notifications.DATA_ID, notification)
        }
        if (started) {
            return START_NOT_STICKY
        }
        started = true
        instance = this
        try {
            startRtc()
            app.host.onDataSessionStarted()
        } catch (_: Exception) {
            app.log("Files or clipboard session failed to start.")
            app.host.stop("data_failed")
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseRtc()
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun handleOffer(sdp: String) {
        main.post {
            val connection = peer ?: createPeer()
            connection.setRemoteDescription(object : DataSdp() {
                override fun onSetSuccess() {
                    remoteSet = true
                    pendingIce.forEach { connection.addIceCandidate(it) }
                    pendingIce.clear()
                    connection.createAnswer(object : DataSdp() {
                        override fun onCreateSuccess(desc: SessionDescription?) {
                            if (desc == null) return
                            connection.setLocalDescription(DataSdp(), desc)
                            FineDeskApp.instance.host.sendAnswer(desc.description)
                        }
                    }, MediaConstraints())
                }
            }, SessionDescription(SessionDescription.Type.OFFER, sdp))
        }
    }

    fun addIce(candidate: IceCandidate) {
        main.post {
            if (remoteSet) peer?.addIceCandidate(candidate) else pendingIce.add(candidate)
        }
    }

    fun copyClipboard(text: String) {
        engine?.copy(clipboardChannel, Protocol.randomId(), text)
    }

    fun pasteClipboard(): String? = engine?.paste()

    fun pendingClipboard(): String = engine?.pendingClipboard.orEmpty()

    private fun startRtc() {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(this).createInitializationOptions(),
        )
        egl = EglBase.create()
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl!!.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl!!.eglBaseContext))
            .createPeerConnectionFactory()
        val host = FineDeskApp.instance.host
        engine = ShareEngine(FineDeskApp.instance.folder, host.filesAllowed, host.clipboardAllowed)
        engine?.onClipboardPending = {
            FineDeskApp.instance.onClipboardArrived()
        }
        createPeer()
    }

    private fun createPeer(): PeerConnection {
        val existing = peer
        if (existing != null) return existing
        val connection = factory!!.createPeerConnection(FineDeskApp.instance.rtcConfig(), observer())
            ?: throw IllegalStateException("Could not create a data peer connection")
        peer = connection
        return connection
    }

    private fun observer(): PeerConnection.Observer {
        return object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                if (state == PeerConnection.IceConnectionState.FAILED) {
                    FineDeskApp.instance.log(IceConfig.FAIL_MESSAGE)
                    FineDeskApp.instance.host.stop("ice_failed")
                }
            }
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate == null) return
                FineDeskApp.instance.host.sendIce(candidate)
            }
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {
                if (channel == null) return
                when (channel.label()) {
                    ShareEngine.FILES_CHANNEL -> {
                        filesChannel = channel
                        channel.registerObserver(channelObserver(channel, true))
                    }
                    ShareEngine.CLIPBOARD_CHANNEL -> {
                        clipboardChannel = channel
                        channel.registerObserver(channelObserver(channel, false))
                    }
                }
            }
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }
    }

    private fun channelObserver(channel: DataChannel, files: Boolean): DataChannel.Observer {
        return object : DataChannel.Observer {
            override fun onBufferedAmountChange(previousAmount: Long) {}
            override fun onStateChange() {}
            override fun onMessage(buffer: DataChannel.Buffer?) {
                val text = ShareEngine.decode(buffer) ?: return
                main.post {
                    if (files) engine?.handleFiles(channel, text) else engine?.handleClipboard(channel, text)
                }
            }
        }
    }

    private fun releaseRtc() {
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
        factory?.dispose()
        factory = null
        egl?.release()
        egl = null
        engine?.setAllowed(false, false)
        engine = null
        remoteSet = false
        pendingIce.clear()
        started = false
    }

    companion object {
        @Volatile
        var instance: DataSessionService? = null
            private set
    }
}

private open class DataSdp : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
