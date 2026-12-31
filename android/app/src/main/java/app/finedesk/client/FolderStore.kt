package app.finedesk.client

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class FolderEntry(
    val name: String,
    val dir: Boolean,
    val size: Long,
)

class FolderStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("finedesk_folder", Context.MODE_PRIVATE)

    fun defaultDir(): File {
        val dir = File(context.getExternalFilesDir(null) ?: context.filesDir, "FineDesk")
        dir.mkdirs()
        return dir
    }

    fun treeUri(): Uri? {
        val raw = prefs.getString("tree", "").orEmpty()
        return if (raw.isBlank()) null else Uri.parse(raw)
    }

    fun label(): String {
        val uri = treeUri()
        if (uri != null) {
            val doc = DocumentFile.fromTreeUri(context, uri)
            return doc?.name ?: uri.toString()
        }
        return defaultDir().absolutePath
    }

    fun saveTree(uri: Uri) {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            context.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (_: SecurityException) {
        }
        prefs.edit().putString("tree", uri.toString()).apply()
    }

    fun sanitizeRel(path: String?): String? {
        val raw = (path ?: "").replace('\\', '/').trim()
        if (raw.isEmpty() || raw == ".") return ""
        if (raw.startsWith("/") || raw.contains('\u0000') || raw.matches(Regex("^[A-Za-z]:.*"))) return null
        val parts = mutableListOf<String>()
        for (part in raw.split("/")) {
            if (part.isEmpty() || part == ".") continue
            if (part == ".." || part.contains('\u0000')) return null
            parts.add(part)
        }
        return parts.joinToString("/")
    }

    fun sanitizeName(name: String?): String? {
        val clean = name?.trim().orEmpty()
        if (clean.isEmpty() || clean == "." || clean == ".." || clean.contains('/') || clean.contains('\\') || clean.contains('\u0000')) {
            return null
        }
        if (clean.length > 180) return null
        return clean
    }

    fun list(rel: String?): Pair<String, List<FolderEntry>>? {
        val clean = sanitizeRel(rel) ?: return null
        val uri = treeUri()
        return if (uri != null) listTree(uri, clean) else listFile(clean)
    }

    fun read(rel: String?): ByteArray? {
        val clean = sanitizeRel(rel) ?: return null
        if (clean.isEmpty()) return null
        val uri = treeUri()
        return if (uri != null) readTree(uri, clean) else readFile(clean)
    }

    fun write(dir: String?, name: String?, bytes: ByteArray): Boolean {
        val cleanDir = sanitizeRel(dir) ?: return false
        val cleanName = sanitizeName(name) ?: return false
        if (bytes.size > MAX_FILE_BYTES) return false
        val uri = treeUri()
        return if (uri != null) writeTree(uri, cleanDir, cleanName, bytes) else writeFile(cleanDir, cleanName, bytes)
    }

    fun localFiles(): List<FolderEntry> {
        return list("")?.second?.filter { !it.dir } ?: emptyList()
    }

    private fun listFile(rel: String): Pair<String, List<FolderEntry>>? {
        val target = resolveFile(rel) ?: return null
        if (!target.isDirectory) return null
        val entries = target.listFiles()?.sortedBy { it.name }?.take(MAX_LIST)?.map {
            FolderEntry(it.name, it.isDirectory, if (it.isFile) it.length() else 0L)
        } ?: emptyList()
        return rel to entries
    }

    private fun readFile(rel: String): ByteArray? {
        val target = resolveFile(rel) ?: return null
        if (!target.isFile || target.length() > MAX_FILE_BYTES) return null
        return target.readBytes()
    }

    private fun writeFile(dir: String, name: String, bytes: ByteArray): Boolean {
        val folder = resolveFile(dir) ?: return false
        if (!folder.isDirectory) return false
        val target = File(folder, name)
        val root = defaultDir().canonicalFile
        val canonical = target.canonicalFile
        if (canonical != root && !canonical.path.startsWith(root.path + File.separator)) return false
        target.writeBytes(bytes)
        return true
    }

    private fun resolveFile(rel: String): File? {
        val root = defaultDir().canonicalFile
        val target = if (rel.isEmpty()) root else File(root, rel).canonicalFile
        if (target != root && !target.path.startsWith(root.path + File.separator)) return null
        return target
    }

    private fun listTree(uri: Uri, rel: String): Pair<String, List<FolderEntry>>? {
        val dir = resolveTree(uri, rel) ?: return null
        if (!dir.isDirectory) return null
        val entries = dir.listFiles().sortedBy { it.name ?: "" }.take(MAX_LIST).mapNotNull { child ->
            val name = sanitizeName(child.name) ?: return@mapNotNull null
            FolderEntry(name, child.isDirectory, if (child.isFile) child.length() else 0L)
        }
        return rel to entries
    }

    private fun readTree(uri: Uri, rel: String): ByteArray? {
        val file = resolveTree(uri, rel) ?: return null
        if (!file.isFile || file.length() > MAX_FILE_BYTES) return null
        return context.contentResolver.openInputStream(file.uri)?.use { it.readBytes() }
    }

    private fun writeTree(uri: Uri, dir: String, name: String, bytes: ByteArray): Boolean {
        val folder = resolveTree(uri, dir) ?: return false
        if (!folder.isDirectory) return false
        folder.findFile(name)?.delete()
        val created = folder.createFile("application/octet-stream", name) ?: return false
        context.contentResolver.openOutputStream(created.uri)?.use { it.write(bytes) } ?: return false
        return true
    }

    private fun resolveTree(uri: Uri, rel: String): DocumentFile? {
        var current = DocumentFile.fromTreeUri(context, uri) ?: return null
        if (rel.isEmpty()) return current
        for (part in rel.split("/")) {
            current = current.findFile(part) ?: return null
        }
        return current
    }

    companion object {
        const val MAX_FILE_BYTES = 16 * 1024 * 1024
        const val MAX_LIST = 500
        const val CHUNK_BYTES = 12 * 1024

        fun entriesJson(entries: List<FolderEntry>): JSONArray {
            val array = JSONArray()
            entries.forEach { entry ->
                array.put(
                    JSONObject()
                        .put("name", entry.name)
                        .put("dir", entry.dir)
                        .put("size", entry.size),
                )
            }
            return array
        }
    }
}
