package app.finedesk.client

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class FineDeskAccessibilityService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private val pathPoints = mutableListOf<Pair<Float, Float>>()

    override fun onServiceConnected() {
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun apply(event: InputEvent) {
        main.post { applyOnMain(event) }
    }

    private fun applyOnMain(event: InputEvent) {
        val app = FineDeskApp.instance
        val metrics = resources.displayMetrics
        val reason = InputGuard.dropReason(
            context = this,
            sessionActive = app.host.sessionActive,
            controlAllowed = app.host.controlAllowed,
            event = event,
            root = rootInActiveWindow,
            windows = windows,
            displayWidth = metrics.widthPixels,
            displayHeight = metrics.heightPixels,
        )
        if (reason != null) {
            pathPoints.clear()
            return
        }
        when (event.kind) {
            "pointer" -> handlePointer(event, metrics.widthPixels, metrics.heightPixels)
            "text" -> insertText(event.text)
            "key" -> handleKey(event.key)
            "nav" -> handleNav(event.key)
        }
    }

    private fun handlePointer(event: InputEvent, width: Int, height: Int) {
        val x = event.x * width
        val y = event.y * height
        when (event.phase) {
            "down" -> {
                pathPoints.clear()
                pathPoints.add(x to y)
            }
            "move" -> {
                if (pathPoints.isEmpty()) pathPoints.add(x to y)
                else pathPoints.add(x to y)
            }
            "up" -> {
                if (pathPoints.isEmpty()) pathPoints.add(x to y)
                else pathPoints.add(x to y)
                dispatchPath()
            }
        }
    }

    private fun dispatchPath() {
        if (pathPoints.isEmpty()) return
        val path = Path()
        val first = pathPoints.first()
        path.moveTo(first.first, first.second)
        if (pathPoints.size == 1) {
            path.lineTo(first.first + 0.1f, first.second)
        } else {
            pathPoints.drop(1).forEach { path.lineTo(it.first, it.second) }
        }
        val duration = (40L * pathPoints.size).coerceIn(50L, 800L)
        val stroke = GestureDescription.StrokeDescription(path, 0, duration)
        dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
        pathPoints.clear()
    }

    private fun insertText(text: String) {
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (InputGuard.isCredentialNode(focused) || !focused.isEditable) return
        val current = focused.text?.toString().orEmpty()
        val args = Bundle()
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, current + text)
        focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    private fun handleKey(key: String) {
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (InputGuard.isCredentialNode(focused) || !focused.isEditable) return
        val current = focused.text?.toString().orEmpty()
        val next = when (key) {
            "Backspace" -> if (current.isNotEmpty()) current.dropLast(1) else current
            "Enter" -> current + "\n"
            "Tab" -> current + "\t"
            else -> return
        }
        val args = Bundle()
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next)
        focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    private fun handleNav(key: String) {
        val action = when (key) {
            "Back" -> GLOBAL_ACTION_BACK
            "Home" -> GLOBAL_ACTION_HOME
            "Recents" -> GLOBAL_ACTION_RECENTS
            else -> return
        }
        performGlobalAction(action)
    }

    companion object {
        @Volatile
        var instance: FineDeskAccessibilityService? = null
            private set

        fun isEnabled(): Boolean = instance != null
    }
}
