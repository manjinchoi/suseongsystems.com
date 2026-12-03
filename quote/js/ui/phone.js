// Placeholder of the phone screen (the phone unit replaces this file).
import { html } from '../vendor/ui.js';
import { Empty } from './widgets.js';

/**
 * The phone screen: one quote file opened by hand, to read and make small changes (placeholder).
 * @returns {any}
 */
export function PhoneApp() {
  return html`
    <main class="app-stub app-stub--phone">
      <${Empty} title="휴대폰 화면 (준비 중)">
        <p class="ui-small ui-muted">견적 파일을 열어 보고 간단히 고치는 화면이 여기에 들어갑니다.</p>
      <//>
    </main>`;
}
