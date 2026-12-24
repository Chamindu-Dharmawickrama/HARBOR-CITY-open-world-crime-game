/** Seconds a notice stays on screen. */
const NOTICE_SECONDS = 10;

/** A line about the game itself, not the story ("part of the game stopped working"). Goes away by itself. */
export function showNotice(root: HTMLElement, text: string): void {
  const notice = document.createElement('div');
  notice.className = 'hc-notice';
  notice.setAttribute('role', 'status');
  notice.textContent = text;
  root.appendChild(notice);
  window.setTimeout(() => notice.remove(), NOTICE_SECONDS * 1000);
}

/** Covers the game while the browser has no graphics for it. Returns how to take the cover away. */
export function showGraphicsLost(root: HTMLElement, saved: Promise<boolean>): () => void {
  const cover = document.createElement('div');
  cover.className = 'hc-graphics-lost';
  cover.dataset['testid'] = 'graphics-lost';
  cover.setAttribute('role', 'alert');
  const heading = document.createElement('h2');
  heading.textContent = 'Graphics lost';
  const text = document.createElement('p');
  text.textContent =
    'The browser has reset the graphics. The game is paused and goes on as soon as they are back. ' +
    'If that takes longer than a few seconds, reload the page.';
  cover.append(heading, text);
  root.appendChild(cover);
  void saved.then((ok) => {
    if (ok) text.textContent += ' Your progress is saved.';
  });
  return () => cover.remove();
}
