/** Global error capture and a visible fatal-error screen. */
export function installErrorHandling(root = document.getElementById('fatal-error')) {
  const show = (title, err) => {
    const msg = err && err.stack ? err.stack : String(err);
    console.error(title, err);
    if (root) {
      root.hidden = false;
      root.textContent = `${title}\n\n${msg}`;
    }
  };
  window.addEventListener('error', (e) => show('Unhandled error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => show('Unhandled promise rejection', e.reason));
  return { fatal: show };
}
