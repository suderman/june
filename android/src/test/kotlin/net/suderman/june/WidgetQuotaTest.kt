package net.suderman.june

import net.suderman.june.WidgetQuota.Window
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetQuotaTest {
    @Test fun countdownUsesOnlyTheReportedInstant() {
        val now = 1234567890000L
        assertEquals("—", WidgetQuota.countdown(null, now))
        assertEquals("4h 12m", WidgetQuota.countdown(now + 252 * 60000, now))
        assertEquals("2d 3h", WidgetQuota.countdown(now + 51 * 3600000L, now))
        assertEquals("23h 59m", WidgetQuota.countdown(now + 86400000 - 1, now))
        assertEquals("59m", WidgetQuota.countdown(now + 3599999, now))
        assertEquals("<1m", WidgetQuota.countdown(now + 1, now))
        assertEquals("Elapsed", WidgetQuota.countdown(now, now))
        assertEquals("Elapsed", WidgetQuota.countdown(now - 1, now))
    }

    @Test fun capacityOrderAliasesAndIndependentWindows() {
        val agents = JSONObject("""{"generatedAt":1000000,"accounts":[
            {"harness":"codex","accounts":[
                {"account":"codex1","label":"home","spends":"a","weekly":82.5,"hours":2.5,"five":34.6,"fiveResetAt":1234},
                {"account":"codex2","spends":"b","weekly":0,"hours":168,"resetUnknown":true,"five":0,"reason":"5 hour at 0%","fiveResetAt":5678}]},
            {"harness":"pi","accounts":[{"spends":"b"},{"spends":"a"}]},
            {"harness":"agy","accounts":[{"account":"agy1","weeklyUnread":true,"weekly":40,"hours":5,"five":40,"fiveHours":5,"stale":true}]}
        ]}""")
        assertEquals(listOf(
            WidgetQuota.Row("codex · home", Window(83, 10000000L), Window(35, 1234000L), false),
            WidgetQuota.Row("codex2", Window(0, null), Window(0, 5678000L), false),
            WidgetQuota.Row("agy1", Window(null, null), Window(40, null), true),
        ), WidgetQuota.rows(agents))
        agents.remove("generatedAt")
        assertEquals(Window(83, null), WidgetQuota.rows(agents).first().week)
        assertEquals(emptyList<WidgetQuota.Row>(), WidgetQuota.rows(JSONObject()))
    }
}
