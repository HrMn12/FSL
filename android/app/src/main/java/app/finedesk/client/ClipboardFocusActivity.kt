package app.finedesk.client

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class ClipboardFocusActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_clipboard_focus)
        val pending = DataSessionService.instance?.pendingClipboard().orEmpty()
        findViewById<TextView>(R.id.clipFocusCopy).text = if (pending.isNotEmpty()) {
            "Clipboard text from the paired device is ready. Choose Paste to write it on this phone."
        } else {
            "Android needs FineDesk in front before it can read or write the clipboard. Choose Copy or Paste."
        }
        findViewById<Button>(R.id.clipFocusCopyButton).setOnClickListener { copyLocal() }
        findViewById<Button>(R.id.clipFocusPasteButton).setOnClickListener { pasteLocal() }
        findViewById<Button>(R.id.clipFocusClose).setOnClickListener { finish() }
    }

    private fun copyLocal() {
        val clipboard = getSystemService(ClipboardManager::class.java)
        val text = clipboard.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        if (text.isBlank()) {
            FineDeskApp.instance.log("The clipboard is empty.")
            return
        }
        DataSessionService.instance?.copyClipboard(text)
        FineDeskApp.instance.log("Copied this phone clipboard. The other device still needs Paste.")
        finish()
    }

    private fun pasteLocal() {
        val text = DataSessionService.instance?.pasteClipboard()
        if (text.isNullOrEmpty()) {
            FineDeskApp.instance.log("Nothing to paste yet.")
            return
        }
        val clipboard = getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("FineDesk", text))
        FineDeskApp.instance.log("Pasted clipboard text on this phone.")
        finish()
    }

    companion object {
        const val EXTRA_MODE = "mode"
        const val MODE_PASTE = "paste"
        const val MODE_COPY = "copy"
    }
}
