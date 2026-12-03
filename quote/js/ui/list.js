// Placeholder of the quote list (the editor unit replaces this file).
import { html } from '../vendor/ui.js';
import { Empty } from './widgets.js';

/**
 * The list of the quotes in the work folder (placeholder).
 * @returns {any}
 */
export function QuoteList() {
  return html`
    <aside class="app-stub" aria-label="견적 목록">
      <${Empty} title="견적 목록 (준비 중)" />
    </aside>`;
}
