package com.example.basket

import androidx.compose.ui.window.ComposeUIViewController
import platform.UIKit.UIViewController

/** The basket as an iOS app shows it: `MainViewControllerKt.MainViewController()` in Swift. */
public fun MainViewController(): UIViewController = ComposeUIViewController { Basket(name = "Ana") }
