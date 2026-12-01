// One shared tooltip for [data-tip] elements: shows instantly on hover, focus or click (native title is delayed).
// Fixed-position so scroll containers can't clip it.
const SEL = '[data-tip]:not([data-tip=""])';
const tip = document.body.appendChild(document.createElement("div"));
tip.className = "hint";
tip.hidden = true;
tip.setAttribute("aria-hidden", "true");
let pinned: HTMLElement | null = null;
const show = (a: HTMLElement) => {
  tip.textContent = a.dataset.tip!;
  tip.hidden = false;
  const r = a.getBoundingClientRect(),
    w = tip.offsetWidth,
    h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  tip.style.top = `${r.top - h - 6 < 8 ? r.bottom + 6 : r.top - h - 6}px`;
};
const hide = () => {
  tip.hidden = true;
  pinned = null;
};
document.addEventListener("mouseover", e => {
  const a = (e.target as Element).closest?.<HTMLElement>(SEL);
  if (a) show(a);
});
document.addEventListener("mouseout", e => {
  if ((e.target as Element).closest?.(SEL) && !pinned) tip.hidden = true;
});
document.addEventListener("focusin", e => {
  const t = e.target as HTMLElement;
  if (t.matches(SEL)) show(t);
});
document.addEventListener("focusout", hide);
document.addEventListener("click", e => {
  const a = (e.target as Element).closest?.<HTMLElement>(SEL);
  if (a && a !== pinned) {
    show(a);
    pinned = a;
  } else hide();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") hide();
});
addEventListener("scroll", hide, { passive: true, capture: true });
