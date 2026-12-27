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
