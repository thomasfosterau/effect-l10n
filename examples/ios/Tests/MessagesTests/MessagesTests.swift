import Messages
import XCTest

/// Each accessor, in each localization, against what the reference
/// MessageFormat formatter gives for the same message and values.
final class MessagesTests: XCTestCase {
  func testStringCatalog() {
    check(Expectations.catalog)
  }

  func testLegacyTables() {
    check(Expectations.legacy)
  }

  func testAccessorsBesideResources() {
    check(Expectations.deferred)
  }

  /// A resource shown in the locale it was made in, and in another.
  func testResources() {
    XCTAssertFalse(Expectations.resources.isEmpty)
    for expectation in Expectations.resources {
      var resource = expectation.actual()
      XCTAssertEqual(resource.locale.identifier(.bcp47), expectation.locale)
      resource.locale = Locale(identifier: expectation.shownIn)
      let text = String(localized: resource)
      let shownWhereMade = expectation.shownIn == expectation.locale
      XCTAssertEqual(
        shownWhereMade ? singleIsolates(text) : withoutIsolates(text),
        shownWhereMade ? expectation.expected : withoutIsolates(expectation.expected),
        "\(expectation.message) made in \(expectation.locale), shown in \(expectation.shownIn)"
      )
    }
  }

  /// 14 March 2026 at noon in UTC is the 15th in Kiritimati, 14 hours ahead.
  func testTimeZone() throws {
    let when = Date(timeIntervalSince1970: 1_773_489_600)
    let day = { (zone: String) in
      let chosen = try XCTUnwrap(TimeZone(identifier: zone))
      return L10n.withLocalization("en") {
        L10n.withTimeZone(chosen) { L10n.Basket.total(amount: 1, when: when) }
      }
    }
    XCTAssertTrue(try day("UTC").contains("March 14, 2026"))
    XCTAssertTrue(try day("Pacific/Kiritimati").contains("March 15, 2026"))
  }

  /// Text without the isolates Foundation puts around a value that the message already isolates,
  /// keeping the ones around a list's items.
  private func singleIsolates(_ text: String) -> String {
    text.replacingOccurrences(
      of: "([\u{2066}-\u{2068}])[\u{2066}-\u{2068}]"
        + "((?:[^\u{2066}-\u{2069}]|[\u{2066}-\u{2068}][^\u{2066}-\u{2069}]*\u{2069})*)"
        + "\u{2069}\u{2069}",
      with: "$1$2\u{2069}", options: .regularExpression)
  }

  /// Text without isolates: Foundation adds its own around a value that runs against
  /// the direction of the locale it is shown in.
  private func withoutIsolates(_ text: String) -> String {
    text.replacingOccurrences(of: "[\u{2066}-\u{2069}]", with: "", options: .regularExpression)
  }

  private func check(_ expectations: [Expectation]) {
    XCTAssertFalse(expectations.isEmpty)
    for expectation in expectations {
      XCTAssertEqual(
        expectation.actual(),
        expectation.expected,
        "\(expectation.message) in \(expectation.locale)"
      )
    }
  }
}
