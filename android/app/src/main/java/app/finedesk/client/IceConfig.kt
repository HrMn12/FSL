package app.finedesk.client

import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.PeerConnection

object IceConfig {
    const val FAIL_MESSAGE =
        "The session could not connect. Check the network, or enable your FineDesk TURN server."

    fun serversFrom(ice: JSONObject?): List<PeerConnection.IceServer> {
        if (ice == null) return defaultStun()
        val servers = mutableListOf<PeerConnection.IceServer>()
        val stun = ice.optJSONArray("stun") ?: JSONArray()
        for (index in 0 until stun.length()) {
            val url = stun.optString(index)
            if (url.startsWith("stun:")) {
                servers.add(PeerConnection.IceServer.builder(url).createIceServer())
            }
        }
        val turn = ice.optJSONObject("turn")
        if (turn != null) {
            val urls = turn.optJSONArray("urls") ?: JSONArray()
            val username = turn.optString("username")
            val credential = turn.optString("credential")
            for (index in 0 until urls.length()) {
                val url = urls.optString(index)
                if (url.startsWith("turn:") || url.startsWith("turns:")) {
                    servers.add(
                        PeerConnection.IceServer.builder(url)
                            .setUsername(username)
                            .setPassword(credential)
                            .createIceServer(),
                    )
                }
            }
        }
        return if (servers.isEmpty()) defaultStun() else servers
    }

    fun rtcConfig(ice: JSONObject?): PeerConnection.RTCConfiguration {
        return PeerConnection.RTCConfiguration(serversFrom(ice))
    }

    private fun defaultStun(): List<PeerConnection.IceServer> {
        return listOf(
            PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
        )
    }
}
