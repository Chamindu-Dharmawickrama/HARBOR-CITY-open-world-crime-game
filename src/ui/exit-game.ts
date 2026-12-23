/**
 * Leaves the game: closes the tab where the browser allows it, otherwise replaces the game with
 * the light exit page ("you can close this tab now").
 *
 * Browsers let a page close its tab only if a script opened the tab or nothing else was shown in
 * it before (opened from a link, not by typing the address into a tab in use). Going to another
 * page also unloads the game: full screen ends, the sound stops and the memory is freed.
 */
export function exitGame(): void {
  window.close();
  if (window.closed) return;
  const page = new URL(`${import.meta.env.BASE_URL}exit.html`, window.location.href);
  page.search = window.location.search;
  // Replaced, not added to the history: Back leaves the site instead of booting the game again.
  window.location.replace(page);
}
