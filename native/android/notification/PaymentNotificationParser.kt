package com.skyapp.skyledger.notification

import java.security.MessageDigest

object PaymentNotificationParser {
    data class Payment(val cents: Long, val merchant: String, val hash: String)

    // 与前端 Number.isSafeInteger(amount_cents) 且金额为正的约束一致。
    val validCents = 1L..9_007_199_254_740_991L

    private val sources = setOf(
        "com.tencent.mm", "com.eg.android.AlipayGphone", "com.unionpay",
        "com.icbc", "com.chinamworld.main", "com.android.bankabc", "com.chinamworld.bocmbci",
        "cmb.pb"
    )
    private const val TRANSACTION = "(?:交易|订单|支付|付款|消费|扣款)"
    private const val CANCELLED = """$TRANSACTION(?:已(?:经)?被?)?取消|""" +
        """(?:^|[\s，,。；;：:]|已(?:经)?被?)取消(?=(?:了|本次|该笔|本笔|这笔|自动)?$TRANSACTION|[\s，,。；;！!]|$)"""
    private val rejected = Regex(
        """验证码|失败|退款|收款(?!方)|到账|收入|撤销|支付请求|可享|消费\s*满|""" +
            """$TRANSACTION(?:暂)?未(?:成功|完成|支付|付款|扣款)|未成功(?:支付|付款|扣款)|""" +
            """(?:待|请|未)(?:您)?(?:支付|付款|确认|扣款)|待(?:您|商户|商家)?处理|$CANCELLED"""
    )
    private val spending = Regex("支付成功|付款成功|成功支付|已支付|已付款|成功付款|消费|支出|扣款|付款金额|支付金额|向[^，,。]{1,32}付款")
    private const val NUMBER = """([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"""
    private val amount = Regex("""(?:(?:[¥￥]|人民币|CNY)\s*$NUMBER(\.\d{1,2})?(?![\d.:/年月日时分-]|,\d)|(?<![\d./,-])(?<!\d:)$NUMBER(\.\d{1,2})?\s*元)""")
    private const val PROMOTION = "(?:优惠券(?:抵扣|减免|优惠)?|优惠|立减|折扣|补贴|减免|节省|已省)"
    private const val SUMMARY = """(?:累计|累积)[:：\s]*(?:已|共|实际)?(?:消费|支付|付款|扣款|支出)?"""
    private const val FUTURE = """(?:将|预计|计划|未来|下次|下期|下月|下周|明天|明日|后天|后日)[^，,。;；\n元已]{0,24}?扣款(?!成功|完成)"""
    private const val PAID = "(?:支付|付款|扣款)金额"
    // “明日将扣款，支付金额”整体是预告，同一通知中其他已发生的消费仍可识别。
    private const val NON_TRANSACTION = """(?:$SUMMARY|$FUTURE)(?:[，,：:\s]*$PAID)?"""
    private val amountField = Regex(
        """(?<other>余额|可用额度|原价|商品金额|$PROMOTION|$NON_TRANSACTION)|""" +
            """(?<actual>实付(?:款)?|实际(?:支付|付款|扣款))(?:金额)?[:：\s为]*|""" +
            """(?<paid>$PAID)[:：\s为]*|(?<total>订单金额|合计)|支付|付款|消费|扣款|支出"""
    )
    private val merchant = Regex("""(?:(?:商户|商家)(?:名称|名(?=[:：\s]))?|收款方|向|在)[:：\s]*([^，,。\n;；¥￥]{1,40}?)(?=付款|支付|消费|扣款|[，,。\n;；¥￥]|$)""")
    // 券面额可能写在“优惠券”前面。仅去掉券的到账标记，现金到账仍由 rejected 拦截。
    private val couponOffer = Regex(
        """(?:可享)?消费\s*(?:满\s*[¥￥]?[\d.]+元?\s*(?:即可|可|即)?|[¥￥]?[\d.]+元?\s*即?可)(?:领取|获赠|送|领)[^，,。；;\n]{0,16}优惠券"""
    )
    private val couponArrival = Regex("""优惠券\s*(?:已)?到账""")
    private val couponSuffix = Regex("""\s*(?:的)?优惠券""")
    private val promotion = Regex(PROMOTION)

    private fun paidAmount(text: String): MatchResult? {
        val marker = spending.find(text) ?: return null
        // 先查整条通知，实付优先于支付金额。明示金额无效时不回退到订单原价。
        val fields = amountField.findAll(text).toList()
        val direct = fields.firstOrNull { it.groups["actual"] != null }
            ?: fields.firstOrNull { it.groups["paid"] != null }
        if (direct != null) return amount.matchAt(text, direct.range.last + 1)

        var fallback: MatchResult? = null
        val discounted = promotion.containsMatchIn(text)
        var index = 0
        for (value in amount.findAll(text)) {
            // 仅看相邻金额之间最后一个字段。「余额支付」是支付方式，「账户余额」是余额。
            var label: MatchResult? = null
            while (index < fields.size && fields[index].range.last < value.range.first) label = fields[index++]
            if (couponSuffix.matchesAt(text, value.range.last + 1)) continue
            if (label?.groups?.get("other") != null) continue
            if (discounted && label?.groups?.get("total") != null) continue
            if (value.range.first > marker.range.last) return value
            if (fallback == null) fallback = value
        }
        return fallback
    }

    fun parse(source: String, text: String, identity: String): Payment? {
        if (source !in sources) return null
        val paymentText = if ("优惠券" in text) couponOffer.replace(text, "优惠券") else text
        if (rejected.containsMatchIn(couponArrival.replace(paymentText, "优惠券"))) return null
        val match = paidAmount(paymentText) ?: return null
        val g = match.groupValues
        val number = (g[1] + g[2] + g[3] + g[4]).replace(",", "")
        val cents = runCatching { number.toBigDecimal().movePointRight(2).longValueExact() }.getOrNull() ?: return null
        if (cents !in validCents) return null
        val name = merchant.findAll(paymentText).map { it.groupValues[1].trim() }
            .firstOrNull { it.isNotEmpty() && !promotion.matchesAt(it, 0) && !amount.containsMatchIn(it) }.orEmpty()
        val hash = MessageDigest.getInstance("SHA-1")
            .digest("$source|$identity|$cents|$name".toByteArray())
            .joinToString("") { "%02x".format(it) }
        return Payment(cents, name, hash)
    }
}
