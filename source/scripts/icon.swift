import AppKit
let image = NSImage(size: NSSize(width: 1024, height: 1024))
image.lockFocus()
NSColor(calibratedRed: 0.73, green: 0.85, blue: 0.62, alpha: 1).setFill()
NSBezierPath(roundedRect: NSRect(x: 64, y: 64, width: 896, height: 896), xRadius: 205, yRadius: 205).fill()
NSColor(calibratedRed: 0.16, green: 0.22, blue: 0.12, alpha: 1).setFill()
let mark = NSBezierPath()
let points: [(CGFloat, CGFloat)] = [(254,293),(254,728),(378,728),(512,527),(646,728),(770,728),(770,293),(646,293),(646,507),(512,305),(378,507),(378,293)]
mark.move(to:NSPoint(x:points[0].0,y:points[0].1))
for p in points.dropFirst() { mark.line(to:NSPoint(x:p.0,y:p.1)) }
mark.close();mark.fill();image.unlockFocus()
let rep = NSBitmapImageRep(data:image.tiffRepresentation!)!
try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"build/icon.png"))
