package com.example.basket

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.LocaleList
import com.example.basket.l10n.L10n
import java.time.ZoneOffset
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** What a message is in a locale, as the reference MessageFormat formatter has it. */
internal class Expectation(
    val locale: String,
    val message: String,
    val expected: String,
    val actual: (Resources) -> String,
)

/** The app's resources on a device whose languages are these. */
internal fun resourcesIn(languages: String): Resources {
    val context: Context = RuntimeEnvironment.getApplication()
    val configuration = Configuration(context.resources.configuration)
    configuration.setLocales(LocaleList.forLanguageTags(languages))
    return context.createConfigurationContext(configuration).resources
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
public class ExpectationsTest {
    @Before
    public fun useUtc() {
        L10n.timeZone = ZoneOffset.UTC
        com.example.basket.l10n.ChecksL10n.timeZone = ZoneOffset.UTC
    }

    @After
    public fun useDefault() {
        L10n.timeZone = null
        com.example.basket.l10n.ChecksL10n.timeZone = null
    }

    @Test
    public fun appMessagesMatchTheReference(): Unit = check(L10nExpectations.all)

    @Test
    public fun formattedValuesMatchTheReference(): Unit = check(ChecksL10nExpectations.all)

    @Test
    public fun escapedTextMatchesTheReference(): Unit = check(EscapesL10nExpectations.all)

    private fun check(expectations: List<Expectation>) {
        val resources = expectations.map { it.locale }.distinct().associateWith(::resourcesIn)
        val different = expectations.mapNotNull {
            val actual = it.actual(resources.getValue(it.locale))
            if (comparable(actual) == comparable(it.expected)) null else "${it.locale} ${it.message}: expected ${show(it.expected)}, got ${show(actual)}"
        }
        assertEquals("", different.joinToString("\n"))
    }

    // Newer CLDR data writes a yen or euro amount in Japanese without the
    // space Android's has: `1ユーロ`, not `1 ユーロ`. Before "PM", Android and
    // Node write a narrow space or a plain one, depending on their versions.
    private fun comparable(text: String): String =
        text.replace("\u00A0ユーロ", "ユーロ").replace(Regex("\u202F(?=[AP]M|[صم])"), " ")

    private fun show(text: String): String =
        text.map { if (it.code < 0x20 || it.code in 0x2000..0x20FF || it.code == 0xA0) "\\u%04X".format(it.code) else it }
            .joinToString("", "\"", "\"")
}
