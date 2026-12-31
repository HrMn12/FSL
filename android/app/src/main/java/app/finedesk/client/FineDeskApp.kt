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
    val logLines = mutableListOf<String>()

    override fun onCreate() {
        super.onCreate()
        instance = this
        identity = IdentityStore(this).loadOrCreate()
        trust = TrustStore(this)
        signaling = SignalingClient(identity)
        host = PhoneHostController(this)
        host.start()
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
