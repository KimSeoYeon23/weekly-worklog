const isAsciiLetter = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isAsciiDigit = (code: number): boolean => code >= 48 && code <= 57;
const isEmailLocalChar = (code: number): boolean =>
  isAsciiLetter(code) ||
  isAsciiDigit(code) ||
  code === 46 ||
  code === 95 ||
  code === 37 ||
  code === 43 ||
  code === 45;
const isEmailDomainChar = (code: number): boolean =>
  isAsciiLetter(code) || isAsciiDigit(code) || code === 46 || code === 45;

/** Replace email addresses in one line in linear time without quadratic regex backtracking. */
const redactEmails = (line: string): string => {
  if (!line.includes('@')) return line;
  let output = '';
  let cursor = 0;
  let search = 0;
  while (search < line.length) {
    const at = line.indexOf('@', search);
    if (at === -1) break;
    let start = at;
    while (start > cursor && isEmailLocalChar(line.charCodeAt(start - 1)))
      start--;
    if (start === at) {
      search = at + 1;
      continue;
    }
    let domainEnd = at + 1;
    while (domainEnd < line.length && isEmailDomainChar(line.charCodeAt(domainEnd)))
      domainEnd++;
    let letters = 0;
    let end = -1;
    for (let index = domainEnd - 1; index > at; index--) {
      const code = line.charCodeAt(index);
      if (isAsciiLetter(code)) letters++;
      else if (code === 46 && index > at + 1 && letters >= 2) {
        end = index + 1 + letters;
        break;
      } else {
        letters = 0;
      }
    }
    if (end !== -1) {
      output += `${line.slice(cursor, start)}[이메일 제외]`;
      cursor = end;
      search = end;
    } else {
      search = domainEnd;
    }
  }
  return cursor === 0 ? line : output + line.slice(cursor);
};

export function redactSensitiveText(
  text: string,
  { preserveLines = false }: { preserveLines?: boolean } = {},
): string {
  return text
    .replace(
      /-----BEGIN ([A-Z ]*(?:PRIVATE KEY|CERTIFICATE))-----[\s\S]*?-----END \1-----/g,
      (block) => preserveLines
        ? block.split('\n').map(() => '[민감 정보 블록 제외]').join('\n')
        : '[민감 정보 블록 제외]',
    )
    .split(/\r?\n/)
    .map((line) =>
      /api[_-]?key|token|password|secret|private[_-]?key|authorization|cookie|session[_-]?id|bearer\s|gh[pousr]_[a-z0-9]|\bgithub_pat_[a-z0-9_]{10}|\bsk-[a-z0-9_-]{10}|\bntn_[a-z0-9]{10}|AKIA[A-Z0-9]{12}/i.test(
        line,
      )
        ? '[민감 정보 가능성이 있는 줄 제외]'
        : redactEmails(line),
    )
    .join('\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}
