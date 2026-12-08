/**
 * Lightweight lexical scanner for JS/MJS modules used by `scripts/check-quality.js`.
 * Tracks brace-matched function spans while ignoring strings, templates, regexes, and comments,
 * and checks for unused ESM imports.
 */

const KEYWORDS_NOT_FUNCTIONS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'else']);
const REGEX_PRE_TOKENS = new Set(['=', '(', '[', '{', ',', ';', ':', '!', '&', '|', '?', '+', '-', '*', '/', '%', '^', '~', '<', '>', '\n', '']);
const REGEX_PRE_WORDS = new Set(['return', 'case', 'throw', 'typeof', 'void', 'delete', 'await', 'yield', 'in', 'instanceof', 'of', 'else', 'do']);

function canStartRegex(prevChar, prevWord) {
  return REGEX_PRE_WORDS.has(prevWord) || REGEX_PRE_TOKENS.has(prevChar);
}

function readComment(src, i) {
  if (src[i + 1] === '/') {
    let j = i + 2;
    while (j < src.length && src[j] !== '\n') j++;
    return { text: src.slice(i, j), nextIndex: j, lineDelta: 0 };
  }
  let j = i + 2;
  let lineDelta = 0;
  while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) {
    if (src[j] === '\n') lineDelta++;
    j++;
  }
  return { text: src.slice(i, Math.min(src.length, j + 2)), nextIndex: Math.min(src.length, j + 2), lineDelta };
}

function readRegexLiteral(src, i) {
  let j = i + 1;
  let inClass = false;
  while (j < src.length && src[j] !== '\n') {
    if (src[j] === '\\') { j += 2; continue; }
    if (src[j] === '[') inClass = true;
    else if (src[j] === ']') inClass = false;
    else if (src[j] === '/' && !inClass) {
      j++;
      while (j < src.length && /[a-z]/i.test(src[j])) j++;
      return j;
    }
    j++;
  }
  return i + 1;
}

function readQuotedString(src, i, quote) {
  let j = i + 1;
  let lineDelta = 0;
  while (j < src.length) {
    if (src[j] === '\\') { if (src[j + 1] === '\n') lineDelta++; j += 2; continue; }
    if (src[j] === '\n') lineDelta++;
    if (src[j] === quote) return { nextIndex: j + 1, lineDelta };
    j++;
  }
  return { nextIndex: j, lineDelta };
}

function detectFunctionStart(recentCode) {
  const flat = recentCode.replace(/\s+/g, ' ').trimEnd();
  let m = flat.match(/(?:^|[;{}()\s])(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*$/);
  if (m) return m[1];
  m = flat.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*$/);
  if (m) return m[1];
  m = flat.match(/(?:^|[;{}])\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*$/);
  return (m && !KEYWORDS_NOT_FUNCTIONS.has(m[1])) ? m[1] : null;
}

function handleTemplateChar(src, i, st) {
  const ch = src[i];
  if (ch === '\\') {
    const nl = src[i + 1] === '\n';
    st.codeChars.push(' ', nl ? '\n' : ' ');
    if (nl) st.line++;
    return i + 2;
  }
  if (ch === '`') { st.inTemplate = false; st.codeChars.push(' '); st.prevSigChar = '`'; st.prevWord = ''; return i + 1; }
  if (ch === '$' && src[i + 1] === '{') {
    st.templateStack.push(st.braceDepth++);
    st.inTemplate = false;
    st.codeChars.push('${');
    st.prevSigChar = '{';
    st.prevWord = '';
    return i + 2;
  }
  if (ch === '\n') { st.line++; st.codeChars.push('\n'); } else { st.codeChars.push(' '); }
  return i + 1;
}

function handleNormalChar(src, i, st, rawLines) {
  const ch = src[i];
  if (ch === '\n') { st.line++; st.codeChars.push('\n'); return i + 1; }
  if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
    const tok = readComment(src, i);
    st.comments.push(tok.text);
    for (let k = 0; k < tok.lineDelta; k++) st.codeChars.push('\n');
    if (tok.lineDelta === 0) st.codeChars.push(' ');
    st.line += tok.lineDelta;
    return tok.nextIndex;
  }
  if (ch === '/' && canStartRegex(st.prevSigChar, st.prevWord)) { st.codeChars.push(' '); st.prevSigChar = '/'; st.prevWord = ''; return readRegexLiteral(src, i); }
  if (ch === '\'' || ch === '"') {
    const res = readQuotedString(src, i, ch);
    for (let k = 0; k < res.lineDelta; k++) st.codeChars.push('\n');
    if (res.lineDelta === 0) st.codeChars.push(' ');
    st.line += res.lineDelta;
    st.prevSigChar = ch;
    st.prevWord = '';
    return res.nextIndex;
  }
  if (ch === '`') { st.inTemplate = true; st.codeChars.push(' '); return i + 1; }
  return handlePunctuationChar(ch, i, st, rawLines);
}

function handlePunctuationChar(ch, i, st, rawLines) {
  if (ch === '{') {
    const fnName = detectFunctionStart(st.codeChars.slice(Math.max(0, st.codeChars.length - 160)).join(''));
    const ignored = /quality-ignore/.test(rawLines[st.line - 1] || '') || /quality-ignore/.test(rawLines[st.line - 2] || '');
    if (fnName && !ignored) st.fnStack.push({ name: fnName, depth: st.braceDepth, startLine: st.line });
    st.braceDepth++;
  } else if (ch === '}') {
    st.braceDepth--;
    if (st.templateStack.at(-1) === st.braceDepth) { st.templateStack.pop(); st.inTemplate = true; }
    if (st.fnStack.at(-1)?.depth === st.braceDepth) {
      const closed = st.fnStack.pop();
      st.functions.push({ name: closed.name, startLine: closed.startLine, endLine: st.line, lines: st.line - closed.startLine + 1 });
    }
  }
  st.codeChars.push(ch);
  if (!/\s/.test(ch)) {
    st.prevWord = /[A-Za-z0-9_$]/.test(ch) ? (/[A-Za-z0-9_$]/.test(st.prevSigChar) ? st.prevWord + ch : ch) : '';
    st.prevSigChar = ch;
  }
  return i + 1;
}

/**
 * Scan JS source into comment list, comment/string-stripped code, and function line spans.
 * @param {string} src
 * @returns {{ codeOnly: string, comments: string[], functions: Array<{ name: string, startLine: number, endLine: number, lines: number }> }}
 */
export function scanJavaScript(src) {
  const rawLines = src.split('\n');
  const st = {
    comments: [], codeChars: [], templateStack: [], fnStack: [], functions: [],
    inTemplate: false, braceDepth: 0, line: 1, prevSigChar: '', prevWord: ''
  };
  for (let i = 0; i < src.length;) {
    i = st.inTemplate ? handleTemplateChar(src, i, st) : handleNormalChar(src, i, st, rawLines);
  }
  return { codeOnly: st.codeChars.join(''), comments: st.comments, functions: st.functions };
}

function parseImportBindings(clause) {
  const names = [];
  let rest = clause.replace(/\*\s+as\s+([A-Za-z_$][\w$]*)/g, (_, ns) => { names.push(ns); return ''; });
  rest = rest.replace(/\{([^}]*)\}/g, (_, inside) => {
    for (const part of inside.split(',')) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const asMatch = cleaned.match(/^[A-Za-z_$][\w$]*\s+as\s+([A-Za-z_$][\w$]*)$/);
      names.push(asMatch ? asMatch[1] : cleaned);
    }
    return '';
  });
  for (const part of rest.split(',')) {
    const id = part.trim();
    if (/^[A-Za-z_$][\w$]*$/.test(id)) names.push(id);
  }
  return names;
}

/**
 * Detect imported identifiers never referenced anywhere outside their import declarations.
 * @param {string} codeOnly
 * @returns {string[]}
 */
export function findUnusedImports(codeOnly) {
  const bindings = [];
  const withoutImports = codeOnly.replace(/^\s*import\s+([\s\S]*?)\s+from\s*;\s*$|^\s*import\s+([\s\S]*?)\s+from\b[^\n;]*/gm, (full, c1, c2) => {
    bindings.push(...parseImportBindings(c1 || c2 || ''));
    return ' '.repeat(full.length);
  });
  return bindings.filter((id) => !new RegExp(`\\b${id}\\b`).test(withoutImports));
}
