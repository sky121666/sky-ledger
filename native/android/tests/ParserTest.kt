import com.skyapp.skyledger.notification.PaymentNotificationParser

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
    checkNotices(listOf(
        Notice("支付成功，使用优惠券，实付10元", 1000),
        Notice("支付成功，使用优惠券5元，实付10元", 1000),
        Notice("支付成功，订单金额15元，优惠券抵扣5元，实付10元", 1000),
        Notice("支付成功 18.50元，赠送5元优惠券", 1850),
        Notice("支付成功 18.50元，5元优惠券已到账", 1850),
        Notice("支付成功，优惠券抵扣5元"),
        Notice("您有一张10元优惠券待领取"),
        Notice("消费满50元送10元优惠券"),
        Notice("消费50元可领取10元优惠券"),
        Notice("已消费18.50元送5元优惠券", 1850),
        Notice("支付成功 18.50元，消费满50元送10元优惠券", 1850),
        Notice("支付成功，10元优惠券已到账，另有收入到账100元"),
        Notice("消费提醒，10元优惠券已到账"),
        Notice("消费提醒，10元优惠券即将过期"),
        Notice("消费提醒，领取10元优惠券"),
        Notice("扣款未成功，金额10元"),
        Notice("支付未成功，实付10元"),
        Notice("付款暂未完成，10元"),
        Notice("订单未支付，应付10元"),
        Notice("未成功扣款10元")
    ))
    checkNotices(listOf(
        Notice("余额支付成功 ￥18.50", 1850),
        Notice("可用额度800元，消费20元", 2000),
        Notice("余额宝付款成功 5元", 500),
        Notice("支付成功 余额支付 18.50元", 1850),
        Notice("已支付18.50元，商家优惠2.00元", 1850),
        Notice("已支付，优惠2元，实付18.50元", 1850),
        Notice("你已成功支付，原价19元，实付18.50元", 1850),
        Notice("支付成功\n商品金额20.00元，优惠1.50元，实付18.50元", 1850),
        Notice("您的付款码可享消费满50元减5元"),
        Notice("您有一笔消费待确认，金额 100元"),
        Notice("支付成功 ￥18.50，余额100元", 1850),
        Notice("消费20元，可用额度800元", 2000),
        Notice("支付成功 ￥18.50\n收款方：便利店", 1850, "便利店"),
        Notice("支付成功\n收款方：便利店\n支付金额：18.50元", 1850, "便利店")
    ))
    checkNotices(listOf(
        Notice("支付成功，账户余额为100元"),
        Notice("消费提醒，可用额度：人民币100元"),
        Notice("余额100元，付款成功"),
        Notice("账户余额：100元\n余额宝支付成功18.50元，剩余余额81.50元", 1850),
        Notice("支付成功，原价19元，优惠0.50元"),
        Notice("支付成功，商品金额20元，优惠1.50元，支付金额18.50元", 1850),
        Notice("已支付20元，实际支付金额:18.50元，优惠1.50元", 1850),
        Notice("付款成功，优惠2元，实付金额：￥1,234.50", 123450),
        Notice("已支付20元，实付0元"),
        Notice("已支付20元，实付1.234元"),
        Notice("支付成功，商家优惠2元，收款方：便利店\n实付18.50元", 1850, "便利店"),
        Notice("18.50元 支付成功，余额40元", 1850),
        Notice("消费满50元减5元"),
        Notice("消费100元待您确认"),
        Notice("尚未支付，支付金额100元")
    ))
    checkNotices(listOf(
        Notice("您有一笔消费 100元，待支付"),
        Notice("您有一笔消费 100元，待处理"),
        Notice("付款已取消，支付金额18.50元"),
        Notice("您有一笔消费 100元，已取消"),
        Notice("消费提醒，剩余额度2000元"),
        Notice("明日将自动扣款18.50元"),
        Notice("微信支付\n本月累计消费500元"),
        Notice("消费提醒：您在便利店消费18.50元，可用余额100元", 1850, "便利店"),
        Notice("支付成功，订单金额25元，商家优惠5元，支付金额20元", 2000),
        Notice("已支付18.50元，实际支付20元", 2000),
        Notice("支付成功，合计20元，优惠5元，付款金额15元", 1500),
        Notice("支付成功，订单金额20.00元，优惠2.00元，实付18元", 1800),
        Notice("支付成功，商家优惠2.00元，您共节省5.00元，付款金额18.50元", 1850),
        Notice("消费 123456789012345.67元"),
        Notice("您于12月22日12:35向测试门店付款1,234.50元", 123450, "测试门店"),
        Notice("支付成功，订单金额25元商家优惠5元支付金额20元", 2000),
        Notice("已支付25元，支付金额20元，实际扣款为￥18.50", 1850),
        Notice("支付成功，25元，商家优惠5元，支付金额：￥20.00", 2000),
        Notice("支付成功，合计20元，优惠5元，付款金额0元"),
        Notice("支付成功，合计20元，付款金额1.234元"),
        Notice("支付成功，订单金额25元，商家优惠5元"),
        Notice("支付成功，您共节省5元"),
        Notice("支付成功，节省5元，余额支付18.50元", 1850),
        Notice("支付成功，合计18.50元", 1850),
        Notice("交易取消，消费金额20元"),
        Notice("消费 18.50元，待您处理"),
        Notice("将于12月23日自动扣款，金额18.50元"),
        Notice("下次扣款金额：18.50元"),
        Notice("明天扣款100元"),
        Notice("预计扣款50元"),
        Notice("本月累计支付金额：500元"),
        Notice("本月消费累计500元"),
        Notice("本月累计消费500元，本次消费20元", 2000),
        Notice("消费20元，本月累计消费500元", 2000),
        Notice("已扣款18.50元，下次扣款金额20元", 1850),
        Notice("本次自动扣款成功18.50元", 1850),
        Notice("支付成功 18.50元，如需取消请联系客服", 1850),
        Notice("支付成功，收款方：便利店，支付金额￥90,071,992,547,409.91", 9007199254740991L, "便利店"),
        Notice("消费90,071,992,547,409.92元"),
        Notice("支付成功，订单金额20元，支付金额90071992547409.92元"),
        Notice("交易状态：取消，支付金额18.50元"),
        Notice("消费18.50元，取消"),
        Notice("您已取消这笔付款，支付金额18.50元"),
        Notice("支付成功，您已取消自动续费，实付金额18.50元", 1850),
        Notice("您有一笔消费，待商户处理，金额18.50元"),
        Notice("本月累计 消费金额500元"),
        Notice("本月累计：支付金额500元"),
        Notice("下月自动扣款18.50元"),
        Notice("未来扣款金额18.50元"),
        Notice("明日将自动扣款，支付金额18.50元"),
        Notice("已支付15元，预计下月扣款，付款金额20元", 1500),
        Notice("本月累计消费，支付金额500元"),
        Notice("明日将自动扣款20元，本次消费18.50元", 1850),
        Notice("本次消费18.50元，如需取消支付请联系客服", 1850),
        Notice("交易成功，消费20元，请处理您的积分", 2000),
        Notice("将军餐厅已扣款18.50元", 1850),
        Notice("在明日超市扣款成功18.50元", 1850, "明日超市"),
        Notice("支付成功，合计20元，优惠5元，支付金额为人民币15元，商户名：便利店", 1500, "便利店"),
        Notice("您尾号1234的卡于12月22日12:35在街角超市消费人民币1,234.50元，余额2,000元", 123450, "街角超市", "com.icbc")
    ))
}

private data class Notice(
    val text: String, val cents: Long? = null, val merchant: String = "", val source: String = "com.eg.android.AlipayGphone"
)

private fun checkNotices(cases: List<Notice>) {
    val failures = cases.mapNotNull { case ->
        val result = runCatching {
            PaymentNotificationParser.parse(case.source, case.text, "fixture")
        }
        val payment = result.getOrNull()
        if (result.isSuccess && payment?.cents == case.cents && payment?.merchant.orEmpty() == case.merchant) null
        else "$case -> ${result.exceptionOrNull() ?: payment}"
    }
    check(failures.isEmpty()) { "${failures.size}/${cases.size} failed\n" + failures.joinToString("\n") }
    println("${cases.size} notification checks passed")
}
