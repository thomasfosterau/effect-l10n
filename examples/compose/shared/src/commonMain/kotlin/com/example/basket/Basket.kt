package com.example.basket

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.basket.l10n.L10n
import kotlin.time.Clock
import kotlin.time.Instant

/** The basket: its heading, how many items it has, and their total. */
@Composable
public fun Basket(name: String, changed: Instant = Clock.System.now()) {
    var count by rememberSaveable { mutableIntStateOf(0) }
    Column(
        modifier = Modifier.safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        BasicText(L10n.greeting(name))
        BasicText(L10n.Basket.items(count))
        BasicText(L10n.Basket.total(amount = count * 4.5, `when` = changed))
        BasicText("+1", Modifier.clickable { count += 1 })
    }
}
