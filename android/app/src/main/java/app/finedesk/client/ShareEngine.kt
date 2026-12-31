package app.finedesk.client

import android.util.Base64
import org.json.JSONObject
import org.webrtc.DataChannel
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets

class ShareEngine(
    private val folder: FolderStore,
    var filesAllowed: Boolean,
    var clipboardAllowed: Boolean,
) {
    var pendingClipboard: String = ""
        private set
    var wroteClipboard: Boolean = false
        private set
    var onListing: ((String, List<FolderEntry>) -> Unit)? = null
    var onClipboardPending: ((String) -> Unit)? = null
    var onStatus: ((String) -> Unit)? = null
    private var incoming: Incoming? = null
    private var outgoing: Incoming? = null

    fun setAllowed(files: Boolean, clipboard: Boolean) {
        filesAllowed = files
        clipboardAllowed = clipboard
        if (!files) {
            incoming = null
            outgoing = null
        }
        if (!clipboard) {
            pendingClipboard = ""
            wroteClipboard = false
        }
    }

    fun list(channel: DataChannel?, id: String, path: String) {
        if (!filesAllowed) return
        send(channel, JSONObject().put("v", 1).put("kind", "list").put("id", id).put("path", path))
    }

    fun pull(channel: DataChannel?, id: String, path: String) {
        if (!filesAllowed) return
        outgoing = Incoming(id = id, name = path.substringAfterLast("/"), size = 0, dir = "")
        send(channel, JSONObject().put("v", 1).put("kind", "pull").put("id", id).put("path", path))
    }

    fun push(channel: DataChannel?, id: String, localName: String, destDir: String) {
        if (!filesAllowed) return
        val bytes = folder.read(localName) ?: return
        val name = folder.sanitizeName(localName.substringAfterLast("/")) ?: return
        send(
            channel,
            JSONObject()
                .put("v", 1)
                .put("kind", "push")
                .put("id", id)
                .put("path", destDir)
                .put("name", name)
                .put("size", bytes.size),
        )
        sendChunks(channel, id, bytes)
        send(channel, JSONObject().put("v", 1).put("kind", "done").put("id", id))
    }

    fun copy(channel: DataChannel?, id: String, text: String) {
        if (!clipboardAllowed) return
        if (text.isEmpty() || text.length > MAX_CLIPBOARD) return
        send(channel, JSONObject().put("v", 1).put("kind", "copy").put("id", id).put("text", text))
    }

    fun paste(): String? {
        if (!clipboardAllowed || pendingClipboard.isEmpty()) return null
        wroteClipboard = true
        return pendingClipboard
    }

    fun handleFiles(channel: DataChannel?, text: String) {
        if (!filesAllowed) {
            send(channel, JSONObject().put("v", 1).put("kind", "error").put("id", "denied").put("reason", "consent_required"))
            return
        }
        val message = try {
            JSONObject(text)
        } catch (_: Exception) {
            return
        }
        if (message.optInt("v") != 1) return
        val id = message.optString("id")
        when (message.optString("kind")) {
            "list" -> {
                val listed = folder.list(message.optString("path"))
                if (listed == null) {
                    send(channel, JSONObject().put("v", 1).put("kind", "error").put("id", id).put("reason", "bad_path"))
                } else {
                    send(
                        channel,
                        JSONObject()
                            .put("v", 1)
                            .put("kind", "list_ok")
                            .put("id", id)
                            .put("path", listed.first)
                            .put("entries", FolderStore.entriesJson(listed.second)),
                    )
                }
            }
            "list_ok" -> {
                val entries = mutableListOf<FolderEntry>()
                val array = message.optJSONArray("entries")
                if (array != null) {
                    for (index in 0 until array.length()) {
                        val item = array.optJSONObject(index) ?: continue
                        val name = folder.sanitizeName(item.optString("name")) ?: continue
                        entries.add(FolderEntry(name, item.optBoolean("dir"), item.optLong("size")))
                    }
                }
                onListing?.invoke(message.optString("path"), entries)
            }
            "pull" -> {
                val path = folder.sanitizeRel(message.optString("path"))
                val bytes = if (path == null) null else folder.read(path)
                if (bytes == null || path == null) {
                    send(channel, JSONObject().put("v", 1).put("kind", "error").put("id", id).put("reason", "missing"))
                    return
                }
                val name = path.substringAfterLast("/")
                send(
                    channel,
                    JSONObject().put("v", 1).put("kind", "pull_ok").put("id", id).put("name", name).put("size", bytes.size),
                )
                sendChunks(channel, id, bytes)
                send(channel, JSONObject().put("v", 1).put("kind", "done").put("id", id))
            }
            "pull_ok" -> {
                outgoing = Incoming(id, message.optString("name"), message.optInt("size"), "")
            }
            "push" -> {
                val dir = folder.sanitizeRel(message.optString("path")) ?: return
                val name = folder.sanitizeName(message.optString("name")) ?: return
                val size = message.optInt("size")
                if (size < 0 || size > FolderStore.MAX_FILE_BYTES) return
                incoming = Incoming(id, name, size, dir)
                send(channel, JSONObject().put("v", 1).put("kind", "push_ok").put("id", id))
            }
            "chunk" -> {
                val target = when {
                    incoming?.id == id -> incoming
                    outgoing?.id == id -> outgoing
                    else -> null
                } ?: return
                val offset = message.optInt("offset")
                if (offset != target.received) return
                val bytes = try {
                    Base64.decode(message.optString("data"), Base64.DEFAULT)
                } catch (_: Exception) {
                    return
                }
                if (bytes.isEmpty() || bytes.size > FolderStore.CHUNK_BYTES) return
                target.chunks.add(bytes)
                target.received += bytes.size
            }
            "done" -> {
                if (incoming?.id == id) {
                    val target = incoming ?: return
                    incoming = null
                    val bytes = concat(target)
                    val name = folder.sanitizeName(target.name) ?: return
                    if (folder.write(target.dir, name, bytes)) {
                        onStatus?.invoke("Saved $name in the chosen folder.")
                    }
                    return
                }
                if (outgoing?.id == id) {
                    val target = outgoing ?: return
                    outgoing = null
                    val bytes = concat(target)
                    val name = folder.sanitizeName(target.name) ?: return
                    if (folder.write("", name, bytes)) {
                        onStatus?.invoke("Saved $name in the chosen folder.")
                    }
                }
            }
            "error" -> onStatus?.invoke("File error: ${message.optString("reason")}")
        }
    }

    fun handleClipboard(channel: DataChannel?, text: String) {
        if (!clipboardAllowed) return
        val message = try {
            JSONObject(text)
        } catch (_: Exception) {
            return
        }
        if (message.optInt("v") != 1) return
        if (message.optString("kind") == "copy") {
            val value = message.optString("text")
            if (value.isEmpty() || value.length > MAX_CLIPBOARD) return
            pendingClipboard = value
            wroteClipboard = false
            send(channel, JSONObject().put("v", 1).put("kind", "copy_ack").put("id", message.optString("id")))
            onClipboardPending?.invoke(value)
        }
    }

    private fun sendChunks(channel: DataChannel?, id: String, bytes: ByteArray) {
        var offset = 0
        while (offset < bytes.size) {
            val end = minOf(bytes.size, offset + FolderStore.CHUNK_BYTES)
            val slice = bytes.copyOfRange(offset, end)
            send(
                channel,
                JSONObject()
                    .put("v", 1)
                    .put("kind", "chunk")
                    .put("id", id)
                    .put("offset", offset)
                    .put("data", Base64.encodeToString(slice, Base64.NO_WRAP)),
            )
            offset = end
        }
    }

    private fun concat(target: Incoming): ByteArray {
        val out = ByteArray(target.received)
        var offset = 0
        for (chunk in target.chunks) {
            System.arraycopy(chunk, 0, out, offset, chunk.size)
            offset += chunk.size
        }
        return out
    }

    private fun send(channel: DataChannel?, payload: JSONObject) {
        if (channel == null || channel.state() != DataChannel.State.OPEN) return
        val bytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
        channel.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
    }

    private data class Incoming(
        val id: String,
        val name: String,
        val size: Int,
        val dir: String,
        val chunks: MutableList<ByteArray> = mutableListOf(),
        var received: Int = 0,
    )

    companion object {
        const val FILES_CHANNEL = "files"
        const val CLIPBOARD_CHANNEL = "clipboard"
        const val MAX_CLIPBOARD = 64 * 1024

        fun decode(buffer: DataChannel.Buffer?): String? {
            if (buffer == null || buffer.binary) return null
            val bytes = ByteArray(buffer.data.remaining())
            buffer.data.get(bytes)
            return String(bytes, StandardCharsets.UTF_8)
        }
    }
}
