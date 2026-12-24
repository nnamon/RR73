/**
 * Fades the edge of a row that scrolls sideways while more of the row lies beyond it, so a button
 * cut by the edge reads as more to come. A Svelte action: it sets the classes `fade-l` and
 * `fade-r` on the row, and styles/base.css draws them.
 */
export function edgeFade(el: HTMLElement): { destroy(): void } {
  const update = () => {
    el.classList.toggle('fade-l', el.scrollLeft > 1);
    el.classList.toggle('fade-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  // The row's own width, and its content's: chips gain and lose digits as decodes come in.
  const sizes = new ResizeObserver(update);
  sizes.observe(el);
  for (const child of el.children) sizes.observe(child);
  el.addEventListener('scroll', update, { passive: true });
  update();
  return {
    destroy() {
      sizes.disconnect();
      el.removeEventListener('scroll', update);
    },
  };
}
