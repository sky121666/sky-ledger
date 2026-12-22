import android.content.SharedPreferences
import com.skyapp.skyledger.notification.PaymentNotificationParser.Payment
import com.skyapp.skyledger.notification.PendingPayments
import java.lang.reflect.Proxy

private fun memoryStore(commit: () -> Boolean = { true }): SharedPreferences {
    val data = mutableMapOf<String, Any>()
    val editor = Proxy.newProxyInstance(SharedPreferences.Editor::class.java.classLoader,
        arrayOf(SharedPreferences.Editor::class.java)) { self, method, args ->
        when (method.name) {
            "putString", "putLong" -> self.also { data[args[0] as String] = args[1] }
            "remove" -> self.also { data.remove(args[0] as String) }
            "apply" -> null
            "commit" -> commit()
            else -> error(method.name)
        }
    }
    return Proxy.newProxyInstance(SharedPreferences::class.java.classLoader,
        arrayOf(SharedPreferences::class.java)) { _, method, args ->
        when (method.name) {
            "getString", "getLong" -> data[args[0] as String] ?: args[1]
            "edit" -> editor
            else -> error(method.name)
        }
    } as SharedPreferences
}

fun main() {
    val store = memoryStore()
    val a = "https://server-a.invalid:1"
    val b = "https://server-b.invalid:1"
    val c = "https://server-b.invalid:2"
    val legacy = """[{"hash":"legacy"}]"""
    store.edit().putString("queue", legacy).putString("seen", "first").apply()
    fun add(id: String, time: Long = System.currentTimeMillis(), originalTime: Long = time) =
        PendingPayments.add(store, Payment(1850, "测试商户", id), "fixture", time, originalTime)
    fun ids(scope: String): List<String> {
        val batch = PendingPayments.peek(store, scope)
        return (0 until batch.length()).map { batch.getJSONObject(it).getString("hash") }
    }

    add("guest")
    PendingPayments.bind(store, a)
    check(ids(a).isEmpty())
    check(store.getString("queue", null) == legacy)
    add("first")
    add("first")
    check(ids(a) == listOf("first"))
    check(ids(a) == listOf("first"))
    add("second")
    PendingPayments.ack(store, a, setOf("first"))
    PendingPayments.ack(store, a, setOf("first"))
    add("first")
    check(ids(a) == listOf("second"))

    PendingPayments.bind(store, "")
    add("guest")
    check(runCatching { ids(a) }.isFailure)
    PendingPayments.bind(store, b)
    add("delayed", 1L)
    add("first", originalTime = 1L)
    check(ids(b).isEmpty())
    add("second")
    check(ids(b) == listOf("second"))
    check(runCatching { PendingPayments.ack(store, a, setOf("second")) }.isFailure)
    PendingPayments.bind(store, c)
    check(ids(c).isEmpty())
    add("third")
    PendingPayments.bind(store, a)
    check(ids(a) == listOf("second"))
    PendingPayments.ack(store, a, setOf("second"))
    check(ids(a).isEmpty())
    PendingPayments.bind(store, b)
    check(ids(b) == listOf("second"))
    PendingPayments.bind(store, c)
    check(ids(c) == listOf("third"))
    repeat(99) { add("fill-$it") }
    val full = ids(c)
    check(full.size == 100)
    add("overflow")
    check(ids(c) == full)
    PendingPayments.ack(store, c, setOf("third"))
    add("overflow")
    check(ids(c).last() == "overflow")

    var commits = 0
    val flaky = memoryStore { ++commits != 2 }
    PendingPayments.bind(flaky, a)
    check(runCatching { PendingPayments.bind(flaky, "") }.isFailure)
    PendingPayments.bind(flaky, "")
    check(commits == 3)
    println("19 payment queue checks passed")
}
