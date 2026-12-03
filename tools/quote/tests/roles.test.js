import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isApprover, isOfficialOutput } from '../../../quote/js/ui/roles.js';
import { sampleQuote, sampleSettings } from './helpers.js';

/** App state of a PC: the user named here, the approver of the settings, work folder or files mode. */
function state({ userName = '확정자', approver = '확정자', mode = 'folder' } = {}) {
  const settings = mode === 'files' ? null : { ...sampleSettings(), approver };
  return { userName, settings, mode };
}

function quoteWith(status) {
  const q = sampleQuote();
  q.meta.status = status;
  return q;
}

test('isApprover: the user of this PC is the approver named in the settings', () => {
  assert.equal(isApprover(state()), true);
  assert.equal(isApprover(state({ userName: '작성자' })), false);
  assert.equal(isApprover(state({ approver: '' })), false);
  assert.equal(isApprover(state({ userName: '', approver: '' })), false);
  assert.equal(isApprover(state({ mode: 'files' })), false); // files mode has no settings
  assert.equal(isApprover(null), false);
  assert.equal(isApprover({}), false);
});

test('isOfficialOutput: a final quote, in the work folder, on the approver\'s PC', () => {
  assert.equal(isOfficialOutput(state(), quoteWith('final')), true);
  for (const status of ['draft', 'review', 'imported']) {
    assert.equal(isOfficialOutput(state(), quoteWith(status)), false, status);
  }
  assert.equal(isOfficialOutput(state({ userName: '작성자' }), quoteWith('final')), false);
  assert.equal(isOfficialOutput(state({ approver: '' }), quoteWith('final')), false);
  assert.equal(isOfficialOutput(state({ mode: 'files' }), quoteWith('final')), false);
  // files mode with settings left over in the state still is not the work folder
  assert.equal(isOfficialOutput({ ...state(), mode: 'files' }, quoteWith('final')), false);
  assert.equal(isOfficialOutput(state(), null), false);
  assert.equal(isOfficialOutput(null, quoteWith('final')), false);
});
