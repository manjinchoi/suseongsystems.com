// Placeholder of the quote editor (the editor unit replaces this file).
import { html } from '../vendor/ui.js';
import { Empty } from './widgets.js';

/**
 * The editor of the open quote (placeholder).
 * @returns {any}
 */
export function Editor() {
  return html`
    <section class="app-stub" aria-label="견적 편집">
      <${Empty} title="견적 편집 (준비 중)">
        <p class="ui-small ui-muted">왼쪽 목록에서 견적을 고르거나 새 견적을 만들면 여기서 편집합니다.</p>
      <//>
    </section>`;
}
