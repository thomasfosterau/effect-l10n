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
