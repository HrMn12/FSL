package app.finedesk.client

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class IdentityStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("finedesk_identity", Context.MODE_PRIVATE)

    fun loadOrCreate(): DeviceIdentity {
        val existing = prefs.getString("record", null)
        if (existing != null) {
            val obj = JSONObject(existing)
            return DeviceIdentity(
                name = obj.getString("name"),
                publicKey = obj.getString("publicKey"),
                privateSeed = unwrap(obj.getString("privateSeed")),
                deviceId = obj.getString("deviceId"),
                fingerprint = obj.getString("fingerprint"),
            )
        }
        val name = Build.MODEL ?: "FineDesk phone"
        val identity = Protocol.generateIdentity(name)
        val obj = JSONObject()
        obj.put("name", identity.name)
        obj.put("publicKey", identity.publicKey)
        obj.put("privateSeed", wrap(identity.privateSeed))
        obj.put("deviceId", identity.deviceId)
        obj.put("fingerprint", identity.fingerprint)
        prefs.edit().putString("record", obj.toString()).apply()
        return identity
    }

    private fun wrapKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = ks.getKey("finedesk-wrap", null) as SecretKey?
        if (existing != null) return existing
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                "finedesk-wrap",
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return generator.generateKey()
    }

    private fun wrap(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, wrapKey())
        val packed = cipher.iv + cipher.doFinal(plain.toByteArray())
        return Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    private fun unwrap(wrapped: String): String {
        val packed = Base64.decode(wrapped, Base64.DEFAULT)
        val iv = packed.copyOfRange(0, 12)
        val data = packed.copyOfRange(12, packed.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(data))
    }
}

class TrustStore(context: Context) {
    private val prefs = context.getSharedPreferences("finedesk_trust", Context.MODE_PRIVATE)

    fun peers(): List<TrustedPeer> {
        val array = JSONArray(prefs.getString("peers", "[]"))
        return (0 until array.length()).map { index ->
            val obj = array.getJSONObject(index)
            TrustedPeer(
                deviceId = obj.getString("deviceId"),
                name = obj.getString("name"),
                publicKey = obj.getString("publicKey"),
                fingerprint = obj.getString("fingerprint"),
                signalingUrl = obj.getString("signalingUrl"),
                certPin = obj.getString("certPin"),
                platform = obj.optString("platform", "unknown"),
            )
        }
    }

    fun upsert(peer: TrustedPeer) {
        val next = peers().filter { it.deviceId != peer.deviceId } + peer
        save(next)
    }

    fun remove(deviceId: String) {
        save(peers().filter { it.deviceId != deviceId })
    }

    fun find(deviceId: String): TrustedPeer? = peers().firstOrNull { it.deviceId == deviceId }

    private fun save(peers: List<TrustedPeer>) {
        val array = JSONArray()
        peers.forEach { peer ->
            array.put(
                JSONObject()
                    .put("deviceId", peer.deviceId)
                    .put("name", peer.name)
                    .put("publicKey", peer.publicKey)
                    .put("fingerprint", peer.fingerprint)
                    .put("signalingUrl", peer.signalingUrl)
                    .put("certPin", peer.certPin)
                    .put("platform", peer.platform),
            )
        }
        prefs.edit().putString("peers", array.toString()).apply()
    }
}
