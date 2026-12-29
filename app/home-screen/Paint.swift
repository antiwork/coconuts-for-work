import SwiftUI
import WidgetKit

// The colours of a widget. One soft colour fills all of it, and its words, lines and bars are shades of the same one.
struct Paint {
  var ground, ink, soft, line, strong, rest, bad, good: Color
  var button, on: Color // A filled button and the words on it.
  var track: Color // The ground of buttons and meters. It stays pale with Increase Contrast, so what lies on it keeps its contrast.

  // Ground, ink, soft, line, strong, rest, and rest with 3:1 on the ground for Increase Contrast. Light, then dark.
  private static let table: [String: [UInt32]] = [
    "green": [0xD5F0E4, 0x002415, 0x083F28, 0xA2D0BC, 0x00693E, 0x8DC2AC, 0x409270,
      0x0E2B22, 0xEDFBF5, 0xA4DBC1, 0x1E553E, 0x4FD897, 0x276D4E, 0x2E825C],
    "teal": [0xD2EEF3, 0x002126, 0x083A42, 0xA0CCD3, 0x00606F, 0x8BBEC6, 0x438D99,
      0x08292F, 0xEDFAFC, 0xA4D8E0, 0x19515A, 0x4FD0E4, 0x236874, 0x2C7C8A],
    "blue": [0xDFE6FF, 0x0B174C, 0x182C7D, 0xB1BFF8, 0x1F45E0, 0x9EAFF4, 0x5C79EA,
      0x121E4E, 0xF4F6FF, 0xBFC8EB, 0x313F78, 0x93A9FF, 0x435391, 0x5A6CB1],
    "violet": [0xEAE1FF, 0x241049, 0x3F2177, 0xCBB6F5, 0x6A2FD6, 0xBEA4F1, 0x9368E3,
      0x27164A, 0xF8F6FF, 0xD0C5EB, 0x4B3775, 0xBDA0FF, 0x604A8F, 0x7861AC],
    "pink": [0xFDE0EE, 0x3C0A24, 0x641840, 0xEBB1CF, 0xB01E6B, 0xE39EC1, 0xC95C95,
      0x3B1027, 0xFFF3F9, 0xEBBCD3, 0x6A2D4D, 0xFF8AC4, 0x853E63, 0xA5527C],
    "orange": [0xFFE5D2, 0x391700, 0x602B08, 0xEABEA0, 0xA84300, 0xE1AE8B, 0xBF6D37,
      0x3A1C08, 0xFFF6EF, 0xEBC6A9, 0x693C1C, 0xFFA35C, 0x854F28, 0xA06234],
    "gray": [0xE6E6EB, 0x111113, 0x55555D, 0xB9B9C1, 0x111113, 0xB9B9C1, 0x808083,
      0x2C2C31, 0xF5F5F7, 0xB9B9C1, 0x5B5B63, 0xF5F5F7, 0x5B5B63, 0x78787C],
    "yellow": [0xFFD60A, 0x111111, 0x3D3500, 0xA98F00, 0x111111, 0xA98F00, 0x8D770D,
      0xFFD60A, 0x111111, 0x3D3500, 0xA98F00, 0x111111, 0xA98F00, 0x8D770D],
  ]

  // A task list is yellow while the main task that it shows is due soon, else gray. Any other widget keeps the colour that the
  // server gave it, or a steady one from its ID (`colorOf` of lib/data.ts). A tone never changes it: a person finds the widget by its colour.
  static func name(_ item: Item?, soon: Bool) -> String {
    guard let item else { return "gray" }
    if item.tiles?.first?.tasks == true { return soon ? "yellow" : "gray" }
    if let accent = item.accent, table[accent] != nil, accent != "gray", accent != "yellow" { return accent }
    let steady = ["blue", "orange", "violet", "teal", "pink"]
    return steady[item.id.unicodeScalars.reduce(7) { ($0 * 31 + Int($1.value)) % 9973 } % steady.count]
  }

  init(_ name: String) {
    let own = Self.table[name]!
    func shade(_ at: Int, high: Int? = nil) -> Color { Self.pair(own[at], own[at + 7], strong: high.map { (own[$0], own[$0 + 7]) }) }
    (ground, ink, soft, line) = (shade(0), shade(1), shade(2, high: 1), shade(3, high: 6))
    (strong, rest, track) = (shade(4), shade(5, high: 6), shade(3))
    // Yellow is as light in dark mode, so its words stay the dark ones.
    let light = name == "yellow"
    (bad, good) = (Self.pair(0xA8201A, light ? 0xA8201A : 0xFFA198), Self.pair(0x006038, light ? 0x006038 : 0x6BE3A2))
    (button, on) = (ink, light ? .white : ground)
  }

  // A tinted or clear Home Screen and the Lock Screen keep only how solid a colour is, so all is one colour, and what is less
  // important is fainter. Words on a filled button would be lost in it, so there the button is faint.
  static let plain: Paint = {
    var paint = Paint("gray")
    (paint.ink, paint.strong, paint.bad, paint.good, paint.on) = (.primary, .primary, .primary, .primary, .primary)
    (paint.soft, paint.line, paint.track, paint.rest, paint.button) = (.primary.opacity(0.75), .primary.opacity(0.3), .primary.opacity(0.3), .primary.opacity(0.45), .primary.opacity(0.28))
    return paint
  }()

  // `strong`: the light and the dark colour with Increase Contrast.
  private static func pair(_ light: UInt32, _ dark: UInt32, strong: (UInt32, UInt32)? = nil) -> Color {
    Color(uiColor: UIColor { look in
      let (light, dark) = look.accessibilityContrast == .high ? strong ?? (light, dark) : (light, dark)
      let hex = look.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    })
  }
}
