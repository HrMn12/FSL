package app.finedesk.client

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

class IdentityStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("finedesk_identity", Context.MODE_PRIVATE)

    fun loadOrCreate(): DeviceIdentity {
        val existing = prefs.getString("record", null)
        if (existing != null) {
            val obj = JSONObject(existing)
            return DeviceIdentity(
                name = obj.getString("name"),
                publicKey = obj.getString("publicKey"),
                privateSeed = SecretBox.unwrap(obj.getString("privateSeed")),
                deviceId = obj.getString("deviceId"),
                fingerprint = obj.getString("fingerprint"),
            )
        }
        val name = Build.MODEL ?: "FineDesk phone"
        val identity = Protocol.generateIdentity(name)
        val obj = JSONObject()
        obj.put("name", identity.name)
        obj.put("publicKey", identity.publicKey)
        obj.put("privateSeed", SecretBox.wrap(identity.privateSeed))
        obj.put("deviceId", identity.deviceId)
        obj.put("fingerprint", identity.fingerprint)
        prefs.edit().putString("record", obj.toString()).apply()
        return identity
    }
}

class TrustStore(context: Context) {
    private val prefs = context.getSharedPreferences("finedesk_trust", Context.MODE_PRIVATE)

    fun peers(): List<TrustedPeer> {
        val raw = prefs.getString("peers", null) ?: return emptyList()
        val json = if (raw.trimStart().startsWith("[")) raw else SecretBox.unwrap(raw)
        val array = JSONArray(json)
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
        prefs.edit().putString("peers", SecretBox.wrap(array.toString())).apply()
    }
}
