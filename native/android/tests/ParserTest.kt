import com.skyapp.personalledger.notification.PaymentNotificationParser

fun main() {
    fun parse(text: String, source: String = "com.tencent.mm") =
        PaymentNotificationParser.parse(source, text, "same")
    val sample = "12月19日 09:10 向便利店付款12.34元"
    val result = checkNotNull(parse(sample))
    check(result.cents == 1234L && result.merchant == "便利店")
    check(result.hash.length == 40 && result.hash == parse(sample)?.hash)
    check(parse("支付成功 ￥1,234.56", "com.eg.android.AlipayGphone")?.cents == 123456L)
    check(parse("消费人民币0.01元，余额1234元", "com.icbc")?.cents == 1L)
    check(parse("付款成功 5元", "com.unionpay")?.cents == 500L)
    check(parse(sample, "other") == null)
    listOf("支付成功 2026-12-19 18:30", "消费 12:30元", "消费 12月19日，余额88元",
        "支付成功 ￥2026-12-19", "消费 1.234元", "支付成功 0元", "支付失败 5元",
        "支付成功 退款5元", "支付成功 999999999999999999999元").forEach { check(parse(it) == null) { it } }
    println("15 parser checks passed")
}
