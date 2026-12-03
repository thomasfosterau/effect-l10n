import Messages
import SwiftUI

/// The basket, in the user's language: each string comes from a typed accessor.
public struct BasketView: View {
  let name: String
  let items: Int
  let total: Double
  let changed: Date

  public init(name: String, items: Int, total: Double, changed: Date) {
    self.name = name
    self.items = items
    self.total = total
    self.changed = changed
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(L10n.greeting(name: name)).font(.title)
      Text(L10n.Basket.items(count: items))
      Text(L10n.Basket.total(amount: total, when: changed))
    }
    .padding()
  }
}

#Preview {
  BasketView(name: "Ana", items: 3, total: 42.5, changed: .now)
}
