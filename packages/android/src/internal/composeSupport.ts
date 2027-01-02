// The Kotlin that Compose Multiplatform's accessors call: lookup in the
// generated resources, and formatting from each locale's patterns. It is
// common code, so it uses only what every Kotlin platform has.
import * as Option from "effect/Option";
import { categorySource } from "./categories";
import { indent, kotlinString } from "./kotlin";

/** What the support code is generated for. */
export interface ComposeSupportOptions {
  readonly name: string;
  /** The Kotlin expression for the resource that has the localization. */
  readonly marker: string;
  /** Every locale a text formats in: the project's, and any a text fell back to. */
  readonly locales: ReadonlyArray<string>;
  readonly timeZone: Option.Option<string>;
  /** Whether any message reads dates or times, which need kotlinx-datetime. */
  readonly hasDates: boolean;
}

export const composeSupportImports = [
  "androidx.compose.runtime.Composable",
  "kotlin.math.abs",
  "kotlin.math.floor",
  "kotlin.math.withSign",
  "org.jetbrains.compose.resources.ResourceEnvironment",
  "org.jetbrains.compose.resources.StringResource",
  "org.jetbrains.compose.resources.getString",
  "org.jetbrains.compose.resources.stringResource",
];

export const composeDateImports = [
  "kotlin.concurrent.Volatile",
  "kotlin.time.Instant",
  "kotlinx.datetime.LocalDate",
  "kotlinx.datetime.LocalDateTime",
  "kotlinx.datetime.TimeZone",
  "kotlinx.datetime.TimeZoneContext",
  "kotlinx.datetime.TransitionHandler",
  "kotlinx.datetime.atStartOfDayIn",
  "kotlinx.datetime.toInstant",
  "kotlinx.datetime.toLocalDateTime",
];

const zoneSource = ({ name, timeZone }: ComposeSupportOptions): string => `

    /** The time zone \`${name}.timeZone\` chose. */
    @Volatile var timeZone: TimeZone? = null

    private fun currentZone(): TimeZone = timeZone ?: ${Option.match(timeZone, {
      onNone: () => "TimeZoneContext.System.currentTimeZone()",
      onSome: (zone) => `TimeZoneContext.System.get(${kotlinString(zone)})`,
    })}`;

const dateSource = `

    /**
     * A date's text, with each field's letters in braces. The names of months,
     * weekdays (from Monday) and parts of the day (by hour) are joined by \`|\`.
     */
    class DatePattern(
        val pattern: String,
        val months: String = "",
        val weekdays: String = "",
        val periods: String = "",
        val digits: String = LATIN,
        val yearsAhead: Int = 0,
    )

    private val field = Regex("\\\\{(\\\\w+)\\\\}")

    private fun zoneOf(id: String): TimeZone = TimeZoneContext.System.getOrNull(id) ?: TimeZone.UTC

    /** An instant in its localization's pattern, as \`Intl.DateTimeFormat\` writes it. */
    fun date(value: Instant, patterns: Map<String, DatePattern>, zone: String?, localization: String): String {
        val pattern = patterns.getValue(localization)
        val at = value.toLocalDateTime(if (zone == null) currentZone() else zoneOf(zone))
        fun number(count: Int, letters: String): String =
            localized(count.toString().padStart(letters.length, '0'), pattern.digits)
        return field.replace(pattern.pattern) {
            val letters = it.groupValues[1]
            val year = at.year + pattern.yearsAhead
            when (letters) {
                "y" -> number(year, letters)
                "yy" -> number(year.mod(100), letters)
                "M", "MM" -> number(at.month.ordinal + 1, letters)
                "MMMM" -> pattern.months.split('|')[at.month.ordinal]
                "d", "dd" -> number(at.day, letters)
                "EEEE" -> pattern.weekdays.split('|')[at.dayOfWeek.ordinal]
                "H", "HH" -> number(at.hour, letters)
                "h", "hh" -> number(if (at.hour % 12 == 0) 12 else at.hour % 12, letters)
                "K", "KK" -> number(at.hour % 12, letters)
                "m", "mm" -> number(at.minute, letters)
                "s", "ss" -> number(at.second, letters)
                else -> pattern.periods.split('|')[at.hour]
            }
        }
    }

    fun instant(milliseconds: Double): Instant =
        Instant.fromEpochMilliseconds(if (milliseconds.isNaN()) 0L else milliseconds.toLong())

    /** A MessageFormat date/time literal; without an offset it is in \`zone\`, the current one by default. */
    fun instant(text: String, zone: String?): Instant {
        val at = if (zone == null) currentZone() else zoneOf(zone)
        return runCatching { Instant.parse(text) }
            .recoverCatching { LocalDateTime.parse(text).toInstant(at, TransitionHandler.USE_OFFSET_BEFORE) }
            .recoverCatching { LocalDate.parse(text).atStartOfDayIn(at) }
            .getOrDefault(Instant.fromEpochMilliseconds(0L))
    }`;

/** The support object's Kotlin source. */
export const composeSupportSource = (
  options: ComposeSupportOptions,
): string => `/** What \`${options.name}\`'s accessors share. */
internal object ${options.name}Support {
    private const val LATIN = "0123456789"${options.hasDates ? zoneSource(options) : ""}

    /** A message's resource, and its arguments as text. */
    class Text(val resource: StringResource, vararg val args: String)

    /** A message's text, given the localization Compose found resources in. Some platforms load them first. */
    @Composable
    fun show(message: (String) -> Text): String {
        val localization = stringResource(${options.marker})
        if (localization.isEmpty()) return ""
        val text = message(localization)
        return fill(stringResource(text.resource), text.args)
    }

    suspend fun load(environment: ResourceEnvironment, message: (String) -> Text): String {
        val text = message(getString(environment, ${options.marker}))
        return fill(getString(environment, text.resource), text.args)
    }

    private val slot = Regex("%%|%(\\\\d+)\\\\\\$s")

    private fun fill(format: String, args: Array<out String>): String =
        if (args.isEmpty()) format else slot.replace(format) {
            if (it.value == "%%") "%" else args[it.groupValues[1].toInt() - 1]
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

    enum class Rounding { CEILING, FLOOR, UP, DOWN, HALF_UP, HALF_DOWN, HALF_EVEN, HALF_CEILING, HALF_FLOOR }

    /** Which digits a number shows. \`increment\` counts in units of the last one. */
    class NumberStyle(
        val integer: Int = 1,
        val fraction: IntRange = 0..3,
        val significant: IntRange? = null,
        val grouping: Boolean = true,
        val rounding: Rounding = Rounding.HALF_UP,
        val increment: Int = 1,
    )

    /** A positive number: a decimal point, \`digits\` with no zeros around them, times ten to the \`exponent\`. */
    private class Decimal(val digits: String, val exponent: Int)

    private fun decimal(value: Double): Decimal {
        // \`1234.5\`, \`1.2E-5\` or, in JavaScript, \`1e+21\`.
        val (number, power) = value.toString().lowercase().split('e').let { it[0] to it.getOrElse(1) { "0" } }
        val integer = number.substringBefore('.')
        val all = integer + number.substringAfter('.', "")
        val digits = all.trimStart('0')
        val exponent = integer.length - (all.length - digits.length) + power.removePrefix("+").toInt()
        return Decimal(digits.trimEnd('0'), if (digits.isEmpty()) 0 else exponent)
    }

    /** A positive number to \`places\` after the point, as a whole number of the last one. */
    private fun rounded(value: Decimal, negative: Boolean, places: Int, style: NumberStyle): String {
        val length = value.exponent + places
        val kept = if (length <= 0) "0" else value.digits.take(length).padEnd(length, '0')
        val rest = if (length < 0) "0".repeat(-length) + value.digits else value.digits.drop(length)
        var quotient = 0
        var remainder = 0
        for (digit in kept) {
            val next = remainder * 10 + (digit - '0')
            quotient = next / style.increment
            remainder = next % style.increment
        }
        val isExact = rest.all { it == '0' }
        if (remainder == 0 && isExact) return kept
        // Twice what is left over, next to a whole increment.
        val half = when (val short = style.increment - 2 * remainder) {
            0 -> if (isExact) 0 else 1
            1 -> rest.padEnd(1, '0').let { if (it[0] != '5') it[0].compareTo('5') else if (it.drop(1).all { each -> each == '0' }) 0 else 1 }
            else -> -short
        }
        val up = when (style.rounding) {
            Rounding.CEILING -> !negative
            Rounding.FLOOR -> negative
            Rounding.UP -> true
            Rounding.DOWN -> false
            Rounding.HALF_UP -> half >= 0
            Rounding.HALF_DOWN -> half > 0
            Rounding.HALF_EVEN -> half > 0 || (half == 0 && quotient % 2 == 1)
            Rounding.HALF_CEILING -> half > 0 || (half == 0 && !negative)
            Rounding.HALF_FLOOR -> half > 0 || (half == 0 && negative)
        }
        return plus(kept, if (up) style.increment - remainder else -remainder)
    }

    private fun plus(digits: String, count: Int): String {
        var carry = count
        val sum = digits.reversed().map {
            val next = it - '0' + carry
            carry = next.floorDiv(10)
            '0' + next.mod(10)
        }
        return (if (carry > 0) carry.toString() else "") + sum.reversed().joinToString("")
    }

    /** A number's digits, as its plural rules and exact keys read them: \`-1.50\`. */
    fun digits(value: Double, style: NumberStyle, shift: Int = 0): String {
        if (value.isNaN()) return "NaN"
        val negative = 1.0.withSign(value) < 0
        val sign = if (negative) "-" else ""
        if (value.isInfinite()) return sign + "∞"
        val exact = decimal(abs(value)).let { if (it.digits.isEmpty()) it else Decimal(it.digits, it.exponent + shift) }
        val places = when {
            style.significant == null -> style.fraction.last
            exact.digits.isEmpty() -> 0
            else -> style.significant.last - exact.exponent
        }
        val whole = rounded(exact, negative, places, style) + "0".repeat(maxOf(0, -places))
        val shown = whole.padStart(maxOf(0, places) + 1, '0')
        val integer = shown.dropLast(maxOf(0, places)).trimStart('0')
        val fraction = shown.takeLast(maxOf(0, places)).trimEnd('0')
        val least = when {
            style.significant == null -> style.fraction.first
            integer.isNotEmpty() -> style.significant.first - integer.length
            fraction.isNotEmpty() -> style.significant.first + fraction.length - fraction.trimStart('0').length
            else -> style.significant.first - 1
        }
        val decimals = if (least > 0) fraction.padEnd(least, '0') else fraction
        return sign + integer.padStart(style.integer, '0') + if (decimals.isEmpty()) "" else ".$decimals"
    }

    /** A number as text, without formatting, as \`:string\` reads it. */
    fun plain(value: Double): String = when {
        value.isNaN() || value.isInfinite() -> value.toString()
        value == 0.0 -> "0"
        else -> digits(value, NumberStyle(fraction = 0..340))
    }

    /** What a percentage selects by: 100 times its value, to 15 digits. */
    fun percentage(value: Double): Double =
        if (value.isNaN() || value.isInfinite()) value else digits(value * 100, NumberStyle(significant = 1..15)).toDouble()

    fun truncate(value: Double): Double = kotlin.math.truncate(value)

    /** A number's text for each sign, with \`{0}\` for its digits. */
    class Signs(
        val positive: String,
        val negative: String,
        val zero: String = positive,
        val negativeZero: String = negative,
    )

    /** How a localization writes a number, by plural category where its unit depends on it. */
    class NumberPattern(
        val signs: Map<String, Signs>,
        val decimal: String,
        val group: String,
        val digits: String = LATIN,
        val notANumber: String = "NaN",
        val groupSize: Int = 3,
        val groupedFrom: Int = 4,
    )

    /** A way to format a number: 100 times itself with a \`shift\` of 2. */
    class NumberFormat(val style: NumberStyle, val shift: Int = 0, val patterns: Map<String, NumberPattern>)

    private fun localized(text: String, digits: String): String {
        if (digits == LATIN) return text
        val width = digits.length / 10
        return buildString {
            for (character in text) {
                if (character in '0'..'9') append(digits, (character - '0') * width, (character - '0' + 1) * width)
                else append(character)
            }
        }
    }

    private fun grouped(integer: String, pattern: NumberPattern): String {
        if (integer.length < pattern.groupedFrom) return integer
        val groups = integer.dropLast(3).reversed().chunked(pattern.groupSize).map { it.reversed() }.reversed()
        return (groups + integer.takeLast(3)).joinToString(pattern.group)
    }

    /** A number in its localization's pattern, as \`Intl.NumberFormat\` writes it. */
    fun number(value: Double, format: NumberFormat, localization: String): String {
        val pattern = format.patterns.getValue(localization)
        val digits = digits(value, format.style, format.shift)
        val unsigned = digits.removePrefix("-")
        val category = if (pattern.signs.size == 1) "other" else cardinal(digits, localization)
        val signs = pattern.signs[category] ?: pattern.signs.getValue("other")
        val isZero = unsigned != "∞" && unsigned.none { it in '1'..'9' }
        val text = when {
            isZero -> if (digits == unsigned) signs.zero else signs.negativeZero
            else -> if (digits == unsigned) signs.positive else signs.negative
        }
        val integer = unsigned.substringBefore('.')
        val shown = when {
            value.isNaN() -> pattern.notANumber
            value.isInfinite() -> unsigned
            else -> (if (format.style.grouping) grouped(integer, pattern) else integer) +
                (if ('.' in unsigned) pattern.decimal + unsigned.substringAfter('.') else "")
        }
        return text.replace("{0}", localized(shown, pattern.digits))
    }${options.hasDates ? dateSource : ""}

    /** How a list ends when its last item matches: with two items, or with more. */
    class Ending(val matches: Regex, val pair: Pair<String, String>, val end: Pair<String, String>)

    private fun isRightToLeft(code: Int): Boolean =
        code in 0x0590..0x08FF || code == 0x200F || code in 0xFB1D..0xFDFF || code in 0xFE70..0xFEFF ||
            code in 0x10800..0x10FFF || code in 0x1E800..0x1EFFF

    /** Whether text runs right to left, from its first strong character, if it has one. */
    private fun direction(text: String): Boolean? {
        var index = 0
        while (index < text.length) {
            val character = text[index]
            val isPair = character.isHighSurrogate() && index + 1 < text.length && text[index + 1].isLowSurrogate()
            val code = if (isPair) 0x10000 + ((character.code - 0xD800) shl 10) + (text[index + 1].code - 0xDC00) else character.code
            val isLetter = if (isPair) code < 0x1D000 || code in 0x1D400..0x1D7FF || code in 0x1E800..0x1EFFF || code >= 0x20000 else character.isLetter()
            if (isLetter || code == 0x061C || code == 0x200E || code == 0x200F) return isRightToLeft(code)
            index += if (isPair) 2 else 1
        }
        return null
    }

    /** An item in an isolate if it runs the other way from the localization. */
    private fun isolated(item: String, rightToLeft: Boolean): String = when (direction(item)) {
        null, rightToLeft -> item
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
        format: NumberFormat, localization: String,
    ): String {
        named.entries.firstOrNull { it.key == value }?.let { return it.value }
        val patterns = if (1.0.withSign(value) < 0) past else future
        val category = cardinal(digits(abs(value), format.style), localization)
        return (patterns[category] ?: patterns["other"] ?: "{0}").replace("{0}", number(abs(value), format, localization))
    }
}
`;
