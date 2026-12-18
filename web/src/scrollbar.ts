// No scroll bar in sight, so every band of colour reaches the edge. It appears when the mouse comes to
// the right edge, to be dragged. Only for a mouse: phones already hide theirs. The page still scrolls natively; this only shows where it is.
export function scrollbar() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const root = document.documentElement, bar = document.createElement('div'), thumb = document.createElement('i');
  bar.className = 'scrollbar';
  bar.setAttribute('aria-hidden', 'true');
  bar.append(thumb);
  document.body.append(bar);
  root.classList.add('own-bar');
  const sizes = () => { const view = innerHeight, all = root.scrollHeight, size = Math.max(48, (view * view) / all); return { view, all, size, track: view - size, way: all - view }; };
  const place = () => {
    const { size, track, way } = sizes();
    bar.hidden = way < 1;
    thumb.style.height = `${size}px`;
    thumb.style.transform = `translateY(${way < 1 ? 0 : (scrollY / way) * track}px)`;
  };
  let grip = 0;
  const follow = (e: PointerEvent) => { const { track, way } = sizes(); scrollTo({ top: ((e.clientY - grip) / track) * way, behavior: 'instant' }); };
  bar.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    const r = thumb.getBoundingClientRect();
    grip = e.clientY >= r.top && e.clientY <= r.bottom ? e.clientY - r.top : r.height / 2; // on the empty part: jump there
    bar.setPointerCapture(e.pointerId);
    bar.dataset.held = '';
    follow(e);
  });
  bar.addEventListener('pointermove', (e) => { if (bar.hasPointerCapture(e.pointerId)) follow(e); });
  bar.addEventListener('lostpointercapture', () => { delete bar.dataset.held; });
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  new ResizeObserver(place).observe(document.body);
  place();
}
