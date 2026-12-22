import com.skyapp.skyledger.bridge.ExportBuffer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.Base64
import kotlin.io.path.createTempDirectory

private const val ID = "0123456789abcdef0123456789abcdef"
private const val OTHER = "abcdabcdabcdabcdabcdabcdabcdabcd"
private const val NAME = "sky-ledger.json"
private const val TYPE = "application/json"
private const val CHUNK = 512 * 1024

private fun b64(value: ByteArray) = Base64.getEncoder().encodeToString(value)
private val sample = b64("账本".toByteArray())

private fun ExportBuffer.start() {
    check(append(NAME, TYPE, sample, ID, 0, false) == null)
}

private fun ExportBuffer.bytes(): ByteArray {
    val result = ByteArrayOutputStream()
    writeTo { result }
    check(!ready)
    return result.toByteArray()
}

fun main() {
    val directory = createTempDirectory("ledger-export-test").toFile()
    var passed = 0
    fun test(title: String, run: ExportBuffer.() -> Unit) {
        ExportBuffer(directory).use { it.run() }
        check(directory.list()!!.isEmpty())
        println("PASS $title")
        passed++
    }

    try {
        test("single file, MIME parameters and UTF-8 bytes") {
            val csv = "\uFEFF商户,金额\r\n商店,18.50\r\n".toByteArray()
            check(append("流水.csv", "text/csv; charset=utf-8", b64(csv)) == ExportBuffer.Target("流水.csv", "text/csv"))
            check(directory.list()!!.isEmpty())
            check(bytes().contentEquals(csv))
        }
        test("binary chunks have independent padding and preserve order") {
            val first = ByteArray(CHUNK) { it.toByte() }
            val tail = byteArrayOf(-1, 0, 9, -128)
            check(append(NAME, TYPE, b64(first), ID, 0, false) == null)
            check(directory.list()!!.isEmpty())
            check(append(NAME, TYPE, b64(tail), ID, 1, true) == ExportBuffer.Target(NAME, TYPE))
            check(bytes().contentEquals(first + tail))
        }
        test("partial files cannot be written") {
            start()
            var opened = false
            check(runCatching { writeTo { opened = true; ByteArrayOutputStream() } }.isFailure)
            check(!opened)
        }
        test("abort clears only its own export and can be repeated") {
            start()
            abort(OTHER)
            check(runCatching { abort("../$ID") }.isFailure)
            check(append(NAME, TYPE, sample, ID, 1, true) != null)
            abort(ID)
            abort(ID)
            check(!ready)
            check(runCatching { append(NAME, TYPE, sample, ID, 1, true) }.isFailure)
            start()
        }
        test("unrelated calls cannot replace a partial or completed transfer") {
            start()
            check(runCatching { append(NAME, TYPE, sample, OTHER, 0, false) }.isFailure)
            check(runCatching { append(NAME, TYPE, sample) }.isFailure)
            append(NAME, TYPE, sample, ID, 1, true)
            check(runCatching { append(NAME, TYPE, sample, ID, 2, true) }.isFailure)
            check(bytes().contentEquals("账本账本".toByteArray()))
        }
        test("malformed requests fail before creating files") {
            check(runCatching { append("../file", TYPE, sample) }.isFailure)
            check(runCatching { append(".hidden", TYPE, sample) }.isFailure)
            check(runCatching { append("账".repeat(86), TYPE, sample) }.isFailure)
            check(runCatching { append(NAME, "invalid", sample) }.isFailure)
            check(runCatching { append(NAME, TYPE, "###=") }.isFailure)
            check(runCatching { append(NAME, TYPE, "") }.isFailure)
            check(runCatching { append(NAME, TYPE, sample, ID.uppercase(), 0, true) }.isFailure)
            check(runCatching { append(NAME, TYPE, sample, ID, 0, null) }.isFailure)
            check(runCatching { append(NAME, TYPE, sample, null, 0, true) }.isFailure)
            check(runCatching { append(NAME, TYPE, b64(ByteArray(CHUNK + 1))) }.isFailure)
        }
        for ((title, invalid) in listOf<Pair<String, ExportBuffer.() -> Unit>>(
            "duplicate" to { append(NAME, TYPE, sample, ID, 0, false) },
            "gap" to { append(NAME, TYPE, sample, ID, 2, true) },
            "different name" to { append("other.json", TYPE, sample, ID, 1, true) },
            "different MIME" to { append(NAME, "text/csv", sample, ID, 1, true) },
            "different MIME parameter" to { append(NAME, "$TYPE; charset=gbk", sample, ID, 1, true) },
            "malformed data" to { append(NAME, TYPE, "broken", ID, 1, true) }
        )) test("$title rejects and discards the partial file") {
            start()
            check(runCatching { invalid() }.isFailure)
            start()
        }
        for (stage in listOf("open", "write", "flush", "close")) test("$stage failure propagates and releases the file") {
            append(NAME, TYPE, sample)
            val result = runCatching {
                writeTo {
                    if (stage == "open") null else object : OutputStream() {
                        override fun write(b: Int) { if (stage == "write") throw IOException() }
                        override fun flush() { if (stage == "flush") throw IOException() }
                        override fun close() { if (stage == "close") throw IOException() }
                    }
                }
            }
            check(result.isFailure && !ready)
            start()
        }
        val full = b64(ByteArray(CHUNK) { 42 })
        test("128 MiB accepted and streamed in full") {
            repeat(256) { check((append(NAME, TYPE, full, ID, it, it == 255) != null) == (it == 255)) }
            var count = 0L
            writeTo {
                object : OutputStream() {
                    override fun write(b: Int) = error("expected bulk writes")
                    override fun write(b: ByteArray, off: Int, len: Int) { count += len }
                }
            }
            check(count == 128L * 1024 * 1024)
        }
        test("128 MiB plus one byte rejected") {
            repeat(255) { append(NAME, TYPE, full, ID, it, false) }
            append(NAME, TYPE, "AA==", ID, 255, false)
            check(runCatching { append(NAME, TYPE, full, ID, 256, true) }.isFailure)
            start()
        }
        test("at the limit another part cannot be promised") {
            repeat(255) { append(NAME, TYPE, full, ID, it, false) }
            check(runCatching { append(NAME, TYPE, full, ID, 255, false) }.isFailure)
            start()
        }
        println("$passed export checks passed")
    } finally {
        directory.deleteRecursively()
    }
}
