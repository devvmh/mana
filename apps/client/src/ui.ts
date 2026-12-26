/** Small DOM helpers shared by the game modes. */

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

export function toast(msg: string): void {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(setTimeout(() => (el.hidden = true), 2500));
}

/** Say something to screen readers (a polite live region), e.g. whose turn it now is. */
export function announce(msg: string): void {
  const el = document.getElementById('announce');
  if (!el) return;
  el.textContent = '';
  // A fresh write in the next frame so a repeat of the same words is read again.
  requestAnimationFrame(() => (el.textContent = msg));
}
