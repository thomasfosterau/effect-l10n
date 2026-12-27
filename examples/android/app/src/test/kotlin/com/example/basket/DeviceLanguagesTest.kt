package com.example.basket

import com.example.basket.l10n.L10n
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Messages on devices whose languages aren't, or aren't only, the app's. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 36])
public class DeviceLanguagesTest {
    private fun items(languages: String, count: Int) =
        L10n.Basket.items(resourcesIn(languages), count)

    @Test
    public fun pluralsFollowTheTextRatherThanTheDevice() {
        // English text on a Korean device, whose own rules only have `other`.
        assertEquals("1 item in your basket", items("ko", 1))
        assertEquals("2 items in your basket", items("ko", 2))
        // French counts 0 and 1.5 as `one`, and 1 000 000 as `many`.
        assertEquals("1,000,000 items in your basket", items("fr", 1_000_000))
        assertEquals("0.0 kilometres", L10n.Trip.distance(resourcesIn("fr"), 0.0).trim('\u2068', '\u2069'))
    }

    @Test
    public fun theFirstLanguageTheAppHasIsUsed() {
        // Robolectric counts the languages of Android's own resources as the
        // app's, so the first is one that Android hasn't got.
        assertEquals("2 produkty w koszyku", items("kw,pl,de", 2))
        assertEquals("5 produktów w koszyku", items("kw,pl,de", 5))
    }

    @Test
    public fun aRegionUsesItsLanguage() {
        assertEquals("1.234 Artikel in deinem Warenkorb", items("de-LI", 1234).replace("’", "."))
        assertEquals("G'day, \u2068Ana\u2069!", L10n.greeting(resourcesIn("en-AU"), "Ana"))
        assertEquals("Hello, \u2068Ana\u2069!", L10n.greeting(resourcesIn("en-US"), "Ana"))
    }
}
