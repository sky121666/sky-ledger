package com.skyapp.personalledger.notification

import java.security.MessageDigest

object PaymentNotificationParser {
    data class Payment(val cents: Long, val merchant: String, val hash: String)

    private val sources = setOf(
        "com.tencent.mm", "com.eg.android.AlipayGphone", "com.unionpay",
        "com.icbc", "com.chinamworld.main", "com.android.bankabc", "com.chinamworld.bocmbci",
        "cmb.pb"
    )
    private val rejected = Regex("验证码|待支付|待付款|失败|退款|收款|到账|收入|撤销|优惠券|支付请求|请支付|待扣款")
    private val spending = Regex("支付成功|付款成功|成功支付|已支付|已付款|成功付款|消费|支出|扣款|付款金额|支付金额|向[^，,。]{1,32}付款")
    private const val NUMBER = """([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"""
    private val amount = Regex("""(?:(?:[¥￥]|人民币|CNY)\s*$NUMBER(\.\d{1,2})?(?![\d.:/年月日时分-]|,\d)|(?<![\d.:/,-])$NUMBER(\.\d{1,2})?\s*元)""")
    private val merchant = Regex("""(?:商户(?:名称)?|收款方|商家|向|在)[:：\s]*([^，,。\n;；¥￥]{1,40}?)(?=付款|支付|消费|[，,。\n;；¥￥]|$)""")

    fun parse(source: String, text: String, identity: String): Payment? {
        if (source !in sources || rejected.containsMatchIn(text.replace("收款方", ""))) return null
        val marker = spending.find(text) ?: return null
        val body = text.substringBefore("余额").substringBefore("可用额度")
        val match = amount.find(body, marker.range.last + 1) ?: amount.find(body) ?: return null
        val g = match.groupValues
        val number = (g[1] + g[2] + g[3] + g[4]).replace(",", "")
        val cents = runCatching { number.toBigDecimal().movePointRight(2).longValueExact() }.getOrNull() ?: return null
        if (cents <= 0) return null
        val name = merchant.find(text)?.groupValues?.get(1)?.trim().orEmpty()
        val hash = MessageDigest.getInstance("SHA-1")
            .digest("$source|$identity|$cents|$name".toByteArray())
            .joinToString("") { "%02x".format(it) }
        return Payment(cents, name, hash)
    }
}
