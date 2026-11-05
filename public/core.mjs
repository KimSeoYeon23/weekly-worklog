export const MAX_CONVERSATIONS = 20;
export const MAX_CONVERSATION_SOURCES = MAX_CONVERSATIONS * 7;
export const MAX_CONVERSATION_CHARACTERS = 60000;

export function shiftDate(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function kstDate(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

export function weekRange(now = new Date()) {
  const today = kstDate(now);
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const start = shiftDate(today, -(day + 6) % 7);
  return { start, end: shiftDate(start, 4) };
}

export function requireValue(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

export function validateRange(start, end) {
  for (const date of [start, end]) {
    requireValue(
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date),
      '날짜 형식을 확인해주세요.',
    );
    const parsed = new Date(`${date}T12:00:00Z`);
    requireValue(
      !Number.isNaN(parsed.valueOf()) &&
        parsed.toISOString().slice(0, 10) === date,
      '존재하지 않는 날짜예요.',
    );
  }
  const span = (new Date(end) - new Date(start)) / 86400000;
  requireValue(
    span >= 0 && span <= 6,
    '기간은 시작일부터 최대 7일로 선택해주세요.',
  );
  return Array.from({ length: span + 1 }, (_, index) =>
    shiftDate(start, index),
  );
}

export function generateEntries(commits, notes) {
  const dates = [
    ...new Set([
      ...commits.map((c) => c.date),
      ...Object.keys(notes).filter((date) => notes[date]?.trim()),
    ]),
  ].sort();
  return dates.map((date) => {
    const daily = commits.filter((c) => c.date === date);
    const sections = [...new Set(daily.map((c) => c.repository))]
      .sort()
      .map((repository) => {
        const lines = daily
          .filter((c) => c.repository === repository)
          .map((c) => `- ${c.subject} (${c.hash.slice(0, 7)})`);
        return `### ${repository}\n${lines.join('\n')}`;
      });
    if (notes[date]?.trim())
      sections.push(`### 작업 메모\n${notes[date].trim()}`);
    return { date, markdown: sections.join('\n\n') };
  });
}

export function toMarkdown(entries) {
  return entries
    .filter((entry) => entry.markdown.trim())
    .map(
      (entry) =>
        `## ${entry.date.replaceAll('-', '.')}\n\n${entry.markdown.trim()}`,
    )
    .join('\n\n');
}

export function writeDraft(storage, cache, key, content) {
  cache.set(key, content);
  try {
    storage.setItem(key, content);
    cache.delete(key);
    return true;
  } catch {
    return false;
  }
}

export function readDraft(storage, cache, key) {
  return cache.get(key) ?? storage?.getItem(key) ?? null;
}

export function richText(text) {
  return Array.from({ length: Math.ceil(text.length / 1800) }, (_, i) => ({
    type: 'text',
    text: { content: text.slice(i * 1800, (i + 1) * 1800) },
  }));
}

export function markdownBlocks(markdown) {
  requireValue(
    typeof markdown === 'string' && markdown.length <= 12000,
    '하루 초안은 12,000자까지 반영할 수 있어요.',
  );
  const blocks = [];
  let parentBullet;
  for (const line of markdown.split('\n').filter((line) => line.trim())) {
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    const type = heading
      ? 'heading_3'
      : bullet
        ? 'bulleted_list_item'
        : 'paragraph';
    const block = {
      object: 'block',
      type,
      [type]: { rich_text: richText(heading?.[1] ?? bullet?.[2] ?? line) },
    };
    if (bullet?.[1] && parentBullet) {
      (parentBullet.bulleted_list_item.children ??= []).push(block);
    } else {
      blocks.push(block);
      parentBullet = bullet ? block : undefined;
    }
  }
  requireValue(
    blocks.length <= 90 &&
      blocks.every((b) => (b.bulleted_list_item?.children?.length ?? 0) <= 90),
    '초안의 줄 수가 많아요. 하루 90개 항목 이하로 줄여주세요.',
  );
  return blocks;
}
