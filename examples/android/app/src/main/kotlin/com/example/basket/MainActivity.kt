package com.example.basket

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.basket.l10n.L10n
import com.example.basket.l10n.greeting
import com.example.basket.l10n.items
import com.example.basket.l10n.total
import java.time.Instant

public class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Basket(name = "Ana", changed = Instant.now())
            }
        }
    }
}

/** The basket: its heading, how many items it has, and their total. */
@Composable
public fun Basket(name: String, changed: Instant) {
    var count by rememberSaveable { mutableIntStateOf(0) }
    Column(
        modifier = Modifier.safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(L10n.greeting(name), style = MaterialTheme.typography.headlineMedium)
        Text(L10n.Basket.items(count))
        Text(L10n.Basket.total(amount = count * 4.5, `when` = changed))
        Button(onClick = { count += 1 }) { Text("+1") }
    }
}
