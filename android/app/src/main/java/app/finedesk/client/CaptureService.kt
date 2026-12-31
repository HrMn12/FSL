package app.finedesk.client

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.DisplayMetrics
import android.view.WindowManager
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
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets

class CaptureService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var capturer: ScreenCapturerAndroid? = null
    private var textureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var peer: PeerConnection? = null
    private var inputChannel: DataChannel? = null
    private var remoteSet = false
    private val pendingIce = mutableListOf<IceCandidate>()
    private var started = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = FineDeskApp.instance
        val peerName = app.host.activePeerName.ifBlank { "A paired device" }
        val notification = Notifications.capture(this, peerName)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Notifications.CAPTURE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(Notifications.CAPTURE_ID, notification)
        }
        if (intent == null || started) {
            return START_NOT_STICKY
        }
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
        val data = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        if (resultCode == 0 || data == null) {
            app.host.stop("capture_missing")
            stopSelf()
            return START_NOT_STICKY
        }
        started = true
        instance = this
        try {
            startCapture(resultCode, data)
            app.host.onCaptureStarted()
        } catch (error: Exception) {
            app.log("Screen capture failed.")
            app.host.stop("capture_failed")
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
            connection.setRemoteDescription(object : HostSdp() {
                override fun onSetSuccess() {
                    remoteSet = true
                    pendingIce.forEach { connection.addIceCandidate(it) }
                    pendingIce.clear()
                    connection.createAnswer(object : HostSdp() {
                        override fun onCreateSuccess(desc: SessionDescription?) {
                            if (desc == null) return
                            connection.setLocalDescription(HostSdp(), desc)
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

    private fun startCapture(resultCode: Int, data: Intent) {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(this).createInitializationOptions(),
        )
        egl = EglBase.create()
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl!!.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl!!.eglBaseContext))
            .createPeerConnectionFactory()
        capturer = ScreenCapturerAndroid(data, object : MediaProjection.Callback() {
            override fun onStop() {
                main.post { FineDeskApp.instance.host.stop("projection_stopped") }
            }
        })
        textureHelper = SurfaceTextureHelper.create("FineDeskCapture", egl!!.eglBaseContext)
        videoSource = factory!!.createVideoSource(true)
        capturer!!.initialize(textureHelper, this, videoSource!!.capturerObserver)
        val size = captureSize()
        capturer!!.startCapture(size.first, size.second, 12)
        videoTrack = factory!!.createVideoTrack("finedesk-phone", videoSource)
        videoTrack!!.setEnabled(true)
        createPeer()
    }

    private fun createPeer(): PeerConnection {
        val existing = peer
        if (existing != null) return existing
        val connection = factory!!.createPeerConnection(FineDeskApp.instance.rtcConfig(), observer())
            ?: throw IllegalStateException("Could not create a phone peer connection")
        videoTrack?.let { connection.addTrack(it, listOf("finedesk-phone")) }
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
                if (channel == null || channel.label() != "input") return
                inputChannel = channel
                channel.registerObserver(object : DataChannel.Observer {
                    override fun onBufferedAmountChange(previousAmount: Long) {}
                    override fun onStateChange() {}
                    override fun onMessage(buffer: DataChannel.Buffer?) {
                        if (buffer == null || buffer.binary) return
                        val bytes = ByteArray(buffer.data.remaining())
                        buffer.data.get(bytes)
                        val text = String(bytes, StandardCharsets.UTF_8)
                        val event = InputGuard.parse(text) ?: return
                        FineDeskAccessibilityService.instance?.apply(event)
                    }
                })
            }
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }
    }

    private fun captureSize(): Pair<Int, Int> {
        val metrics = DisplayMetrics()
        val windowManager = getSystemService(WindowManager::class.java)
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        var width = metrics.widthPixels
        var height = metrics.heightPixels
        val longest = maxOf(width, height)
        if (longest > 1280) {
            val scale = 1280f / longest
            width = (width * scale).toInt()
            height = (height * scale).toInt()
        }
        if (width % 2 != 0) width -= 1
        if (height % 2 != 0) height -= 1
        return width.coerceAtLeast(2) to height.coerceAtLeast(2)
    }

    private fun releaseRtc() {
        try {
            inputChannel?.close()
        } catch (_: Exception) {
        }
        inputChannel = null
        try {
            capturer?.stopCapture()
        } catch (_: Exception) {
        }
        capturer?.dispose()
        capturer = null
        videoTrack?.dispose()
        videoTrack = null
        videoSource?.dispose()
        videoSource = null
        textureHelper?.dispose()
        textureHelper = null
        peer?.close()
        peer = null
        factory?.dispose()
        factory = null
        egl?.release()
        egl = null
        remoteSet = false
        pendingIce.clear()
        started = false
    }

    companion object {
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        @Volatile
        var instance: CaptureService? = null
            private set
    }
}

private open class HostSdp : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
