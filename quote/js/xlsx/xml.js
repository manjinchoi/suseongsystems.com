// A small XML reader for the parts of an .xlsx package. It runs unchanged in Node and in the browser (no DOMParser).
// It reads what spreadsheet programs write — elements, attributes, text, CDATA — and nothing more: a DOCTYPE is
// refused (so there are no entity tricks), names lose their namespace prefix, and text that is not one well-formed
// element is an error, never a guess.

const MESSAGES = Object.freeze({
  'not-zip': '엑셀(.xlsx) 파일이 아닙니다.',
  encrypted: '암호가 걸렸거나 옛 형식(.xls)인 파일입니다. 엑셀에서 .xlsx로 다시 저장한 뒤 가져오세요.',
  'too-large': '파일이 너무 큽니다.',
  'no-workbook': '엑셀 통합문서를 찾지 못했습니다.',
  'bad-xml': '파일 내용이 깨져 있어 읽지 못했습니다.',
});

/** The one error the xlsx reader throws for a file it cannot read: `code` says why, `message` is Korean text for the user. */
export class XlsxError extends Error {
  /**
   * @param {'not-zip'|'encrypted'|'too-large'|'no-workbook'|'bad-xml'} code
   * @param {{ cause?: unknown }} [options]
   */
  constructor(code, options) {
    super(MESSAGES[code] ?? MESSAGES['bad-xml'], options);
    this.name = 'XlsxError';
    this.code = code;
  }
}

// Deeper nesting than any spreadsheet part has; the limit keeps later tree walks far away from the call-stack limit.
const MAX_DEPTH = 256;

const NAME = /[^\s\/>=<"']+/y;
const ATTRIBUTE = /\s+([^\s\/>=<"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const TAG_END = /\s*(\/?)>/y;
const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function fail() {
  throw new XlsxError('bad-xml');
}

/** `&amp;`, `&#44032;`, `&#xAC00;` -> characters. Anything that is not one of the XML entities stays as written. */
function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(ENTITY, (whole, body) => {
    if (body[0] !== '#') return NAMED_ENTITIES[body];
    const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    const isCharacter = code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF);
    return isCharacter ? String.fromCodePoint(code) : '\uFFFD';
  });
}

function localName(qualifiedName) {
  const colon = qualifiedName.indexOf(':');
  return colon === -1 ? qualifiedName : qualifiedName.slice(colon + 1);
}

/** Stores one attribute under its local name. Namespace declarations are dropped; a plain name beats a prefixed one. */
function addAttribute(attrs, qualifiedName, rawValue) {
  const colon = qualifiedName.indexOf(':');
  if (colon === -1) {
    if (qualifiedName !== 'xmlns') attrs[qualifiedName] = decodeEntities(rawValue);
    return;
  }
  if (qualifiedName.startsWith('xmlns:')) return;
  const name = qualifiedName.slice(colon + 1);
  if (!Object.prototype.hasOwnProperty.call(attrs, name)) attrs[name] = decodeEntities(rawValue);
}

/**
 * Walks an XML document from start to end and reports what it finds, without building anything:
 * `open(name, attrs)` for every start tag, `close(name)` for every end tag (both for `<a/>`) and `text(chars)` for
 * the character data and CDATA inside the root element. Names are local names (`x:row` -> `row`, `r:id` -> `id`,
 * `xml:space` -> `space`), entities are decoded, comments and processing instructions are skipped.
 *
 * Throws XlsxError('bad-xml') when the text is not one well-formed element: unbalanced or malformed tags, a DOCTYPE,
 * text outside the root, a second root, nesting deeper than 256 levels. Errors thrown by a handler pass through.
 *
 * @param {string} text
 * @param {{ open?: (name: string, attrs: Record<string, string>) => void, close?: (name: string) => void,
 *           text?: (chars: string) => void }} handler
 */
export function scanXml(text, handler) {
  let src = String(text ?? '');
  if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
  if (src.includes('\r')) src = src.replace(/\r\n?/g, '\n');   // XML line-end rule: CR LF and lone CR read as LF
  const wantsOpen = typeof handler.open === 'function';
  const wantsClose = typeof handler.close === 'function';
  const wantsText = typeof handler.text === 'function';
  const openNames = [];   // qualified names of the elements that are still open
  let rootSeen = false;
  let pos = 0;

  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    const textEnd = lt === -1 ? src.length : lt;
    if (textEnd > pos) {
      if (openNames.length > 0) {
        if (wantsText) handler.text(decodeEntities(src.slice(pos, textEnd)));
      } else if (src.slice(pos, textEnd).trim() !== '') {
        fail();
      }
    }
    if (lt === -1) break;

    const next = src[lt + 1];
    if (next === '/') {
      const gt = src.indexOf('>', lt + 2);
      if (gt === -1) fail();
      const qualifiedName = src.slice(lt + 2, gt).trimEnd();
      if (openNames.pop() !== qualifiedName) fail();
      if (wantsClose) handler.close(localName(qualifiedName));
      pos = gt + 1;
    } else if (next === '?') {
      const end = src.indexOf('?>', lt + 2);
      if (end === -1) fail();
      pos = end + 2;
    } else if (next === '!') {
      if (src.startsWith('<!--', lt)) {
        const end = src.indexOf('-->', lt + 4);
        if (end === -1) fail();
        pos = end + 3;
      } else if (src.startsWith('<![CDATA[', lt) && openNames.length > 0) {
        const end = src.indexOf(']]>', lt + 9);
        if (end === -1) fail();
        if (wantsText && end > lt + 9) handler.text(src.slice(lt + 9, end));
        pos = end + 3;
      } else {
        fail();   // a DOCTYPE or other markup declaration: not allowed in office files
      }
    } else {
      NAME.lastIndex = lt + 1;
      const nameMatch = NAME.exec(src);
      if (nameMatch === null) fail();
      const qualifiedName = nameMatch[0];
      const attrs = {};
      let at = NAME.lastIndex;
      for (;;) {
        ATTRIBUTE.lastIndex = at;
        const attribute = ATTRIBUTE.exec(src);
        if (attribute === null) break;
        at = ATTRIBUTE.lastIndex;
        addAttribute(attrs, attribute[1], attribute[2] ?? attribute[3]);
      }
      TAG_END.lastIndex = at;
      const tagEnd = TAG_END.exec(src);
      if (tagEnd === null) fail();
      pos = TAG_END.lastIndex;
      if (openNames.length === 0) {
        if (rootSeen) fail();
        rootSeen = true;
      }
      const name = localName(qualifiedName);
      if (wantsOpen) handler.open(name, attrs);
      if (tagEnd[1] === '/') {
        if (wantsClose) handler.close(name);
      } else {
        openNames.push(qualifiedName);
        if (openNames.length > MAX_DEPTH) fail();
      }
    }
  }
  if (openNames.length > 0 || !rootSeen) fail();
}

/**
 * Parses an XML document into a tree of plain objects.
 * XmlNode = { name, attrs: { [name]: string }, children: [XmlNode], text } — `name` and the attribute names are local
 * names (see scanXml), `text` is the element's own character data joined together (text of child elements not included).
 *
 * Throws XlsxError('bad-xml') when the text is not well-formed, and XlsxError('too-large') when it has more than
 * `maxNodes` elements (a tree that size is not something a workbook's small parts ever need).
 *
 * @param {string} text
 * @param {{ maxNodes?: number }} [options]
 * @returns {{ name: string, attrs: Record<string, string>, children: object[], text: string }}
 */
export function parseXml(text, { maxNodes = 1_000_000 } = {}) {
  const top = { name: '', attrs: {}, children: [], text: '' };
  const path = [top];
  let count = 0;
  scanXml(text, {
    open(name, attrs) {
      count += 1;
      if (count > maxNodes) throw new XlsxError('too-large');
      const node = { name, attrs, children: [], text: '' };
      path[path.length - 1].children.push(node);
      path.push(node);
    },
    close() {
      path.pop();
    },
    text(chars) {
      path[path.length - 1].text += chars;
    },
  });
  return top.children[0];
}
