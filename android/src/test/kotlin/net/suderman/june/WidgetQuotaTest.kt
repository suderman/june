package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetQuotaTest {
    @Test fun countdownUsesOnlyTheReportedInstant() {
        val now = 1234567890000L
        assertEquals("—", WidgetQuota.countdown(null, now))
        assertEquals("4h 12m", WidgetQuota.countdown(now + 252 * 60000, now))
        assertEquals("59m", WidgetQuota.countdown(now + 3599999, now))
        assertEquals("<1m", WidgetQuota.countdown(now + 1, now))
        assertEquals("Elapsed", WidgetQuota.countdown(now, now))
        assertEquals("Elapsed", WidgetQuota.countdown(now - 1, now))
    }

    @Test fun capacityOrderAliasesAndIndependentWindows() {
        val agents = JSONObject("""{"accounts":[
            {"harness":"codex","accounts":[
                {"account":"codex1","label":"home","spends":"a","weekly":82.5,"fiveResetAt":1234},
                {"account":"codex2","spends":"b","weekly":0,"reason":"5 hour at 0%","fiveResetAt":5678}]},
            {"harness":"pi","accounts":[{"spends":"b"},{"spends":"a"}]},
            {"harness":"agy","accounts":[{"account":"agy1","weeklyUnread":true,"weekly":40,"fiveHours":5,"stale":true}]}
        ]}""")
        assertEquals(listOf(
            WidgetQuota.Row("codex · home", 83, 1234000L, false, false),
            WidgetQuota.Row("codex2", 0, 5678000L, false, true),
            WidgetQuota.Row("agy1", null, null, true, false),
        ), WidgetQuota.rows(agents))
        assertEquals(emptyList<WidgetQuota.Row>(), WidgetQuota.rows(JSONObject()))
    }
}
