package com.example.basket

import com.example.basket.l10n.ChecksL10n
import com.example.basket.l10n.L10n
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone
import org.jetbrains.compose.resources.ResourceEnvironment

/** What a message is in a locale, as the reference MessageFormat formatter has it. */
internal class Expectation(
    val locale: String,
    val message: String,
    val expected: String,
    val actual: suspend (ResourceEnvironment) -> String,
)

/** The environment of a device whose language is this. */
internal expect fun environmentIn(language: String): ResourceEnvironment

internal class ExpectationsTest {
    @BeforeTest
    fun useUtc() {
        L10n.timeZone = TimeZone.UTC
        ChecksL10n.timeZone = TimeZone.UTC
    }

    @AfterTest
    fun useDefault() {
        L10n.timeZone = null
        ChecksL10n.timeZone = null
    }

    @Test
    fun appMessagesMatchTheReference() = check(L10nExpectations.all)

    @Test
    fun formattedValuesMatchTheReference() = check(ChecksL10nExpectations.all)

    @Test
    fun escapedTextMatchesTheReference() = check(EscapesL10nExpectations.all)

    private fun check(expectations: List<Expectation>) = runTest {
        val environments = expectations.map { it.locale }.distinct().associateWith(::environmentIn)
        val different = expectations.mapNotNull {
            val actual = it.actual(environments.getValue(it.locale))
            if (actual == it.expected) null else "${it.locale} ${it.message}: expected ${show(it.expected)}, got ${show(actual)}"
        }
        assertEquals("", different.joinToString("\n"))
    }

    private fun show(text: String): String = text.map {
        if (it.code < 0x20 || it.code in 0x2000..0x20FF || it.code == 0xA0) "\\u" + it.code.toString(16).padStart(4, '0') else it
    }.joinToString("", "\"", "\"")
}
