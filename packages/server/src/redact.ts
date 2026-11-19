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
        : line.replace(
            /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi,
            '[이메일 제외]',
          ),
    )
    .join('\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}
