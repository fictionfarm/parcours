import Foundation

/// AppKit's measured button frames, in the web content's top-left coordinates.
/// These are observations for CSS clearance, never inputs to native layout.
struct TrafficLightMetrics: Equatable {
  let frames: [CGRect]
  let titlebarHeight: CGFloat

  var x: CGFloat { frames[0].midX }
  var y: CGFloat { frames[0].midY }
  var gap: CGFloat { frames[1].midX - frames[0].midX }
  var right: CGFloat { frames.map(\.maxX).max() ?? 0 }
  var bottom: CGFloat { frames.map(\.maxY).max() ?? 0 }
}
