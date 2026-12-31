package app.finedesk.client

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

class SignalingClient(private val identity: DeviceIdentity) {
    interface Listener {
        fun onOpen()
        fun onMessage(message: JSONObject)
        fun onClosed(reason: String)
        fun onFailure(error: String)
    }

    private val listeners = CopyOnWriteArrayList<Listener>()
    private var socket: WebSocket? = null
    private var connectedUrl: String = ""
    @Volatile var connected: Boolean = false
        private set
    var certPin: String = ""
        private set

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
        close()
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
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val body = JSONObject()
                    .put("deviceId", identity.deviceId)
                    .put("publicKey", identity.publicKey)
                    .put("name", identity.name)
                    .put("platform", "android")
                    .put("protocol", Protocol.NAME)
                send("hello", null, body)
                connected = true
                listeners.forEach { it.onOpen() }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = JSONObject(text)
                listeners.forEach { it.onMessage(message) }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                connected = false
                listeners.forEach { it.onClosed(reason) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val text = t.message ?: "Signaling connection failed"
                val mapped = if (text.contains("pin", ignoreCase = true) || t.cause is CertificateException) {
                    "TLS pin mismatch. Signaling refused the connection."
                } else {
                    text
                }
                connected = false
                listeners.forEach { it.onFailure(mapped) }
            }
        })
    }

    fun send(type: String, to: String?, body: JSONObject) {
        val envelope = Protocol.signEnvelope(identity, type, to, body)
        socket?.send(envelope.toString())
    }

    fun close() {
        connected = false
        connectedUrl = ""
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
