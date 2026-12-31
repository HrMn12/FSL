package app.finedesk.client

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class ConsentActivity : AppCompatActivity() {
    override fun onStart() {
        super.onStart()
        current = this
    }

    override fun onStop() {
        if (current === this) current = null
        super.onStop()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_consent)
        val app = FineDeskApp.instance
        val pending = app.host.pending
        if (pending == null) {
            finish()
            return
        }
        val copy: String
        val hint: String
        if (pending.ring) {
            copy = "${pending.peerName} asks to ring this phone. Allow starts a loud local ring. FineDesk will not unlock this phone."
            hint = "Deny starts no ring and no hidden session. Stop on this phone, or a volume key, ends an allowed ring."
        } else if (pending.control) {
            copy = "${pending.peerName} asks to view this phone and send tap, swipe, and type. FineDesk will not unlock this phone or enter a PIN, password, or pattern. Android will ask to share the screen next."
            hint = if (!FineDeskAccessibilityService.isEnabled()) {
                "Turn on FineDesk input in Accessibility settings before Allow if you want remote tap, swipe, and type."
            } else {
                "Deny starts no capture. Each session shows the Android screen-share prompt."
            }
        } else {
            copy = "${pending.peerName} asks to view this phone screen. FineDesk will not unlock this phone or enter a PIN, password, or pattern. Android will ask to share the screen next."
            hint = "Deny starts no capture. Each session shows the Android screen-share prompt."
        }
        findViewById<TextView>(R.id.consentCopy).text = copy
        findViewById<TextView>(R.id.consentHint).text = hint
        findViewById<Button>(R.id.openAccessibility).visibility =
            if (pending.ring) android.view.View.GONE else android.view.View.VISIBLE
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

    companion object {
        @Volatile
        private var current: ConsentActivity? = null

        fun finishIfOpen() {
            current?.runOnUiThread { current?.finish() }
        }
    }
}
