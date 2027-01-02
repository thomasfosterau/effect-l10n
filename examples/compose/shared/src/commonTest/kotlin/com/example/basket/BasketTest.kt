package com.example.basket

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.v2.runComposeUiTest
import kotlin.test.Test

@OptIn(ExperimentalTestApi::class)
internal class BasketTest {
    @Test
    fun showsMessagesInTheComposition() = runComposeUiTest {
        setContent { Basket(name = "Ana") }
        onNodeWithText("Your basket is empty").assertIsDisplayed()
        onNodeWithText("+1").performClick()
        onNodeWithText("1 item in your basket").assertIsDisplayed()
    }
}
