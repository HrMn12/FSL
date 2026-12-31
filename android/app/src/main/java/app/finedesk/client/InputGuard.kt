package app.finedesk.client

import android.app.KeyguardManager
import android.content.Context
import android.graphics.Rect
import android.text.InputType
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONObject

data class InputEvent(
    val kind: String,
    val phase: String = "",
    val x: Float = 0f,
    val y: Float = 0f,
    val text: String = "",
    val key: String = "",
)

object InputGuard {
    private val pointerPhases = setOf("down", "move", "up")
    private val editKeys = setOf("Backspace", "Enter", "Tab")
    private val navKeys = setOf("Back", "Home", "Recents")
    private val lockPackages = setOf(
        "com.android.systemui",
        "com.android.keyguard",
    )

    fun parse(raw: String): InputEvent? {
        return try {
            val message = JSONObject(raw)
            when (message.optString("kind")) {
                "pointer" -> {
                    val phase = message.optString("phase")
                    val x = message.optDouble("x", Double.NaN).toFloat()
                    val y = message.optDouble("y", Double.NaN).toFloat()
                    if (phase !in pointerPhases || x.isNaN() || y.isNaN() || x !in 0f..1f || y !in 0f..1f) {
                        null
                    } else {
                        InputEvent(kind = "pointer", phase = phase, x = x, y = y)
                    }
                }
                "text" -> {
                    val text = message.optString("text")
                    if (text.isEmpty() || text.length > 256) null else InputEvent(kind = "text", text = text)
                }
                "key" -> {
                    val key = message.optString("key")
                    if (key !in editKeys) null else InputEvent(kind = "key", key = key)
                }
                "nav" -> {
                    val key = message.optString("key")
                    if (key !in navKeys) null else InputEvent(kind = "nav", key = key)
                }
                else -> null
            }
        } catch (_: Exception) {
            null
        }
    }

    fun dropReason(
        context: Context,
        sessionActive: Boolean,
        controlAllowed: Boolean,
        event: InputEvent,
        root: AccessibilityNodeInfo?,
        windows: List<AccessibilityWindowInfo>?,
        displayWidth: Int,
        displayHeight: Int,
    ): String? {
        if (!sessionActive || !controlAllowed) return "no_session"
        val keyguard = context.getSystemService(KeyguardManager::class.java)
        if (keyguard != null && (keyguard.isKeyguardLocked || keyguard.isDeviceLocked)) {
            return "locked"
        }
        if (lockCredentialUiVisible(root, windows)) return "credential_ui"
        if (event.kind == "pointer") {
            val hit = nodeAt(root, event.x, event.y, displayWidth, displayHeight)
            if (hit != null && isCredentialNode(hit)) return "credential_ui"
        }
        if (event.kind == "text" || event.kind == "key") {
            val focused = root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            if (focused != null && isCredentialNode(focused)) return "credential_ui"
        }
        return null
    }

    fun isCredentialNode(node: AccessibilityNodeInfo): Boolean {
        if (node.isPassword) return true
        val type = node.inputType
        val variation = type and InputType.TYPE_MASK_VARIATION
        val klass = type and InputType.TYPE_MASK_CLASS
        if (klass == InputType.TYPE_CLASS_TEXT && (
                variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                )
        ) {
            return true
        }
        if (klass == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) {
            return true
        }
        val hint = listOfNotNull(node.hintText?.toString(), node.viewIdResourceName, node.className?.toString())
            .joinToString(" ")
            .lowercase()
        return hint.contains("password") || hint.contains("passcode") || hint.contains("pinentry") || hint.contains("pin_entry")
    }

    private fun lockCredentialUiVisible(
        root: AccessibilityNodeInfo?,
        windows: List<AccessibilityWindowInfo>?,
    ): Boolean {
        val packageName = root?.packageName?.toString().orEmpty()
        if (packageName in lockPackages && looksLikeLockCredential(root)) return true
        windows?.forEach { window ->
            val windowRoot = window.root ?: return@forEach
            val windowPackage = windowRoot.packageName?.toString().orEmpty()
            if (window.type == AccessibilityWindowInfo.TYPE_SYSTEM && looksLikeLockCredential(windowRoot)) {
                return true
            }
            if (windowPackage in lockPackages && looksLikeLockCredential(windowRoot)) {
                return true
            }
        }
        return false
    }

    private fun looksLikeLockCredential(root: AccessibilityNodeInfo?): Boolean {
        if (root == null) return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var seen = 0
        while (queue.isNotEmpty() && seen < 80) {
            val node = queue.removeFirst()
            seen += 1
            if (isCredentialNode(node)) return true
            val label = listOfNotNull(node.text?.toString(), node.contentDescription?.toString(), node.viewIdResourceName)
                .joinToString(" ")
                .lowercase()
            if (label.contains("pattern") || label.contains("keyguard") || label.contains("enter pin") || label.contains("unlock")) {
                return true
            }
            for (index in 0 until node.childCount) {
                node.getChild(index)?.let { queue.add(it) }
            }
        }
        return false
    }

    private fun nodeAt(
        root: AccessibilityNodeInfo?,
        x: Float,
        y: Float,
        displayWidth: Int,
        displayHeight: Int,
    ): AccessibilityNodeInfo? {
        if (root == null || displayWidth <= 0 || displayHeight <= 0) return null
        val px = (x * displayWidth).toInt()
        val py = (y * displayHeight).toInt()
        var best: AccessibilityNodeInfo? = null
        var bestArea = Int.MAX_VALUE
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        val bounds = Rect()
        var seen = 0
        while (queue.isNotEmpty() && seen < 120) {
            val node = queue.removeFirst()
            seen += 1
            node.getBoundsInScreen(bounds)
            if (bounds.contains(px, py)) {
                val area = bounds.width() * bounds.height()
                if (area in 1 until bestArea) {
                    best = node
                    bestArea = area
                }
            }
            for (index in 0 until node.childCount) {
                node.getChild(index)?.let { queue.add(it) }
            }
        }
        return best
    }
}
