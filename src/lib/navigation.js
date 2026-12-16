export function backSwipe(x, y, endX, endY, width, viewer = false) {
  const dx = endX - x, dy = Math.abs(endY - y)
  const edge = Math.min(42, width * .12)
  if (Math.abs(dx) < Math.max(64, Math.min(110,width * .19)) || Math.abs(dx) < 1.8 * dy) return false
  if (dx < 0) return x >= width - edge
  return !viewer || x <= edge
}

export function visit(path, tab) {
  const i = path.lastIndexOf(tab)
  return i === -1 ? [...path,tab] : path.slice(0,i+1)
}
