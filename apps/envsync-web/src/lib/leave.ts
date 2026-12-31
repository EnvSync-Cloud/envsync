/** Opens another site. Waits a little, so the button stays busy until the page is gone. */
export function leave(url: string) {
  location.assign(url);
  return new Promise<void>((done) => setTimeout(done, 5_000));
}
