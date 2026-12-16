export function revealMobileVehicle(frame: HTMLDivElement, lastAutoScroll: number): number {
  // Leave the scroll position alone after the passenger has moved the diagram.
  if (!frame.clientWidth) return lastAutoScroll;
  const expectedScroll = Math.min(lastAutoScroll, frame.scrollWidth - frame.clientWidth);
  if (frame.scrollLeft !== expectedScroll) return lastAutoScroll;

  // SVG bounding boxes exclude the strokes around the icons.
  const iconMargin = 6;
  const left = frame.getBoundingClientRect().left + frame.clientLeft + iconMargin;
  const right = left + frame.clientWidth - 2 * iconMargin;
  const markers = Array.from(frame.querySelectorAll(".vehicle-marker"), marker => marker.getBoundingClientRect());
  if (!markers.length) return expectedScroll;

  const first = Math.min(...markers.map(marker => marker.left));
  const last = Math.max(...markers.map(marker => marker.right));
  if (last - first <= right - left) {
    // Keep every marker in view when they fit together.
    frame.scrollLeft += first < left ? first - left : Math.max(0, last - right);
  } else if (!markers.some(marker => marker.left >= left && marker.right <= right)) {
    frame.scrollLeft += last - right;
  }
  return frame.scrollLeft;
}
