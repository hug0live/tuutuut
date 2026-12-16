export function revealMobileVehicle(frame: HTMLDivElement, lastAutoScroll: number): number {
  // Leave the scroll position alone after the passenger has moved the diagram.
  if (!frame.clientWidth) return lastAutoScroll;
  const expectedScroll = Math.min(lastAutoScroll, frame.scrollWidth - frame.clientWidth);
  if (frame.scrollLeft !== expectedScroll) return lastAutoScroll;

  const left = frame.getBoundingClientRect().left + frame.clientLeft;
  const right = left + frame.clientWidth;
  const markers = Array.from(frame.querySelectorAll(".vehicle-marker"), marker => marker.getBoundingClientRect());
  if (markers.some(marker => marker.left >= left && marker.right <= right)) return expectedScroll;

  // The rightmost marker is nearest the followed stop.
  const nearest = markers.reduce<DOMRect | undefined>((best, marker) =>
    !best || marker.right > best.right ? marker : best, undefined);
  if (nearest) {
    frame.scrollLeft += (nearest.left + nearest.right - left - right) / 2;
  }
  return frame.scrollLeft;
}
