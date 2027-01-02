package com.example.basket

import org.jetbrains.compose.resources.ResourceEnvironment
import org.jetbrains.compose.resources.getSystemResourceEnvironment
import platform.Foundation.NSUserDefaults

private const val LANGUAGES = "AppleLanguages"

internal actual fun environmentIn(language: String): ResourceEnvironment {
    val defaults = NSUserDefaults.standardUserDefaults
    val before = defaults.objectForKey(LANGUAGES)
    defaults.setObject(listOf(language), LANGUAGES)
    return getSystemResourceEnvironment().also { defaults.setObject(before, LANGUAGES) }
}
