package app.finedesk.client

import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import kotlin.math.min

class SignalingClient(private val identity: DeviceIdentity) {
    interface Listener {
        fun onOpen()
        fun onMessage(message: JSONObject)
        fun onClosed(reason: String)
        fun onFailure(error: String)
    }

    private val listeners = CopyOnWriteArrayList<Listener>()
    private val main = Handler(Looper.getMainLooper())
    private var socket: WebSocket? = null
    private var connectedUrl: String = ""
    @Volatile var connected: Boolean = false
        private set
    var certPin: String = ""
        private set
    var ice: JSONObject? = null
        private set
    private var wantConnection = false
    private var everConnected = false
    private var reconnectAttempt = 0
    private var reconnectPosted = false
    private var socketGeneration = 0

    fun addListener(listener: Listener) {
        listeners.add(listener)
    }

    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    fun isConnectedTo(url: String, pin: String): Boolean {
        return connected && socket != null && connectedUrl == url && certPin == pin
    }

    fun connect(url: String, pin: String) {
        if (isConnectedTo(url, pin)) {
            return
        }
        wantConnection = true
        openSocket(url, pin)
    }

    private fun openSocket(url: String, pin: String) {
        dropSocket()
        if (!url.startsWith("wss://")) {
            listeners.forEach { it.onFailure("FineDesk requires wss signaling.") }
            return
        }
        connectedUrl = url
        certPin = pin
        val trust = PinTrustManager(pin)
        val ssl = SSLContext.getInstance("TLS")
        ssl.init(null, arrayOf(trust), SecureRandom())
        val client = OkHttpClient.Builder()
            .sslSocketFactory(ssl.socketFactory, trust)
            .hostnameVerifier { _, _ -> true }
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
        val request = Request.Builder().url(url).build()
        val generation = ++socketGeneration
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (generation != socketGeneration) return
                val body = JSONObject()
                    .put("deviceId", identity.deviceId)
                    .put("publicKey", identity.publicKey)
                    .put("name", identity.name)
                    .put("platform", "android")
                    .put("protocol", Protocol.NAME)
                send("hello", null, body)
                connected = true
                everConnected = true
                reconnectAttempt = 0
                listeners.forEach { it.onOpen() }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (generation != socketGeneration) return
                val message = JSONObject(text)
                if (message.optString("type") == "hello_ok" || message.optString("type") == "ice_config") {
                    val body = message.optJSONObject("body") ?: JSONObject()
                    ice = body.optJSONObject("ice") ?: if (message.optString("type") == "ice_config") body else ice
                }
                listeners.forEach { it.onMessage(message) }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (generation != socketGeneration) return
                connected = false
                listeners.forEach { it.onClosed(reason) }
                scheduleReconnect()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (generation != socketGeneration) return
                val text = t.message ?: "Signaling connection failed"
                val mapped = if (text.contains("pin", ignoreCase = true) || t.cause is CertificateException) {
                    "TLS pin mismatch. Signaling refused the connection."
                } else {
                    text
                }
                connected = false
                listeners.forEach { it.onFailure(mapped) }
                scheduleReconnect()
            }
        })
    }

    private fun scheduleReconnect() {
        if (!wantConnection || !everConnected || reconnectPosted || connectedUrl.isBlank()) {
            return
        }
        reconnectPosted = true
        val delay = min(1000L * (1L shl reconnectAttempt.coerceAtMost(4)), 15000L)
        reconnectAttempt += 1
        main.postDelayed({
            reconnectPosted = false
            if (wantConnection && !connected) {
                openSocket(connectedUrl, certPin)
            }
        }, delay)
    }

    fun send(type: String, to: String?, body: JSONObject) {
        val envelope = Protocol.signEnvelope(identity, type, to, body)
        socket?.send(envelope.toString())
    }

    fun close() {
        wantConnection = false
        reconnectPosted = false
        dropSocket()
        connectedUrl = ""
        ice = null
    }

    private fun dropSocket() {
        connected = false
        socketGeneration += 1
        socket?.close(1000, "bye")
        socket = null
    }
}

private class PinTrustManager(private val expectedPin: String) : X509TrustManager {
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
        throw CertificateException("Client certificates are unused")
    }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        if (chain.isEmpty()) throw CertificateException("Missing signaling certificate")
        val actual = Protocol.certPin(chain[0].encoded)
        if (expectedPin.isBlank() || actual != expectedPin) {
            throw CertificateException("TLS pin mismatch")
        }
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}
