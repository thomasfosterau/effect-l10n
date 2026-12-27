package com.example.basket

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import java.time.Instant
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
public class BasketTest {
    @get:Rule
    public val compose: ComposeContentTestRule = createComposeRule()

    @Test
    @Config(qualifiers = "pl")
    public fun showsMessagesInTheDevicesLanguage() {
        compose.setContent { Basket(name = "Ana", changed = Instant.EPOCH) }
        compose.onNodeWithText("Twój koszyk jest pusty").assertIsDisplayed()
        compose.onNodeWithText("+1").performClick()
        compose.onNodeWithText("1 produkt w koszyku").assertIsDisplayed()
    }
}
