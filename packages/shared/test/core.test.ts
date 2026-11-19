import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeConversationSelection,
  weekRange,
  shiftDate,
  validateRange,
  generateEntries,
  toMarkdown,
  markdownBlocks,
  writeDraft,
  readDraft,
} from '../src/core.ts';
import type { MarkdownBlock } from '../src/types.ts';

type Bullet = Extract<MarkdownBlock, { type: 'bulleted_list_item' }>;

test('KST week crosses month/year and uses Monday through Friday', () => {
  assert.deepEqual(weekRange(new Date('2026-11-01T16:00:00Z')), {
    start: '2026-11-02',
    end: '2026-11-06',
  });
  assert.deepEqual(weekRange(new Date('2027-01-02T00:00:00Z')), {
    start: '2026-12-28',
    end: '2027-01-01',
  });
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
});

test('range validation rejects impossible, reversed, oversized and injected dates', () => {
  for (const [start, end] of [
    ['2026-02-30', '2026-03-01'],
    ['2026-11-06', '2026-11-02'],
    ['2026-11-01', '2026-11-09'],
    ['--all', '2026-11-06'],
  ]) {
    assert.throws(() => validateRange(start, end));
  }
  assert.deepEqual(validateRange('2026-11-02', '2026-11-06'), [
    '2026-11-02',
    '2026-11-03',
    '2026-11-04',
    '2026-11-05',
    '2026-11-06',
  ]);
});

test('draft groups real commits, retains notes and does not invent verification', () => {
  const commits = [
    {
      date: '2026-11-02',
      repository: 'api',
      hash: 'a'.repeat(40),
      subject: 'Fix parsing',
    },
  ];
  const entries = generateEntries(commits, {
    '2026-11-03': '이슈: 요청 실패\n검증: 로컬 재현 확인',
  });
  assert.equal(entries.length, 2);
  assert.match(entries[0].markdown, /api/);
  assert.match(entries[0].markdown, /Fix parsing \(aaaaaaa\)/);
  assert.doesNotMatch(entries[0].markdown, /테스트 통과|배포 완료/);
  assert.match(entries[1].markdown, /검증: 로컬 재현 확인/);
  assert.match(toMarkdown(entries), /## 2026\.11\.02/);
  assert.deepEqual(generateEntries([], {}), []);
});

test('Markdown conversion preserves nested bullets and treats HTML as text', () => {
  const blocks = markdownBlocks(
    '### API\n- 이슈\n  - <script>alert(1)</script>\n- 해결\n본문',
  );
  assert.equal(blocks[0].type, 'heading_3');
  assert.equal(
    ((blocks[1] as Bullet).bulleted_list_item.children![0] as Bullet).bulleted_list_item.rich_text[0]
      .text.content,
    '<script>alert(1)</script>',
  );
  assert.equal(blocks[3].type, 'paragraph');
  assert.throws(() => markdownBlocks('x'.repeat(12001)));
});

test('failed browser storage keeps drafts available when switching periods', () => {
  const cache = new Map<string, string>();
  const storage = {
    setItem() {
      throw new Error('quota');
    },
    getItem() {
      return null;
    },
  };
  assert.equal(
    writeDraft(storage, cache, 'week-a', '{"note":"unsaved work"}'),
    false,
  );
  assert.equal(
    writeDraft(storage, cache, 'week-b', '{"note":"other work"}'),
    false,
  );
  assert.equal(readDraft(storage, cache, 'week-a'), '{"note":"unsaved work"}');
  const working = new Map<string, string>();
  const restoredStorage = {
    setItem(key: string, value: string) {
      working.set(key, value);
    },
    getItem(key: string) {
      return working.get(key) ?? null;
    },
  };
  assert.equal(
    writeDraft(restoredStorage, cache, 'week-a', '{"note":"saved work"}'),
    true,
  );
  assert.equal(cache.has('week-a'), false);
  assert.equal(
    readDraft(restoredStorage, cache, 'week-a'),
    '{"note":"saved work"}',
  );
});

test('storage unavailable still retains in-memory drafts', () => {
  const cache = new Map<string, string>();
  assert.equal(writeDraft(undefined, cache, 'week', 'content'), false);
  assert.equal(readDraft(undefined, cache, 'week'), 'content');
});

test('select-all merges visible conversations up to the limit and reports the skipped count', () => {
  const ids = (from: number, count: number) => Array.from({ length: count }, (_, index) => `id${from + index}`);
  assert.deepEqual(mergeConversationSelection(['id0'], ['id0', 'id1', 'id2']), { ids: ['id0', 'id1', 'id2'], skipped: 0 });
  assert.deepEqual(mergeConversationSelection(ids(0, 30), ids(0, 60)), { ids: ids(0, 50), skipped: 10 });
  assert.deepEqual(mergeConversationSelection(ids(0, 50), ids(0, 60)), { ids: ids(0, 50), skipped: 10 });
  assert.deepEqual(mergeConversationSelection(ids(0, 50), ids(0, 50)), { ids: ids(0, 50), skipped: 0 });
  assert.deepEqual(mergeConversationSelection([], ids(0, 3), 2), { ids: ['id0', 'id1'], skipped: 1 });
});
