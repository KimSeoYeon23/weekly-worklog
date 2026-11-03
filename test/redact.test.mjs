import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSensitiveText } from '../lib/redact.mjs';

test('masks standalone and embedded credential formats without relying on field names', () => {
  const credentials = [
    `sk-${'A'.repeat(32)}`,
    `sk-proj-${'A'.repeat(24)}_${'B'.repeat(24)}-suffix`,
    `sk-svcacct-${'C'.repeat(48)}`,
    `sk-ant-api03-${'D'.repeat(48)}`,
    `github_pat_${'E'.repeat(24)}_${'F'.repeat(48)}`,
    `ntn_${'G'.repeat(48)}`,
    `ghp_${'H'.repeat(36)}`,
    `AKIA${'J'.repeat(16)}`,
  ];
  for (const credential of credentials) {
    for (const line of [credential, `참고: "${credential}"`, `https://example.invalid/?value=${credential}`]) {
      const redacted = redactSensitiveText(`작업 내용 보존\n${line}\n다음 문장 보존`);
      assert.equal(redacted, '작업 내용 보존\n[민감 정보 가능성이 있는 줄 제외]\n다음 문장 보존');
      assert(!redacted.includes(credential));
    }
  }
});

test('preserves ordinary work text and credential prefix names without a value', () => {
  const text = 'task-follow-up-configuration 작업 흐름 정리\nsk-proj- 형식 안내\ngithub_pat_ 형식 안내\nntn_ 형식 안내';
  assert.equal(redactSensitiveText(text), text);
});

test('preserves source line positions when redacting a multiline private-key block', () => {
  const text = '작업 내용\n-----BEGIN PRIVATE KEY-----\nopaque-fixture-block\n-----END PRIVATE KEY-----\n검증: 테스트 2개 통과';
  const lines = redactSensitiveText(text, { preserveLines: true }).split('\n');
  assert.deepEqual(lines, [
    '작업 내용',
    '[민감 정보 블록 제외]',
    '[민감 정보 블록 제외]',
    '[민감 정보 블록 제외]',
    '검증: 테스트 2개 통과',
  ]);
  assert.equal(redactSensitiveText(text), '작업 내용\n[민감 정보 블록 제외]\n검증: 테스트 2개 통과');
});
