// The Swift every generated accessor calls: lookup in the chosen
// localization's table, and formatting with Foundation's format styles,
// set up as the reference formatter sets up `Intl`.
import * as Arr from "effect/Array";
import { swiftString } from "./swift";

/** What the support code is generated for. */
export interface SupportOptions {
  readonly name: string;
  readonly bundle: "main" | "module";
  readonly table: string;
  readonly locales: ReadonlyArray<string>;
  readonly sourceLocale: string;
}

/** The support enum's Swift source. */
export const supportSource = (options: SupportOptions): string => `enum ${options.name}Support {
  /** The localization \`${options.name}.withLocalization\` chose for the current task. */
  static let override = TaskLocal<String?>(wrappedValue: nil)
  static let table = ${swiftString(options.table)}
  static let localizations: [String] = [${Arr.join(Arr.map(options.locales, swiftString), ", ")}]
  static let source = ${swiftString(options.sourceLocale)}
  static var bundle: Bundle { Bundle.${options.bundle} }

  /** The localization messages are in: the override, else the user's best match. */
  static func localization() -> String {
    if let chosen = override.get() { return chosen }
    return Bundle.preferredLocalizations(from: localizations).first ?? source
  }

  /** The resource \`key\` in \`localization\`, its arguments filled in. */
  static func string(_ key: String, _ arguments: [any CVarArg], _ localization: String) -> String {
    let localized = bundle.path(forResource: localization, ofType: "lproj").flatMap(Bundle.init(path:)) ?? bundle
    let format = localized.localizedString(forKey: key, value: nil, table: table)
    // Plural rules need the locale, but with one Foundation also isolates
    // \`%@\` arguments, which the resource already does as the reference does.
    // The arguments go through as markers, so its isolates can be told from
    // the resource's and dropped, and are put back after formatting.
    let marker = { (i: Int) in "\\u{E000}\\(i)\\u{E001}" }
    let markers = arguments.indices.map { i -> any CVarArg in arguments[i] is String ? marker(i) : arguments[i] }
    var text = String(format: format, locale: Locale(identifier: localization), arguments: markers)
    let isolates = ["\\u{2066}", "\\u{2067}", "\\u{2068}"]
    for (i, argument) in arguments.enumerated() {
      guard let value = argument as? String else { continue }
      for outer in isolates {
        for inner in isolates {
          text = text.replacingOccurrences(
            of: outer + inner + marker(i) + "\\u{2069}\\u{2069}", with: outer + marker(i) + "\\u{2069}")
        }
      }
      text = text.replacingOccurrences(of: marker(i), with: value)
    }
    return text
  }

  /** A number as the integer a plural rule reads. */
  static func count(_ value: Double) -> Int64 {
    guard value.isFinite else { return 0 }
    return Int64(min(max(value.rounded(.towardZero), -9.0e18), 9.0e18))
  }

  /** A number's plural category in \`localization\`, from its own plural rules. */
  static func category(_ value: Double, _ localization: String) -> String {
    string("effect-l10n.pluralCategory", [count(value)], localization)
  }

  /** A number as text, without formatting, as \`:string\` reads it. */
  static func plain(_ value: Double) -> String {
    if value.isFinite, value == value.rounded(), abs(value) < 1e15 { return String(Int64(value)) }
    return String(value)
  }

  enum Sign { case automatic, always, exceptZero, never }

  struct NumberStyle {
    var integer = 1
    var fraction: ClosedRange<Int>? = nil
    var significant: ClosedRange<Int>? = nil
    var grouping = true
    var sign = Sign.automatic
    var rounding = FloatingPointRoundingRule.toNearestOrAwayFromZero
    var increment: Double? = nil
  }

  static func precision(_ style: NumberStyle) -> NumberFormatStyleConfiguration.Precision? {
    if let digits = style.significant { return .significantDigits(digits) }
    if let digits = style.fraction {
      return .integerAndFractionLength(integerLimits: style.integer..., fractionLimits: digits)
    }
    return nil
  }

  static func sign(_ sign: Sign) -> NumberFormatStyleConfiguration.SignDisplayStrategy {
    switch sign {
    case .automatic: .automatic
    case .always: .always()
    case .exceptZero: .always(includingZero: false)
    case .never: .never
    }
  }

  static func number(_ style: NumberStyle, _ locale: Locale) -> FloatingPointFormatStyle<Double> {
    var format = FloatingPointFormatStyle<Double>(locale: locale)
      .grouping(style.grouping ? .automatic : .never)
      .sign(strategy: sign(style.sign))
      .rounded(rule: style.rounding, increment: style.increment)
    if let precision = precision(style) { format = format.precision(precision) }
    return format
  }

  static func decimal(_ value: Double, _ style: NumberStyle, _ locale: Locale) -> String {
    value.formatted(number(style, locale))
  }

  static func percent(_ value: Double, _ style: NumberStyle, _ locale: Locale) -> String {
    var format = FloatingPointFormatStyle<Double>.Percent(locale: locale)
      .grouping(style.grouping ? .automatic : .never)
      .sign(strategy: sign(style.sign))
      .rounded(rule: style.rounding, increment: style.increment)
    if let precision = precision(style) { format = format.precision(precision) }
    return value.formatted(format)
  }

  static func currency(
    _ value: Double,
    code: String,
    presentation: CurrencyFormatStyleConfiguration.Presentation,
    hidden: Bool,
    accounting: Bool,
    _ style: NumberStyle,
    _ locale: Locale
  ) -> String {
    let signs: CurrencyFormatStyleConfiguration.SignDisplayStrategy =
      switch style.sign {
      case .automatic: accounting ? .accounting : .automatic
      case .always: accounting ? .accountingAlways(showZero: true) : .always(showZero: true)
      case .exceptZero: accounting ? .accountingAlways(showZero: false) : .always(showZero: false)
      case .never: .never
      }
    var format = FloatingPointFormatStyle<Double>.Currency(code: code, locale: locale)
      .presentation(hidden ? .isoCode : presentation)
      .grouping(style.grouping ? .automatic : .never)
      .sign(strategy: signs)
      .rounded(rule: style.rounding, increment: style.increment)
    if let precision = precision(style) { format = format.precision(precision) }
    let text = value.formatted(format)
    guard hidden else { return text }
    return text.replacingOccurrences(of: code, with: "").trimmingCharacters(in: .whitespaces)
  }

  static func measurement<U: Dimension>(
    _ value: Double,
    _ unit: U,
    width: Measurement<U>.FormatStyle.UnitWidth,
    _ style: NumberStyle,
    _ locale: Locale
  ) -> String {
    Measurement(value: value, unit: unit).formatted(
      .measurement(width: width, usage: .asProvided, numberFormatStyle: number(style, locale))
        .locale(locale)
    )
  }

  /** A date formatted from a skeleton, as \`Intl.DateTimeFormat\` formats its fields. */
  static func date(
    _ value: Date,
    template: String,
    timeZone: String?,
    calendar: Calendar.Identifier?,
    locale: Locale
  ) -> String {
    let formatter = DateFormatter()
    formatter.locale = locale
    if let calendar {
      var chosen = Calendar(identifier: calendar)
      chosen.locale = locale
      formatter.calendar = chosen
    }
    if let timeZone, let zone = TimeZone(identifier: timeZone) { formatter.timeZone = zone }
    formatter.setLocalizedDateFormatFromTemplate(template)
    return formatter.string(from: value)
  }

  /** A MessageFormat date/time literal; without an offset it is local time. */
  static func date(literal text: String) -> Date {
    let parser = DateFormatter()
    parser.locale = Locale(identifier: "en_US_POSIX")
    for format in [
      "yyyy-MM-dd'T'HH:mm:ss.SSSXXXXX", "yyyy-MM-dd'T'HH:mm:ssXXXXX",
      "yyyy-MM-dd'T'HH:mm:ss.SSS", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd",
    ] {
      parser.dateFormat = format
      if let date = parser.date(from: text) { return date }
    }
    return Date(timeIntervalSince1970: 0)
  }
}
`;
