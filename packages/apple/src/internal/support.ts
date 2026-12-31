// The Swift every generated accessor calls: lookup in the chosen
// localization's table, and formatting with Foundation's format styles,
// set up as the reference formatter sets up `Intl`.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type { Ancestors } from "./inheritance";
import { categorySource } from "./categories";
import { indent, swiftString } from "./swift";

/** What the support code is generated for. */
export interface SupportOptions {
  readonly name: string;
  readonly bundle: "main" | "module";
  readonly table: string;
  readonly locales: ReadonlyArray<string>;
  /** The served locales plus the locales fallback text formats in. */
  readonly formatLocales: ReadonlyArray<string>;
  readonly ancestors: Ancestors;
  readonly sourceLocale: string;
  readonly timeZone: Option.Option<string>;
  /** Whether there are `LocalizedStringResource` accessors. */
  readonly resource: boolean;
}

const resourceCode = (options: SupportOptions): string =>
  options.resource
    ? `
  /** The resource \`key\`, for \`localization\` unless whoever shows it sets another locale. */
  static func resource(
    _ key: StaticString, _ value: String.LocalizationValue, _ localization: String
  ) -> LocalizedStringResource {
    LocalizedStringResource(
      key, defaultValue: value, table: table, locale: Locale(identifier: localization),
      bundle: ${options.bundle === "main" ? "LocalizedStringResource.BundleDescription.main" : ".atURL(bundle.bundleURL)"})
  }
`
    : "";

const ancestorsCode = (ancestors: Ancestors): string => {
  const entries = Array.map(
    Record.toEntries(ancestors),
    ([variant, locales]) =>
      `${swiftString(variant)}: [${Array.join(Array.map(locales, swiftString), ", ")}]`,
  );
  return Array.isReadonlyArrayEmpty(entries) ? "[:]" : `[${Array.join(entries, ", ")}]`;
};

/** The support enum's Swift source. */
export const supportSource = (options: SupportOptions): string => `enum ${options.name}Support {
  /** The localization \`${options.name}.withLocalization\` chose for the current task. */
  static let override = TaskLocal<String?>(wrappedValue: nil)
  /** The time zone \`${options.name}.withTimeZone\` chose for the current task. */
  static let zoneOverride = TaskLocal<TimeZone?>(wrappedValue: nil)
  static let table = ${swiftString(options.table)}
  static let localizations: [String] = [${Array.join(Array.map(options.locales, swiftString), ", ")}]
  /** The localizations a regional variant inherits from, nearest first. */
  static let ancestors: [String: [String]] = ${ancestorsCode(options.ancestors)}
  static let source = ${swiftString(options.sourceLocale)}
  static var bundle: Bundle { Bundle.${options.bundle} }

  /** The localization messages are in: the override, else the user's best match. */
  static func localization() -> String {
    if let chosen = override.get() { return chosen }
    return Bundle.preferredLocalizations(from: localizations).first ?? source
  }

  /** The time zone dates and times are in: the override, ${Option.match(options.timeZone, {
    onNone: () => "if any, else the device's",
    onSome: () => "else the project's",
  })}. */
  static func timeZone() -> TimeZone? {
    zoneOverride.get()${Option.match(options.timeZone, {
      onNone: () => "",
      onSome: (zone) => ` ?? TimeZone(identifier: ${swiftString(zone)})`,
    })}
  }

  /** The format \`key\` has in \`localization\`, or in the first one it inherits from that has it. */
  static func format(_ key: String, _ localization: String) -> String {
    let missing = "\\u{E002}"
    for name in [localization] + (ancestors[localization] ?? []) {
      guard let path = bundle.path(forResource: name, ofType: "lproj"), let localized = Bundle(path: path)
      else { continue }
      let found = localized.localizedString(forKey: key, value: missing, table: table)
      if found != missing { return found }
    }
    return bundle.localizedString(forKey: key, value: nil, table: table)
  }

  /**
   The resource \`key\` in \`localization\`, its arguments filled in. Plural rules and
   the isolates around arguments read \`formatLocale\` when the text is from another
   language or script than \`localization\`.
   */
  static func string(_ key: String, _ arguments: [any CVarArg], _ localization: String, _ formatLocale: String? = nil) -> String {
    let template = format(key, localization)
    // Plural rules need the locale, but with one Foundation also isolates
    // \`%@\` arguments, which the resource already does as the reference does.
    // The arguments go through as markers, so its isolates can be told from
    // the resource's and dropped, and are put back after formatting.
    let marker = { (i: Int) in "\\u{E000}\\(i)\\u{E001}" }
    let markers = arguments.indices.map { i -> any CVarArg in arguments[i] is String ? marker(i) : arguments[i] }
    var text = String(format: template, locale: Locale(identifier: formatLocale ?? localization), arguments: markers)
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
${resourceCode(options)}
  /** A number as the integer a plural rule reads. */
  static func count(_ value: Double) -> Int64 {
    guard value.isFinite else { return 0 }
    return Int64(min(max(value.rounded(.towardZero), -9.0e18), 9.0e18))
  }

  /** A number's digits as its plural rules and exact keys read them: \`-1.50\`. */
  static func digits(_ value: Double, _ style: NumberStyle) -> String {
    value.formatted(number(style, Locale(identifier: "en_US_POSIX")))
  }

  /** The plural operands of a number's digits, as UTS #35 defines them. */
  struct Operands {
    let n: Double
    let i: Int64
    let v: Int64
    let w: Int64
    let f: Int64
    let t: Int64
    let c: Int64
    let e: Int64
  }

  static func operands(_ digits: String) -> Operands? {
    let unsigned = digits.hasPrefix("-") ? digits.dropFirst() : Substring(digits)
    let parts = unsigned.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
    let integer = parts.first ?? ""
    let fraction = parts.count > 1 ? parts[1] : ""
    let isDigit = { (c: Character) in c.isASCII && c.isNumber }
    guard !integer.isEmpty, integer.allSatisfy(isDigit), fraction.allSatisfy(isDigit),
      let n = Double(unsigned)
    else { return nil }
    var trimmed = fraction
    while trimmed.last == "0" { trimmed = trimmed.dropLast() }
    return Operands(
      n: n, i: Int64(integer) ?? .max, v: Int64(fraction.count), w: Int64(trimmed.count),
      f: Int64(fraction.prefix(18)) ?? 0, t: Int64(trimmed.prefix(18)) ?? 0, c: 0, e: 0)
  }

  /** Whether a plural rule's integer operand is one of its values or in one of its ranges. */
  static func matches(_ x: Int64, _ values: [Int64], _ ranges: [ClosedRange<Int64>]) -> Bool {
    values.contains(x) || ranges.contains { $0.contains(x) }
  }

  /** Whether \`n\` is one of a rule's values, or an integer in one of its ranges. */
  static func matches(_ x: Double, _ values: [Double], _ ranges: [ClosedRange<Double>]) -> Bool {
    values.contains(x) || (x == x.rounded() && ranges.contains { $0.contains(x) })
  }

${indent(categorySource(options.formatLocales), "  ")}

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

  /** \`item\` in an isolate if its first strong character runs the other way from the locale. */
  private static func isolated(_ item: String, rightToLeft: Bool) -> String {
    let other =
      rightToLeft
      ? #"^[^\\p{L}\\u061C\\u200E\\u200F]*(?![\\u0590-\\u08FF\\u200F\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\U00010800-\\U00010FFF\\U0001E800-\\U0001EFFF])[\\p{L}\\u200E]"#
      : #"^[^\\p{L}\\u061C\\u200E\\u200F]*(?=[\\u0590-\\u08FF\\u200F\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\U00010800-\\U00010FFF\\U0001E800-\\U0001EFFF])[\\p{L}\\u061C\\u200F]"#
    if item.range(of: other, options: .regularExpression) == nil { return item }
    return (rightToLeft ? "\\u{2066}" : "\\u{2067}") + item + "\\u{2069}"
  }

  /**
   Joins a list in its locale's patterns; \`special\` ones apply when the last item matches.
   Unless \`isolating\` is false, items that run the other way from the locale are isolated.
   */
  static func list(
    _ items: [String],
    pair: (String, String),
    start: String,
    middle: String,
    end: (String, String),
    special: [(matches: String, pair: (String, String), end: (String, String))] = [],
    rightToLeft: Bool = false,
    isolating: Bool = true
  ) -> String {
    guard let last = items.last, items.count > 1 else { return items.first ?? "" }
    let match = special.first { last.range(of: $0.matches, options: .regularExpression) != nil }
    let (before, after) = items.count == 2 ? match?.pair ?? pair : match?.end ?? end
    let shown = isolating ? items.map { isolated($0, rightToLeft: rightToLeft) } : items
    // Keeps the list right to left when only its isolated items have strong characters.
    var text = rightToLeft && shown != items ? "\\u{200F}" : ""
    text += shown[0]
    for (i, item) in shown.dropLast().dropFirst().enumerated() {
      text += (i == 0 ? start : middle) + item
    }
    return text + before + shown[shown.count - 1] + after
  }

  /** A number of units from now, in the pattern of its plural category unless it has a name. */
  static func relativeTime(
    _ value: Double,
    past: [String: String],
    future: [String: String],
    named: [Double: String],
    _ localization: String,
    _ locale: Locale
  ) -> String {
    if let name = named[value] { return name }
    let shown = digits(abs(value), .init(fraction: 0...3, grouping: false))
    let patterns = value.sign == .minus ? past : future
    let pattern = patterns[category(shown, ordinal: false, localization)] ?? patterns["other"] ?? "{0}"
    return pattern.replacingOccurrences(of: "{0}", with: decimal(abs(value), .init(fraction: 0...3), locale))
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

  /** The time zone for an identifier, or for an offset such as \`+09:00\`, which Foundation doesn't read. */
  static func zone(named name: String) -> TimeZone? {
    let digits = String(name.dropFirst().filter { $0 != ":" })
    guard name.hasPrefix("+") || name.hasPrefix("-"), digits.count == 2 || digits.count == 4,
      let hours = Int(digits.prefix(2)), let minutes = Int(digits.count == 4 ? digits.suffix(2) : "0")
    else { return TimeZone(identifier: name) }
    let seconds = (hours * 60 + minutes) * 60
    return TimeZone(secondsFromGMT: name.hasPrefix("-") ? -seconds : seconds)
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
    if let zone = timeZone.flatMap(zone(named:)) ?? self.timeZone() { formatter.timeZone = zone }
    formatter.setLocalizedDateFormatFromTemplate(template)
    return formatter.string(from: value)
  }

  /** A MessageFormat date/time literal; without an offset it is in \`zone\`, the current one by default. */
  static func date(literal text: String, in zone: TimeZone? = nil) -> Date {
    let parser = DateFormatter()
    parser.locale = Locale(identifier: "en_US_POSIX")
    if let zone = zone ?? timeZone() { parser.timeZone = zone }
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
