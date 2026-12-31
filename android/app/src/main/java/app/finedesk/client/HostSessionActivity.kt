package app.finedesk.client

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class HostSessionActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_host_session)
        val host = FineDeskApp.instance.host
        val peer = host.activePeerName.ifBlank { "A paired device" }
        val mode = when {
            host.viewAllowed && host.controlAllowed -> "viewing and controlling"
            host.viewAllowed -> "viewing"
            host.filesAllowed && host.clipboardAllowed -> "using files and clipboard on"
            host.filesAllowed -> "using files on"
            host.clipboardAllowed -> "using clipboard on"
            else -> "using"
        }
        findViewById<TextView>(R.id.hostBanner).text = if (host.viewAllowed) {
            "$peer is $mode this phone. Unlock stays local."
        } else {
            "$peer is $mode this phone. Stop ends the transfer."
        }
        val copy = findViewById<Button>(R.id.hostCopy)
        val paste = findViewById<Button>(R.id.hostPaste)
        if (host.clipboardAllowed) {
            copy.visibility = View.VISIBLE
            paste.visibility = View.VISIBLE
        }
        copy.setOnClickListener {
            startActivity(Intent(this, ClipboardFocusActivity::class.java).putExtra(ClipboardFocusActivity.EXTRA_MODE, ClipboardFocusActivity.MODE_COPY))
        }
        paste.setOnClickListener {
            startActivity(Intent(this, ClipboardFocusActivity::class.java).putExtra(ClipboardFocusActivity.EXTRA_MODE, ClipboardFocusActivity.MODE_PASTE))
        }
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
