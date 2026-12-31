package app.finedesk.client

import android.graphics.Bitmap
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

class InviteActivity : AppCompatActivity() {
    private val app: FineDeskApp get() = FineDeskApp.instance

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_invite)
        val peer = app.trust.peers().firstOrNull()
        val savedUrl = peer?.signalingUrl ?: app.lastSignalingUrl
        val savedPin = peer?.certPin ?: app.lastCertPin
        if (savedUrl.startsWith("wss://")) {
            findViewById<EditText>(R.id.signalAddress).setText(savedUrl.removePrefix("wss://").substringBefore("/").substringBefore(":"))
        }
        if (savedPin.isNotBlank()) {
            findViewById<EditText>(R.id.signalPin).setText(savedPin)
        }
        findViewById<Button>(R.id.createInviteButton).setOnClickListener { createInvite() }
        findViewById<Button>(R.id.inviteConfirm).setOnClickListener { app.pairHost.confirm() }
        findViewById<Button>(R.id.inviteReject).setOnClickListener { app.pairHost.reject() }
        findViewById<Button>(R.id.inviteCancel).setOnClickListener {
            app.pairHost.cancelInvite()
            finish()
        }
        app.pairHost.listener = { render() }
        render()
    }

    override fun onDestroy() {
        if (app.pairHost.listener != null) {
            app.pairHost.listener = null
        }
        super.onDestroy()
    }

    private fun createInvite() {
        val address = findViewById<EditText>(R.id.signalAddress).text.toString().trim()
        val pin = findViewById<EditText>(R.id.signalPin).text.toString().trim()
        val pairPin = findViewById<EditText>(R.id.invitePin).text.toString().trim()
        if (address.isEmpty() || pin.isEmpty()) {
            findViewById<TextView>(R.id.inviteStatus).text = "Enter the signaling address and certificate pin."
            return
        }
        val url = if (address.startsWith("wss://")) address else "wss://$address:${Protocol.DEFAULT_PORT}/signal"
        app.pairHost.beginInvite(url, pin, pairPin)
    }

    private fun render() {
        val host = app.pairHost
        findViewById<TextView>(R.id.inviteStatus).text = host.status
        findViewById<TextView>(R.id.inviteCode).text = host.pendingCode
        val qr = findViewById<ImageView>(R.id.inviteQr)
        if (host.inviteUri.isNotBlank()) {
            qr.setImageBitmap(qrBitmap(host.inviteUri))
            qr.visibility = android.view.View.VISIBLE
        } else {
            qr.visibility = android.view.View.GONE
        }
        val pair = host.pendingPair
        findViewById<TextView>(R.id.inviteFingerprint).text = if (pair == null) "" else "${pair.name}\n${pair.fingerprint}"
        findViewById<Button>(R.id.inviteConfirm).isEnabled = pair?.proofOk == true
        if (host.status.startsWith("Paired with")) {
            finish()
        }
    }

    private fun qrBitmap(text: String): Bitmap {
        val size = 512
        val bits = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.RGB_565)
        for (x in 0 until size) {
            for (y in 0 until size) {
                bitmap.setPixel(x, y, if (bits[x, y]) 0xFF10151C.toInt() else 0xFFE8EEF6.toInt())
            }
        }
        return bitmap
    }
}
