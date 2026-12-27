import Foundation

struct Sample: Decodable {
  let locale: String
  let name: String
  let template: String
  let pattern: String
  let expected: String
}

let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let samples = try JSONDecoder().decode([Sample].self, from: data)
let date = Date(timeIntervalSince1970: 1_773_500_767)
var different = 0
var writtenDifferent = 0
for sample in samples {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: sample.locale)
  formatter.timeZone = TimeZone(identifier: "UTC")
  formatter.setLocalizedDateFormatFromTemplate(sample.template)
  let text = formatter.string(from: date)
  formatter.dateFormat = sample.pattern
  let written = formatter.string(from: date)
  if written != sample.expected {
    writtenDifferent += 1
    print("WRIT|\(sample.locale)|\(sample.name)|\(sample.expected)|\(written)|\(sample.pattern)")
  }
  if text != sample.expected {
    different += 1
    print("DIFF|\(sample.locale)|\(sample.name)|\(sample.expected)|\(text)|\(sample.template)")
  }
}
print("SURVEY \(different) of \(samples.count)")
print("SURVEY with written patterns \(writtenDifferent) of \(samples.count)")
