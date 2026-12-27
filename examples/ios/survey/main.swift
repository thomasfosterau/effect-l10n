import Foundation

struct Sample: Decodable {
  let locale: String
  let name: String
  let template: String
  let expected: String
}

let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let samples = try JSONDecoder().decode([Sample].self, from: data)
let date = Date(timeIntervalSince1970: 1_773_500_767)
var different = 0
for sample in samples {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: sample.locale)
  formatter.timeZone = TimeZone(identifier: "UTC")
  formatter.setLocalizedDateFormatFromTemplate(sample.template)
  let text = formatter.string(from: date)
  if text != sample.expected {
    different += 1
    print("DIFF|\(sample.locale)|\(sample.name)|\(sample.expected)|\(text)|\(formatter.dateFormat ?? "")")
  }
}
print("SURVEY \(different) of \(samples.count)")
