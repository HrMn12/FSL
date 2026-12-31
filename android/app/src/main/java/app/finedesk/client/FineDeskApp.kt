package app.finedesk.client

import android.app.Application

class FineDeskApp : Application() {
    lateinit var identity: DeviceIdentity
        private set
    lateinit var trust: TrustStore
        private set
    lateinit var signaling: SignalingClient
        private set
    lateinit var host: PhoneHostController
        private set
    lateinit var pairHost: PairHostController
        private set
    var lastSignalingUrl: String = ""
    var lastCertPin: String = ""
    val logLines = mutableListOf<String>()

    override fun onCreate() {
        super.onCreate()
        instance = this
        identity = IdentityStore(this).loadOrCreate()
        trust = TrustStore(this)
        signaling = SignalingClient(identity)
        host = PhoneHostController(this)
        host.start()
        pairHost = PairHostController(this)
        pairHost.start()
        val prefs = getSharedPreferences("finedesk_signal", MODE_PRIVATE)
        lastSignalingUrl = prefs.getString("url", "").orEmpty()
        lastCertPin = prefs.getString("pin", "").orEmpty()
    }

    fun rememberSignaling(url: String, pin: String) {
        lastSignalingUrl = url
        lastCertPin = pin
        getSharedPreferences("finedesk_signal", MODE_PRIVATE)
            .edit()
            .putString("url", url)
            .putString("pin", pin)
            .apply()
    }

    fun log(line: String) {
        logLines.add(0, line)
        if (logLines.size > 60) {
            logLines.removeAt(logLines.lastIndex)
        }
    }

    companion object {
        lateinit var instance: FineDeskApp
            private set
    }
}
