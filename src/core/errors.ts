/** On-screen error panel: on a phone there is no console to look at. */
const seen = new Map<string, number>();
const MAX_SHOWN = 6;

export function showError(message: string) {
  const count = (seen.get(message) ?? 0) + 1;
  seen.set(message, count);
  const panel = document.getElementById('errors');
  if (!panel || (count > 1 && count % 60 !== 0)) return;
  panel.hidden = false;
  panel.replaceChildren();
  const text = document.createElement('pre');
  text.textContent = [...seen].slice(-MAX_SHOWN).map(([m, n]) => (n > 1 ? `(x${n}) ${m}` : m)).join('\n\n');
  const button = (label: string, onTap: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', onTap);
    return b;
  };
  panel.append(
    text,
    button('Copy', () => void navigator.clipboard?.writeText(text.textContent ?? '').catch(() => {})),
    button('Dismiss', () => { panel.hidden = true; }),
    button('Reload', () => location.reload()),
  );
}

export const errorText = (e: unknown) =>
  e instanceof Error ? `${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').slice(0, 5).join('\n')}` : String(e);

export function installErrorDisplay() {
  window.addEventListener('error', (e) => showError(e.error ? errorText(e.error) : `${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => showError(errorText(e.reason)));
}
