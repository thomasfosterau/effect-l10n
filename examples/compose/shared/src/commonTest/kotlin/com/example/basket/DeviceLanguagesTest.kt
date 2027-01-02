package com.example.basket

import com.example.basket.l10n.ChecksL10n
import com.example.basket.l10n.L10n
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.test.runTest

/** Messages on devices whose languages aren't the app's. */
internal class DeviceLanguagesTest {
    private suspend fun items(language: String, count: Int) = L10n.Basket.items(environmentIn(language), count)

    private suspend fun greeting(language: String) = L10n.greeting(environmentIn(language), "Ana")

    private suspend fun days(language: String) = ChecksL10n.Worldwide.numbers(environmentIn(language), 1.0).substringAfterLast(' ')

    @Test
    fun pluralsFollowTheTextRatherThanTheDevice() = runTest {
        // English text on a Korean device, whose own rules only have `other`.
        assertEquals("1 item in your basket", items("ko-KR", 1))
        assertEquals("2 items in your basket", items("ko-KR", 2))
        // French counts 0 as `one`, and 1 000 000 as `many`.
        assertEquals("1,000,000 items in your basket", items("fr-FR", 1_000_000))
    }

    @Test
    fun aRegionUsesItsLanguage() = runTest {
        assertEquals("1.234 Artikel in deinem Warenkorb", items("de-LI", 1234))
        assertEquals("G'day, \u2068Ana\u2069!", greeting("en-AU"))
        assertEquals("Hello, \u2068Ana\u2069!", greeting("en-US"))
    }

    @Test
    fun aDeviceMayLeaveOutItsScript() = runTest {
        val simplified = days("zh-Hans-CN")
        val traditional = days("zh-Hant-TW")
        assertEquals(simplified, days("zh-CN"))
        assertEquals(traditional, days("zh-TW"))
        assertEquals(traditional, days("zh-HK"))
    }
}
