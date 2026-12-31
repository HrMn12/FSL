package app.finedesk.client

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

class CapturePermissionActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val manager = getSystemService(MediaProjectionManager::class.java)
        startActivityForResult(manager.createScreenCaptureIntent(), REQUEST)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST) {
            finish()
            return
        }
        if (resultCode == RESULT_OK && data != null) {
            FineDeskApp.instance.host.onCaptureGranted(resultCode, data)
        } else {
            FineDeskApp.instance.host.onCaptureDenied()
        }
        finish()
    }

    companion object {
        private const val REQUEST = 91

        fun intent(context: Context): Intent {
            return Intent(context, CapturePermissionActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }
}
