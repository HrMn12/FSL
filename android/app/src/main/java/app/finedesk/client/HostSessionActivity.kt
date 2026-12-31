package app.finedesk.client

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class HostSessionActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_host_session)
        val host = FineDeskApp.instance.host
        val peer = host.activePeerName.ifBlank { "A paired device" }
        val mode = if (host.controlAllowed) "viewing and controlling" else "viewing"
        findViewById<TextView>(R.id.hostBanner).text = "$peer is $mode this phone. Unlock stays local."
        findViewById<Button>(R.id.hostStop).setOnClickListener {
            host.stop("host_stop")
            finish()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!FineDeskApp.instance.host.sessionActive) {
            finish()
        }
    }
}
