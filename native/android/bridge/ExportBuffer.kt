package com.skyapp.skyledger.bridge

import java.io.Closeable
import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.Base64

private const val CHUNK_LIMIT = 512 * 1024
private const val FILE_LIMIT = 128L * 1024 * 1024
private val exportId = Regex("[0-9a-f]{32}")
private val mediaType = Regex("[a-z0-9.+_-]+/[a-z0-9.+_-]+")

// Confined to the export worker. Never use a caller-supplied path or keep a
// named copy of a backup around, even if the process dies during the picker.
internal class ExportBuffer(private val directory: File) : Closeable {
    data class Target(val name: String, val mimeType: String)
    private class Transfer(val id: String?, val name: String, val mimeType: String, val file: RandomAccessFile) {
        var next = 0
        var complete = false
    }

    private var active: Transfer? = null
    val ready get() = active?.complete == true

    private fun openBuffer(): RandomAccessFile {
        val temp = File.createTempFile("ledger-", ".tmp", directory)
        val file = RandomAccessFile(temp, "rw")
        if (!temp.delete()) {
            file.close()
            error("无法创建私有临时文件")
        }
        return file
    }

    fun append(
        name: String?, mimeType: String?, base64: String?,
        id: String? = null, index: Int? = null, last: Boolean? = null
    ): Target? {
        val current = active
        check(current == null || (!current.complete && current.id == id))
        try {
            if (id == null) require(index == null && last == null)
            else require(exportId.matches(id) && index == (current?.next ?: 0) && last != null)
            require(!name.isNullOrBlank() && name.toByteArray().size <= 255 && name == name.trim() && !name.startsWith('.'))
            require(name.none { it.isISOControl() || it == '/' || it == '\\' || it == ':' })
            require(mimeType != null && mimeType.toByteArray().size <= 255)
            val type = mimeType.substringBefore(';').trim().lowercase()
            require(mediaType.matches(type))
            require(current == null || (current.name == name && current.mimeType == mimeType))
            require(!base64.isNullOrEmpty() && base64.length <= (CHUNK_LIMIT + 2) / 3 * 4 && base64.length % 4 == 0)
            val bytes = Base64.getDecoder().decode(base64)
            require(bytes.size <= CHUNK_LIMIT)
            val transfer = current ?: Transfer(id, name, mimeType, openBuffer()).also { active = it }
            val size = transfer.file.length() + bytes.size
            require(size <= FILE_LIMIT && (last != false || size < FILE_LIMIT))
            transfer.file.write(bytes)
            transfer.next++
            transfer.complete = last != false
            return if (transfer.complete) Target(name, type) else null
        } catch (e: Exception) {
            close()
            throw e
        }
    }

    fun abort(id: String?) {
        require(id != null && exportId.matches(id))
        if (active?.id == id) close()
    }

    fun writeTo(openOutput: () -> OutputStream?) {
        val source = checkNotNull(active).also { check(it.complete) }.file
        use {
            checkNotNull(openOutput()).use { output ->
                source.seek(0)
                val chunk = ByteArray(64 * 1024)
                while (true) {
                    val count = source.read(chunk)
                    if (count == -1) break
                    output.write(chunk, 0, count)
                }
                output.flush()
            }
        }
    }

    override fun close() {
        val previous = active
        active = null
        previous?.file?.close()
    }
}
