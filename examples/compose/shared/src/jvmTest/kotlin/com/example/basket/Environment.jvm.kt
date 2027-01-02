package com.example.basket

import java.util.Locale
import org.jetbrains.compose.resources.ResourceEnvironment
import org.jetbrains.compose.resources.getSystemResourceEnvironment

internal actual fun environmentIn(language: String): ResourceEnvironment {
    val before = Locale.getDefault()
    Locale.setDefault(Locale.forLanguageTag(language))
    return getSystemResourceEnvironment().also { Locale.setDefault(before) }
}
