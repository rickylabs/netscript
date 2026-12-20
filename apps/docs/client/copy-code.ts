/** Runs the copy buttons of the code blocks, and says beside the button what happened. */

/** How long the answer stays beside the button. */
const ANSWER_MS = 4_000;

document.addEventListener('click', async ({ target }) => {
  const button = target instanceof Element
    ? target.closest<HTMLElement>('button[data-clipboard]')
    : null;
  const status = button?.nextElementSibling;
  if (!button || !status) return;
  const answer = (state: string, text: string) => {
    button.dataset.state = state;
    status.textContent = text;
  };
  try {
    await navigator.clipboard.writeText(button.dataset.clipboard ?? '');
    answer('copied', 'Copied');
  } catch {
    answer('rest', 'The browser did not allow the copy. Select the text to copy it.');
  }
  setTimeout(() => answer('rest', ''), ANSWER_MS);
});
