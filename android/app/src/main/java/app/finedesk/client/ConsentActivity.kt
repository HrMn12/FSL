package app.finedesk.client

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class ConsentActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_consent)
        val app = FineDeskApp.instance
        val pending = app.host.pending
        if (pending == null) {
            finish()
            return
        }
        val actions = if (pending.control) {
            "view this phone and send tap, swipe, and type"
        } else {
            "view this phone screen"
        }
        findViewById<TextView>(R.id.consentCopy).text =
            "${pending.peerName} asks to $actions. FineDesk will not unlock this phone or enter a PIN, password, or pattern. Android will ask to share the screen next."
        findViewById<TextView>(R.id.consentHint).text = if (pending.control && !FineDeskAccessibilityService.isEnabled()) {
            "Turn on FineDesk input in Accessibility settings before Allow if you want remote tap, swipe, and type."
        } else {
            "Deny starts no capture. Each session shows the Android screen-share prompt."
        }
        findViewById<Button>(R.id.consentAllow).setOnClickListener {
            app.host.allow()
            finish()
        }
        findViewById<Button>(R.id.consentDeny).setOnClickListener {
            app.host.deny()
            finish()
        }
        findViewById<Button>(R.id.openAccessibility).setOnClickListener {
            app.host.openAccessibilitySettings(this)
        }
    }
}
