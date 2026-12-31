package app.finedesk.client

import org.json.JSONObject
import org.webrtc.DataChannel
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets

object RemoteInput {
    const val CHANNEL = "input"

    fun pointer(action: String, x: Float, y: Float, button: String = "left"): JSONObject {
        return JSONObject()
            .put("v", 1)
            .put("kind", "pointer")
            .put("action", action)
            .put("button", button)
            .put("x", x.coerceIn(0f, 1f).toDouble())
            .put("y", y.coerceIn(0f, 1f).toDouble())
    }

    fun wheel(x: Float, y: Float, dx: Float, dy: Float): JSONObject {
        return JSONObject()
            .put("v", 1)
            .put("kind", "wheel")
            .put("x", x.coerceIn(0f, 1f).toDouble())
            .put("y", y.coerceIn(0f, 1f).toDouble())
            .put("dx", dx.toDouble())
            .put("dy", dy.toDouble())
    }

    fun key(action: String, key: String): JSONObject {
        return JSONObject()
            .put("v", 1)
            .put("kind", "key")
            .put("action", action)
            .put("key", key)
    }

    fun text(value: String): JSONObject {
        return JSONObject()
            .put("v", 1)
            .put("kind", "text")
            .put("text", value)
    }

    fun phonePointer(phase: String, x: Float, y: Float): JSONObject {
        return JSONObject()
            .put("kind", "pointer")
            .put("phase", phase)
            .put("x", x.coerceIn(0f, 1f).toDouble())
            .put("y", y.coerceIn(0f, 1f).toDouble())
    }

    fun phoneKey(key: String): JSONObject {
        return JSONObject().put("kind", "key").put("key", key)
    }

    fun phoneNav(key: String): JSONObject {
        return JSONObject().put("kind", "nav").put("key", key)
    }

    fun tapKey(channel: DataChannel?, key: String) {
        send(channel, key("down", key))
        send(channel, key("up", key))
    }

    fun send(channel: DataChannel?, payload: JSONObject): Boolean {
        if (channel == null || channel.state() != DataChannel.State.OPEN) {
            return false
        }
        val bytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
        return channel.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
    }

    fun mapToVideo(
        viewX: Float,
        viewY: Float,
        viewWidth: Int,
        viewHeight: Int,
        videoWidth: Int,
        videoHeight: Int,
    ): Pair<Float, Float>? {
        if (viewWidth <= 0 || viewHeight <= 0) {
            return null
        }
        if (videoWidth <= 0 || videoHeight <= 0) {
            return Pair(
                (viewX / viewWidth).coerceIn(0f, 1f),
                (viewY / viewHeight).coerceIn(0f, 1f),
            )
        }
        val viewAspect = viewWidth.toFloat() / viewHeight.toFloat()
        val videoAspect = videoWidth.toFloat() / videoHeight.toFloat()
        val contentWidth: Float
        val contentHeight: Float
        val offsetX: Float
        val offsetY: Float
        if (viewAspect > videoAspect) {
            contentHeight = viewHeight.toFloat()
            contentWidth = contentHeight * videoAspect
            offsetX = (viewWidth - contentWidth) / 2f
            offsetY = 0f
        } else {
            contentWidth = viewWidth.toFloat()
            contentHeight = contentWidth / videoAspect
            offsetX = 0f
            offsetY = (viewHeight - contentHeight) / 2f
        }
        val x = (viewX - offsetX) / contentWidth
        val y = (viewY - offsetY) / contentHeight
        if (x < 0f || x > 1f || y < 0f || y > 1f) {
            return null
        }
        return Pair(x, y)
    }
}
