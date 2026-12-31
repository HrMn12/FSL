package app.finedesk.client

import android.util.Base64
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

object Protocol {
    const val VERSION = 1
    const val NAME = "finedesk/1"
    const val DEFAULT_PORT = 47831
    private const val PAIR_INFO = "finedesk-pair-v1"

    fun canonical(value: Any?): String {
        return when (value) {
            null, JSONObject.NULL -> "null"
            is Boolean -> value.toString()
            is Int, is Long -> value.toString()
            is Number -> {
                val d = value.toDouble()
                if (d % 1.0 == 0.0) d.toLong().toString() else value.toString()
            }
            is String -> JSONObject.quote(value)
            is JSONArray -> {
                val parts = (0 until value.length()).map { canonical(value.get(it)) }
                parts.joinToString(",", "[", "]")
            }
            is JSONObject -> {
                val keys = value.keys().asSequence().toList().sorted()
                keys.joinToString(",", "{", "}") { key ->
                    JSONObject.quote(key) + ":" + canonical(value.get(key))
                }
            }
            is Map<*, *> -> {
                val obj = JSONObject()
                value.forEach { (k, v) -> obj.put(k.toString(), wrap(v)) }
                canonical(obj)
            }
            is Collection<*> -> canonical(JSONArray(value.toList()))
            else -> JSONObject.quote(value.toString())
        }
    }

    private fun wrap(value: Any?): Any {
        return when (value) {
            null -> JSONObject.NULL
            is Map<*, *> -> {
                val obj = JSONObject()
                value.forEach { (k, v) -> obj.put(k.toString(), wrap(v)) }
                obj
            }
            is Collection<*> -> JSONArray(value.map { wrap(it) })
            else -> value
        }
    }

    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)

    fun sha256Hex(data: ByteArray): String = sha256(data).joinToString("") { "%02x".format(it) }

    fun b64(data: ByteArray): String = Base64.encodeToString(data, Base64.NO_WRAP)

    fun fromB64(text: String): ByteArray = Base64.decode(text, Base64.DEFAULT)

    fun generateIdentity(name: String): DeviceIdentity {
        val seed = ByteArray(32)
        SecureRandom().nextBytes(seed)
        val priv = Ed25519PrivateKeyParameters(seed, 0)
        val pub = priv.generatePublicKey().encoded
        val publicKey = b64(pub)
        return DeviceIdentity(
            name = name,
            publicKey = publicKey,
            privateSeed = b64(seed),
            deviceId = deviceIdFromPublicKey(publicKey),
            fingerprint = fingerprintFromPublicKey(publicKey),
        )
    }

    fun deviceIdFromPublicKey(publicKey: String): String = sha256Hex(fromB64(publicKey)).substring(0, 32)

    fun fingerprintFromPublicKey(publicKey: String): String {
        val hex = sha256Hex(fromB64(publicKey)).uppercase()
        return hex.chunked(4).joinToString(" ")
    }

    fun certPin(der: ByteArray): String = "sha256:" + sha256Hex(der)

    fun sign(seedB64: String, message: ByteArray): String {
        val priv = Ed25519PrivateKeyParameters(fromB64(seedB64), 0)
        val signer = Ed25519Signer()
        signer.init(true, priv)
        signer.update(message, 0, message.size)
        return b64(signer.generateSignature())
    }

    fun verify(publicKeyB64: String, message: ByteArray, signatureB64: String): Boolean {
        return try {
            val pub = Ed25519PublicKeyParameters(fromB64(publicKeyB64), 0)
            val signer = Ed25519Signer()
            signer.init(false, pub)
            signer.update(message, 0, message.size)
            signer.verifySignature(fromB64(signatureB64))
        } catch (_: Exception) {
            false
        }
    }

    fun envelopePayload(message: JSONObject): String {
        val payload = JSONObject()
        payload.put("v", message.getInt("v"))
        payload.put("type", message.getString("type"))
        payload.put("from", message.getString("from"))
        payload.put("to", if (message.isNull("to")) JSONObject.NULL else message.get("to"))
        payload.put("ts", message.getLong("ts"))
        payload.put("body", message.optJSONObject("body") ?: JSONObject())
        return canonical(payload)
    }

    fun signEnvelope(identity: DeviceIdentity, type: String, to: String?, body: JSONObject): JSONObject {
        val message = JSONObject()
        message.put("v", VERSION)
        message.put("type", type)
        message.put("from", identity.deviceId)
        message.put("to", to ?: JSONObject.NULL)
        message.put("ts", System.currentTimeMillis())
        message.put("body", body)
        val sig = sign(identity.privateSeed, envelopePayload(message).toByteArray(StandardCharsets.UTF_8))
        message.put("sig", sig)
        return message
    }

    fun verifyEnvelope(message: JSONObject, publicKey: String): Boolean {
        if (message.optInt("v") != VERSION || !message.has("sig")) return false
        if (deviceIdFromPublicKey(publicKey) != message.optString("from")) return false
        return verify(publicKey, envelopePayload(message).toByteArray(StandardCharsets.UTF_8), message.getString("sig"))
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    private fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        val prk = hmac(if (salt.isEmpty()) ByteArray(32) else salt, ikm)
        var previous = ByteArray(0)
        val out = ByteArray(length)
        var offset = 0
        var counter = 1
        while (offset < length) {
            val input = previous + info + byteArrayOf(counter.toByte())
            previous = hmac(prk, input)
            val copy = minOf(previous.size, length - offset)
            System.arraycopy(previous, 0, out, offset, copy)
            offset += copy
            counter += 1
        }
        return out
    }

    fun pairProof(pin: String, inviteId: String, role: String, fromPublicKey: String, toPublicKey: String): String {
        val key = hkdf(
            pin.toByteArray(StandardCharsets.UTF_8),
            inviteId.toByteArray(StandardCharsets.UTF_8),
            PAIR_INFO.toByteArray(StandardCharsets.UTF_8),
            32,
        )
        val material = "$role|$fromPublicKey|$toPublicKey|$inviteId"
        return b64(hmac(key, material.toByteArray(StandardCharsets.UTF_8)))
    }

    fun verifyPairProof(
        pin: String,
        inviteId: String,
        role: String,
        fromPublicKey: String,
        toPublicKey: String,
        proof: String,
    ): Boolean {
        val expected = pairProof(pin, inviteId, role, fromPublicKey, toPublicKey)
        return MessageDigest.isEqual(expected.toByteArray(), proof.toByteArray())
    }

    fun signSdp(identity: DeviceIdentity, sdp: String): String {
        return sign(identity.privateSeed, sha256(sdp.toByteArray(StandardCharsets.UTF_8)))
    }

    fun verifySdp(publicKey: String, sdp: String, signature: String): Boolean {
        return verify(publicKey, sha256(sdp.toByteArray(StandardCharsets.UTF_8)), signature)
    }

    fun normalizeSessionActions(actions: org.json.JSONArray?): List<String>? {
        if (actions == null || actions.length() == 0) return null
        val unique = mutableListOf<String>()
        for (index in 0 until actions.length()) {
            val action = actions.optString(index)
            if (action != "view_screen" && action != "control" && action != "control_input" && action != "files" && action != "clipboard" && action != "ring") return null
            if (unique.contains(action)) return null
            unique.add(action)
        }
        if (unique.contains("ring")) {
            return if (unique.size == 1) unique else null
        }
        if ((unique.contains("control") || unique.contains("control_input")) && !unique.contains("view_screen")) return null
        if (!unique.contains("view_screen") && !unique.contains("files") && !unique.contains("clipboard")) return null
        return unique
    }

    fun sessionIsRing(actions: List<String>?): Boolean {
        return actions != null && actions.size == 1 && actions[0] == "ring"
    }

    fun sessionHasControl(actions: List<String>?): Boolean {
        return actions != null && (actions.contains("control") || actions.contains("control_input"))
    }

    fun sessionHasView(actions: List<String>?): Boolean {
        return actions != null && actions.contains("view_screen")
    }

    fun sessionAllowsFiles(actions: List<String>?): Boolean {
        return actions != null && actions.contains("files")
    }

    fun sessionAllowsClipboard(actions: List<String>?): Boolean {
        return actions != null && actions.contains("clipboard")
    }

    fun sessionIsDataOnly(actions: List<String>?): Boolean {
        return actions != null && !sessionHasView(actions) && !sessionIsRing(actions) && (sessionAllowsFiles(actions) || sessionAllowsClipboard(actions))
    }

    fun randomId(): String = java.util.UUID.randomUUID().toString()

    fun randomCode(length: Int = 6): String {
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val random = SecureRandom()
        val out = StringBuilder()
        repeat(length) {
            out.append(alphabet[random.nextInt(alphabet.length)])
        }
        return out.toString()
    }

    fun inviteUri(invite: JSONObject): String {
        val encoded = Base64.encodeToString(
            invite.toString().toByteArray(StandardCharsets.UTF_8),
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING,
        )
        return "finedesk://invite/$encoded"
    }

    fun parseInvite(text: String): JSONObject {
        val raw = text.trim()
        val prefix = "finedesk://invite/"
        var encoded = if (raw.startsWith(prefix)) raw.substring(prefix.length) else raw
        val pad = encoded.length % 4
        if (pad != 0) encoded += "=".repeat(4 - pad)
        val json = String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP), StandardCharsets.UTF_8)
        return JSONObject(json)
    }
}

data class DeviceIdentity(
    val name: String,
    val publicKey: String,
    val privateSeed: String,
    val deviceId: String,
    val fingerprint: String,
)

data class TrustedPeer(
    val deviceId: String,
    val name: String,
    val publicKey: String,
    val fingerprint: String,
    val signalingUrl: String,
    val certPin: String,
    val platform: String = "unknown",
) {
    val isAndroidHost: Boolean
        get() = platform == "android"
}

