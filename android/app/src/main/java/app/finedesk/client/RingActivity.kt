package app.finedesk.client

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity

class RingActivity : AppCompatActivity() {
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
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_ring)
        val host = FineDeskApp.instance.host
        if (!host.ringActive) {
            finish()
            return
        }
        val peer = intent.getStringExtra(EXTRA_PEER_NAME).orEmpty().ifBlank { host.activePeerName.ifBlank { "A paired device" } }
        findViewById<TextView>(R.id.ringCopy).text =
            "$peer is ringing this phone. Stop here, or press a volume key. FineDesk will not unlock this phone."
        findViewById<Button>(R.id.ringStop).setOnClickListener { stopRing("ring_stop") }
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    stopRing("ring_stop")
                }
            },
        )
    }

    override fun onResume() {
        super.onResume()
        if (!FineDeskApp.instance.host.ringActive) {
            finish()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (isVolumeKey(event.keyCode)) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                stopRing("volume_stop")
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun stopRing(reason: String) {
        FineDeskApp.instance.host.stop(reason)
        finish()
    }

    private fun isVolumeKey(keyCode: Int): Boolean {
        return keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
            keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
            keyCode == KeyEvent.KEYCODE_VOLUME_MUTE
    }

    companion object {
        const val EXTRA_PEER_NAME = "peerName"

        @Volatile
        private var current: RingActivity? = null

        fun finishIfOpen() {
            current?.runOnUiThread { current?.finish() }
        }

        fun intent(context: Context, peerName: String): Intent {
            return Intent(context, RingActivity::class.java)
                .putExtra(EXTRA_PEER_NAME, peerName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
    }
}
