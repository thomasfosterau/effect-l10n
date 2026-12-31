// The Kotlin every generated accessor calls: lookup in the resources'
// localization, and formatting with Android's ICU, set up as the reference
// formatter sets up `Intl`.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { categorySource } from "./categories";
import { indent, kotlinString } from "./kotlin";
import type { Markers } from "./resources";

/** What the support code is generated for. */
export interface SupportOptions {
  readonly name: string;
  /** The Kotlin expressions for the marker resources. */
  readonly markers: Markers;
  /** Every locale a text formats in: the project's, and any a text fell back to. */
  readonly locales: ReadonlyArray<string>;
  readonly timeZone: Option.Option<string>;
  readonly html: boolean;
}

/** The imports the support object's source needs. */
export const supportImports = [
  "android.content.res.Resources",
  "android.icu.text.DateTimePatternGenerator",
  "android.icu.text.DecimalFormat",
  "android.icu.text.MeasureFormat",
  "android.icu.text.NumberFormat",
  "android.icu.text.PluralRules",
  "android.icu.text.SimpleDateFormat",
  "android.icu.util.Currency",
  "android.icu.util.GregorianCalendar",
  "android.icu.util.Measure",
  "android.icu.util.MeasureUnit",
  "android.icu.util.TimeZone",
  "android.os.Build",
  "java.math.BigDecimal",
  "java.math.MathContext",
  "java.math.RoundingMode",
  "java.text.Normalizer",
  "java.time.Instant",
  "java.time.LocalDate",
  "java.time.LocalDateTime",
  "java.time.OffsetDateTime",
  "java.time.ZoneId",
  "java.util.Date",
  "java.util.Locale",
  "kotlin.math.abs",
  "kotlin.math.floor",
  "kotlin.math.withSign",
];

/** The locales that group a number's thousands only from five digits, as Spanish does. */
const groupedFromFive = (locales: ReadonlyArray<string>): ReadonlyArray<string> =>
  Array.filter(locales, (locale) => {
    const groups = (count: number) =>
      Array.some(
        new Intl.NumberFormat(locale).formatToParts(count),
        (part) => part.type === "group",
      );
    return groups(12_345) && !groups(1234);
  });

/** The support object's Kotlin source. */
export const supportSource = (
  options: SupportOptions,
): string => `/** What \`${options.name}\`'s accessors share. */
internal object ${options.name}Support {
    /** The time zone \`${options.name}.timeZone\` chose. */
    @Volatile var timeZone: ZoneId? = null

    private fun currentZone(): ZoneId = timeZone ?: ${Option.match(options.timeZone, {
      onNone: () => "ZoneId.systemDefault()",
      onSome: (zone) => `ZoneId.of(${kotlinString(zone)})`,
    })}

    /** The localization Android found resources in. */
    fun localization(res: Resources): String = res.getString(${options.markers.localization})

    /** A string resource, its arguments filled in. */
    fun text(res: Resources, id: Int, vararg args: String): String = fill(res.getString(id), args)

    /** The text a plurals resource has for a category, its arguments filled in. */
    fun plural(res: Resources, id: Int, category: String, vararg args: String): String =
        fill(pluralText(res, id, category), args)

    private fun fill(format: String, args: Array<out String>): String =
        if (args.isEmpty()) format else String.format(Locale.ROOT, format, *args${
          options.html ? `.map { android.text.TextUtils.htmlEncode(it) }.toTypedArray()` : ""
        })

    // Android chooses a category by the rules of the device's first language,
    // which may not be the resources', so this asks with a quantity that has
    // the category there. A category those rules lack is read by its place,
    // which another resource names: Android versions may order them differently.
    private fun pluralText(res: Resources, id: Int, category: String): String {
        val rules = PluralRules.forLocale(res.configuration.locales[0])
        val quantity = rules.getSamples(category)
            ?.firstOrNull { it == floor(it) && it in 0.0..Int.MAX_VALUE.toDouble() && rules.select(it) == category }
        if (quantity != null) return res.getQuantityText(id, quantity.toInt()).toString()
        val texts = items(res, id)
        return texts.getOrNull(items(res, ${options.markers.categories}).indexOf(category)) ?: texts.first()
    }

    private fun items(res: Resources, id: Int): List<String> {
        val items = res.obtainTypedArray(id)
        try {
            return List(items.length()) { items.getString(it).orEmpty() }
        } finally {
            items.recycle()
        }
    }

    /** A number's digits as its plural rules and exact keys read them: \`-1.50\`. */
    fun digits(value: Double, style: NumberStyle): String {
        val format = NumberFormat.getInstance(Locale.ENGLISH) as DecimalFormat
        setDigits(format, style)
        format.isGroupingUsed = false
        return format.format(value)
    }

    /** The plural operands of a number's digits, as UTS #35 defines them. */
    private class Operands(val n: Double, val i: Long, val v: Long, val w: Long, val f: Long, val t: Long) {
        val c = 0L
        val e = 0L
    }

    private fun operands(digits: String): Operands? {
        val (integer, fraction) = digits.removePrefix("-").split('.', limit = 2).let { it[0] to it.getOrElse(1) { "" } }
        if (integer.isEmpty() || !(integer + fraction).all { it in '0'..'9' }) return null
        val trimmed = fraction.trimEnd('0')
        return Operands(
            n = digits.removePrefix("-").toDouble(),
            i = integer.toLongOrNull() ?: Long.MAX_VALUE,
            v = fraction.length.toLong(),
            w = trimmed.length.toLong(),
            f = fraction.take(18).toLongOrNull() ?: 0L,
            t = trimmed.take(18).toLongOrNull() ?: 0L,
        )
    }

    private fun matches(x: Long, vararg ranges: LongRange): Boolean = ranges.any { x in it }

    private fun matches(x: Double, vararg ranges: LongRange): Boolean =
        x == floor(x) && ranges.any { x.toLong() in it }

${indent(categorySource(options.locales))}

    /** A number as text, without formatting, as \`:string\` reads it. */
    fun plain(value: Double): String = when {
        value.isNaN() || value.isInfinite() -> value.toString()
        value == 0.0 -> "0"
        else -> BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
    }

    /** What a percentage selects by: 100 times its value, to 15 digits. */
    fun percentage(value: Double): Double =
        if (value.isNaN() || value.isInfinite()) value else BigDecimal(value * 100).round(MathContext(15)).toDouble()

    fun truncate(value: Double): Double = kotlin.math.truncate(value)

    /** Text as a message's keys are written, whichever way its accents are encoded. */
    fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

    enum class Sign { AUTO, ALWAYS, EXCEPT_ZERO, NEVER }

    class NumberStyle(
        val integer: Int = 1,
        val fraction: IntRange? = null,
        val significant: IntRange? = null,
        val grouping: Boolean = true,
        val sign: Sign = Sign.AUTO,
        val rounding: RoundingMode = RoundingMode.HALF_UP,
        val increment: BigDecimal? = null,
    )

    private fun setDigits(format: DecimalFormat, style: NumberStyle) {
        format.minimumIntegerDigits = style.integer
        if (style.significant != null) {
            format.setSignificantDigitsUsed(true)
            format.maximumSignificantDigits = style.significant.last
            format.minimumSignificantDigits = style.significant.first
        } else if (style.fraction != null) {
            format.maximumFractionDigits = style.fraction.last
            format.minimumFractionDigits = style.fraction.first
        }
        format.setRoundingMode(style.rounding.ordinal)
        if (style.increment != null) format.setRoundingIncrement(style.increment)
    }

    private val unquotedSemicolon = Regex(";(?=(?:[^']*'[^']*')*[^']*$)")

    /** A pattern that signs positive numbers where it signs negative ones. */
    private fun signed(pattern: String): String {
        val parts = pattern.split(unquotedSemicolon, limit = 2)
        val negative = parts.getOrElse(1) { "-" + parts[0] }
        val positive = if ('-' in negative) negative.replace('-', '+') else "+" + parts[0]
        return positive + ";" + negative
    }

    /**
     * Sets a format's sign, digits and grouping for a value, given the number
     * it shows, and returns the value to format.
     */
    private fun prepare(
        format: DecimalFormat, value: Double, shown: Double, style: NumberStyle, localization: String,
    ): Double {
        val digits = digits(shown, style)
        val zero = value.isNaN() || (!value.isInfinite() && digits.none { it in '1'..'9' })
        val unsigned = style.sign == Sign.NEVER || (style.sign == Sign.EXCEPT_ZERO && zero)
        if (!unsigned && style.sign != Sign.AUTO) format.applyPattern(signed(format.toPattern()))
        setDigits(format, style)
        val integers = digits.removePrefix("-").substringBefore('.').length
        format.isGroupingUsed = style.grouping && !(${Option.match(
          Array.head(groupedFromFive(options.locales)),
          {
            onNone: () => "false",
            onSome: () =>
              `integers < 5 && localization in setOf(${Array.join(
                Array.map(groupedFromFive(options.locales), kotlinString),
                ", ",
              )})`,
          },
        )})
        return if (unsigned) abs(value) else value
    }

    fun decimal(value: Double, style: NumberStyle, localization: String): String {
        val format = NumberFormat.getInstance(Locale.forLanguageTag(localization)) as DecimalFormat
        return format.format(prepare(format, value, value, style, localization))
    }

    fun percent(value: Double, style: NumberStyle, localization: String): String {
        val format = NumberFormat.getPercentInstance(Locale.forLanguageTag(localization)) as DecimalFormat
        return format.format(prepare(format, value, value * 100, style, localization))
    }

    enum class Display { SYMBOL, NARROW_SYMBOL, CODE, NAME, HIDDEN }

    fun currency(
        value: Double, code: String, display: Display, style: NumberStyle, localization: String,
        accounting: Boolean = false,
    ): String {
        val locale = Locale.forLanguageTag(localization)
        val currency = Currency.getInstance(if (code.length == 3 && code.all { it in 'A'..'Z' || it in 'a'..'z' }) code.uppercase(Locale.ROOT) else "XXX")
        val format = NumberFormat.getInstance(
            locale,
            when {
                display == Display.NAME -> NumberFormat.PLURALCURRENCYSTYLE
                accounting -> NumberFormat.ACCOUNTINGCURRENCYSTYLE
                else -> NumberFormat.CURRENCYSTYLE
            },
        ) as DecimalFormat
        format.currency = currency
        if (display == Display.CODE) format.applyPattern(format.toPattern().replace("¤", "¤¤"))
        val symbols = format.decimalFormatSymbols
        if (display == Display.NARROW_SYMBOL && Build.VERSION.SDK_INT >= 30) {
            symbols.currencySymbol = currency.getName(locale, Currency.NARROW_SYMBOL_NAME, null)
            format.decimalFormatSymbols = symbols
        }
        if (display == Display.HIDDEN) {
            format.applyPattern(format.toPattern().replace(Regex("[\\\\s\\u00A0\\u202F]*¤[\\\\s\\u00A0\\u202F]*"), ""))
            symbols.decimalSeparator = symbols.monetaryDecimalSeparator
            symbols.groupingSeparator = symbols.monetaryGroupingSeparator
            format.decimalFormatSymbols = symbols
        }
        val places = currency.defaultFractionDigits
        val digits = if (style.fraction != null || style.significant != null) style else NumberStyle(
            style.integer, places..places, null, style.grouping, style.sign, style.rounding, style.increment,
        )
        return format.format(prepare(format, value, value, digits, localization))
    }

    fun measure(
        value: Double, unit: MeasureUnit, width: MeasureFormat.FormatWidth, style: NumberStyle, localization: String,
    ): String {
        val locale = Locale.forLanguageTag(localization)
        val format = NumberFormat.getInstance(locale) as DecimalFormat
        val shown = prepare(format, value, value, style, localization)
        return MeasureFormat.getInstance(locale, width, format).format(Measure(shown, unit))
    }

    /** How a list ends when its last item matches: with two items, or with more. */
    class Ending(val matches: Regex, val pair: Pair<String, String>, val end: Pair<String, String>)

    // An item runs the way of its first strong character.
    private val leftToRight = Regex("""^[^\\p{L}\\u061C\\u200E\\u200F]*(?![\\u0590-\\u08FF\\u200F\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\x{10800}-\\x{10FFF}\\x{1E800}-\\x{1EFFF}])[\\p{L}\\u200E]""")
    private val rightToLeftText = Regex("""^[^\\p{L}\\u061C\\u200E\\u200F]*(?=[\\u0590-\\u08FF\\u200F\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\x{10800}-\\x{10FFF}\\x{1E800}-\\x{1EFFF}])[\\p{L}\\u061C\\u200F]""")

    /** An item in an isolate if it runs the other way from the localization. */
    private fun isolated(item: String, rightToLeft: Boolean): String = when {
        !(if (rightToLeft) leftToRight else rightToLeftText).containsMatchIn(item) -> item
        else -> (if (rightToLeft) "\\u2066" else "\\u2067") + item + "\\u2069"
    }

    /**
     * Joins a list in its localization's patterns. Unless \`isolating\` is false,
     * items that run the other way from the localization are isolated.
     */
    fun list(
        items: List<String>, pair: Pair<String, String>, end: Pair<String, String>, start: String, middle: String,
        special: List<Ending> = emptyList(), rightToLeft: Boolean = false, isolating: Boolean = true,
    ): String {
        if (items.size < 2) return items.firstOrNull().orEmpty()
        val last = items.last()
        val match = special.firstOrNull { it.matches.containsMatchIn(last) }
        val (before, after) = if (items.size == 2) match?.pair ?: pair else match?.end ?: end
        val shown = if (isolating) items.map { isolated(it, rightToLeft) } else items
        // Keeps the list right to left when only its isolated items have strong characters.
        return (if (rightToLeft && shown != items) "\\u200F" else "") + shown.first() +
            shown.subList(1, items.size - 1).withIndex().joinToString("") { (i, item) -> (if (i == 0) start else middle) + item } +
            before + shown.last() + after
    }

    /** A number of units from now, in the pattern of its plural category unless it has a name. */
    fun relativeTime(
        value: Double, past: Map<String, String>, future: Map<String, String>, named: Map<Double, String>,
        localization: String,
    ): String {
        named.entries.firstOrNull { it.key == value }?.let { return it.value }
        val style = NumberStyle(fraction = 0..3)
        val patterns = if (1.0.withSign(value) < 0) past else future
        val category = cardinal(digits(abs(value), style), localization)
        return (patterns[category] ?: patterns["other"] ?: "{0}").replace("{0}", decimal(abs(value), style, localization))
    }

    /** ICU's zone for an identifier or an offset such as \`+09:00\`. */
    private fun icuZone(id: String): TimeZone =
        TimeZone.getTimeZone(if (id == "Z") "UTC" else if (id.startsWith("+") || id.startsWith("-")) "GMT$id" else id)

    /** An instant formatted from a skeleton, as \`Intl.DateTimeFormat\` formats its fields. */
    fun date(value: Instant, skeleton: String, zone: String?, localization: String, calendar: String? = null): String {
        val builder = Locale.Builder().setLanguageTag(localization)
        if (calendar != null) builder.setUnicodeLocaleKeyword("ca", calendar)
        val locale = builder.build()
        val pattern = DateTimePatternGenerator.getInstance(locale)
            .getBestPattern(skeleton, DateTimePatternGenerator.MATCH_HOUR_FIELD_LENGTH)
        val format = SimpleDateFormat(pattern, locale)
        format.timeZone = icuZone(zone ?: currentZone().id)
        // JavaScript's calendar has no Julian dates before 1582.
        (format.calendar as? GregorianCalendar)?.gregorianChange = Date(Long.MIN_VALUE)
        return format.format(Date(value.toEpochMilli()))
    }

    fun instant(milliseconds: Double): Instant =
        Instant.ofEpochMilli(if (milliseconds.isNaN()) 0L else milliseconds.toLong())

    /** A MessageFormat date/time literal; without an offset it is in \`zone\`, the current one by default. */
    fun instant(text: String, zone: String?): Instant {
        val at = if (zone == null) currentZone() else ZoneId.of(zone)
        return runCatching { OffsetDateTime.parse(text).toInstant() }
            .recoverCatching { LocalDateTime.parse(text).atZone(at).toInstant() }
            .recoverCatching { LocalDate.parse(text).atStartOfDay(at).toInstant() }
            .getOrDefault(Instant.EPOCH)
    }
}
`;
