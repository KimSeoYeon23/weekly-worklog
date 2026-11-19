import { test, expect, type Page } from '@playwright/test';

const hash = 'a'.repeat(40);
const saved = {
  selected: ['api'],
  commits: [
    { date: '2026-11-02', repository: 'api', hash, subject: 'Fix parsing' },
  ],
  notes: { '2026-11-02': '확인한 작업 메모' },
  entries: [{ date: '2026-11-02', markdown: '### api\n- 저장된 초안' }],
  edited: true,
};

async function setup(page: Page, configured = false, aiConfigured = false) {
  await page.clock.install({ time: new Date('2026-11-02T03:00:00Z') });
  await page.route('**/api/bootstrap', (route) =>
    route.fulfill({
      json: {
        repositories: [
          { id: 'api', name: 'api' },
          { id: 'web', name: 'web' },
        ],
        repositoryWarnings: [],
        rootLabel: 'fixture',
        notionConfigured: configured,
        aiConfigured,
      },
    }),
  );
  await page.route('**/api/collect', (route) =>
    route.fulfill({
      json: {
        commits: saved.commits,
        warnings: [],
        diagnostics: [
          {
            repository: 'api',
            status: 'ok',
            totalInPeriod: 1,
            collected: 1,
            latestCommitDate: null,
          },
        ],
      },
    }),
  );
  await page.route('**/api/publish/preview', route => {
    const entries = route.request().postDataJSON().entries;
    return route.fulfill({ json: {
      previewId: 'e'.repeat(32),
      page: { id: '2'.repeat(32), title: '2026.11.02 ~ 2026.11.06', url: 'https://www.notion.so/' + '2'.repeat(32) },
      items: entries.map((entry: { date: string; markdown: string }, index: number) => ({ ...entry, id: index.toString(16).padStart(32, '0'), title: '반영할 초안', status: 'new', matches: [] })),
      existing: [], warnings: [],
    } });
  });
}

test('Notion links appear only after resolving the configured weekly page', async ({ page }) => {
  await setup(page, true, false);
  const url = 'https://www.notion.so/' + '2'.repeat(32);
  await page.route('**/api/notion?**', route => route.fulfill({ json: {
    page: { id: '2'.repeat(32), title: '2026.11.02 ~ 2026.11.06', url },
  } }));
  await page.goto('/');
  await expect(page.locator('#notion-page-link')).toHaveCount(0);
  await page.locator('#notion-settings-button').click();
  await expect(page.locator('#settings-dialog')).toContainText('NOTION_PARENT_PAGE_ID');
  await page.locator('#check-notion-button').click();
  await expect(page.locator('#connection-message')).toContainText('연결됐어요');
  await page.locator('#close-settings').click();
  await expect(page.locator('#notion-page-link')).toHaveAttribute('href', url);
});

test('collects commits, keeps dated notes, edits safely and preserves tab keyboard behavior', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '업무일지 초안 만들기' }),
  ).toBeDisabled();
  await page.getByRole('searchbox', { name: '저장소 검색' }).fill('api');
  await page.getByRole('checkbox', { name: 'api', exact: true }).check();
  await page.getByRole('button', { name: '커밋 불러오기' }).click();
  await expect(page.locator('#collection-status')).toContainText('1개 커밋');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('이슈: 요청 실패\n검증: 로컬 확인');
  await page.locator('#note-date').selectOption('2026-11-03');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('다음 날 메모');
  await page.locator('#note-date').selectOption('2026-11-02');
  await expect(
    page.getByRole('textbox', { name: '해당 날짜의 작업 메모' }),
  ).toHaveValue('이슈: 요청 실패\n검증: 로컬 확인');
  await page.getByRole('button', { name: '업무일지 초안 만들기' }).click();
  await expect(page.locator('#preview-content')).toContainText(
    'Fix parsing (aaaaaaa)',
  );
  await expect(page.locator('#preview-content')).toContainText('다음 날 메모');
  await page.getByRole('tab', { name: 'Markdown 편집' }).click();
  await page
    .getByLabel('2026-11-02 업무일지 Markdown')
    .fill('### 수정\n- <script>window.injected = true</script>');
  await page.getByRole('tab', { name: 'Markdown 편집' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: '미리보기' })).toBeFocused();
  await expect(page.locator('#preview-content')).toContainText(
    '<script>window.injected = true</script>',
  );
  expect(await page.evaluate(() => 'injected' in window)).toBe(false);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/react-desktop.png',
    fullPage: true,
  });
});

test('restores v1 drafts, persists edits and restores them after period changes and reload', async ({
  page,
}) => {
  await setup(page);
  await page.addInitScript((data) => {
    if (!localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06'))
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      );
  }, saved);
  await page.goto('/');
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  await page.getByRole('tab', { name: 'Markdown 편집' }).click();
  await page
    .getByLabel('2026-11-02 업무일지 Markdown')
    .fill('직접 편집한 초안');
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(page.locator('#empty-state')).toBeVisible();
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(
    '직접 편집한 초안',
  );
  await page.reload();
  await expect(page.locator('#preview-content')).toContainText(
    '직접 편집한 초안',
  );
});

test('regeneration cancellation preserves edited draft; copy and download retain Markdown', async ({
  page,
  context,
}) => {
  await setup(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  await page.goto('/');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: '초안 다시 만들기' }).click();
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  await page.getByRole('button', { name: '복사', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    '## 2026.11.02',
  );
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Markdown 파일 저장' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    '업무일지_2026-11-02_2026-11-06.md',
  );
});

test('locks editing while publishing and reports partial success without losing draft', async ({
  page,
}) => {
  await setup(page, true);
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/api/publish', async (route) => {
    await pending;
    await route.fulfill({
      json: {
        page: {
          id: '2'.repeat(32),
          title: '2026.11.02 ~ 2026.11.06',
          url: 'https://www.notion.so/' + '2'.repeat(32),
        },
        published: [],
        skipped: [],
        failed: '2026-11-02',
        error: '테스트 연결 실패',
        complete: false,
      },
    });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집' }).click();
  await page.getByRole('button', { name: '노션에 반영' }).click();
  await page.getByRole('button', { name: '선택한 1개 업무 반영' }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeDisabled();
  await expect(page.getByRole('button', { name: '연결 설정' })).toBeDisabled();
  finish();
  await expect(page.locator('#message')).toContainText('테스트 연결 실패');
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(
    saved.entries[0].markdown,
  );
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeEnabled();
});

test('publication comparison locks draft inputs while waiting and keeps drafts on read failure', async ({ page }) => {
  await setup(page, true);
  await page.addInitScript(data => localStorage.setItem('weekly-worklog:v1:2026-11-02:2026-11-06', JSON.stringify(data)), saved);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/publish/preview', async route => {
    await pending;
    await route.fulfill({ status: 502, json: { error: '기존 기록을 읽지 못했어요.' } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집' }).click();
  await page.getByRole('button', { name: '노션에 반영' }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeDisabled();
  await expect(page.getByRole('textbox', { name: '해당 날짜의 작업 메모' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '이전 주', exact: true })).toBeDisabled();
  finish();
  await expect(page.locator('#message')).toContainText('기존 기록을 읽지 못했어요.');
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(saved.entries[0].markdown);
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeEnabled();
  await expect(page.getByRole('dialog', { name: '노션 반영 전 확인' })).not.toBeVisible();
});

for (const width of [1280, 390]) {
  test(`publication review separates new, changed and unchanged tasks before a confirmed write at ${width}px`, async ({ page }) => {
    await setup(page, true);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(data => localStorage.setItem('weekly-worklog:v1:2026-11-02:2026-11-06', JSON.stringify(data)), saved);
    const old = { id: 'a'.repeat(32), date: '2026-11-02', title: '기존 업무', markdown: '### 기존 업무\n- 기존 내용 <script>window.injected=true</script>' };
    const items = [
      { id: 'b'.repeat(32), date: old.date, title: '동일 업무', markdown: old.markdown, status: 'unchanged', matches: [old.id] },
      { id: 'c'.repeat(32), date: old.date, title: '수정 업무', markdown: '### 수정 업무\n- 변경된 내용', status: 'changed', matches: [old.id] },
      { id: 'd'.repeat(32), date: old.date, title: '새 업무', markdown: '### 새 업무\n- 새 작업 내용', status: 'new', matches: [] },
    ];
    await page.route('**/api/publish/preview', route => route.fulfill({ json: { previewId: 'e'.repeat(32), page: { id: '2'.repeat(32), title: '2026.11.02 ~ 2026.11.06', url: 'https://www.notion.so/' + '2'.repeat(32) }, existing: [old], items, warnings: [] } }));
    let calls = 0;
    await page.route('**/api/publish', route => {
      calls++;
      const body = route.request().postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['end', 'previewId', 'selectedIds', 'start']);
      expect(body.previewId).toBe('e'.repeat(32));
      expect(body.selectedIds.sort()).toEqual(['c'.repeat(32), 'd'.repeat(32)]);
      return route.fulfill({ json: { page: { id: '2'.repeat(32), title: '2026.11.02 ~ 2026.11.06', url: 'https://www.notion.so/' + '2'.repeat(32) }, published: [old.date], skipped: [], complete: true } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '노션에 반영' }).click();
    const dialog = page.getByRole('dialog', { name: '노션 반영 전 확인' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: '2026-11-02 동일 업무 반영' })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: '2026-11-02 수정 업무 반영' })).not.toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: '2026-11-02 새 업무 반영' })).toBeChecked();
    expect(calls).toBe(0);
    await dialog.getByRole('button', { name: '돌아가기' }).click();
    await expect(dialog).not.toBeVisible();
    expect(calls).toBe(0);
    await page.getByRole('button', { name: '노션에 반영' }).click();
    const changed = dialog.locator('article').filter({ hasText: '수정 업무' });
    await changed.locator('summary').click();
    await expect(changed).toContainText('기존 내용 <script>window.injected=true</script>');
    await expect(changed).toContainText('변경된 내용');
    expect(await page.evaluate(() => (window as Window & { injected?: boolean }).injected)).toBeUndefined();
    await changed.getByRole('checkbox').check();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `artifacts/publication-review-${width}.png` });
    await dialog.getByRole('button', { name: '선택한 2개 업무 반영' }).click();
    await expect(dialog).not.toBeVisible();
    expect(calls).toBe(1);
    await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  });
}

test('storage failure retains notes across periods and unconfigured Notion stays honest', async ({
  page,
}) => {
  await setup(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('quota');
    };
  });
  await page.goto('/');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('저장 실패해도 유지할 메모');
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(
    page.getByRole('textbox', { name: '해당 날짜의 작업 메모' }),
  ).toHaveValue('저장 실패해도 유지할 메모');
  await expect(
    page.getByRole('button', { name: '노션에 반영' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: '연결 설정' }).click();
  await page.getByRole('button', { name: '연결 확인', exact: true }).click();
  await expect(page.locator('#connection-message')).toContainText(
    'NOTION_TOKEN',
  );
});

test('mobile viewport has no horizontal overflow and can generate a draft from notes', async ({
  page,
}) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('모바일 메모');
  await page.getByRole('button', { name: '업무일지 초안 만들기' }).click();
  await expect(page.locator('#preview-content')).toContainText('모바일 메모');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: 'artifacts/react-mobile.png', fullPage: true });
});

test('nested repository selection explains author filtering and clears stale diagnostics', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/api/bootstrap', (route) =>
    route.fulfill({
      json: {
        repositories: [
          { id: 'project', name: 'project' },
          { id: 'project/api', name: 'project/api' },
          { id: 'project/web', name: 'project/web' },
        ],
        repositoryWarnings: [],
        rootLabel: 'fixture',
        notionConfigured: false,
        aiConfigured: false,
      },
    }),
  );
  await page.route('**/api/collect', (route) => {
    expect(route.request().postDataJSON().repositories).toEqual([
      'project/api',
    ]);
    return route.fulfill({
      json: {
        commits: [],
        warnings: [],
        diagnostics: [
          {
            repository: 'project/api',
            status: 'author-empty',
            totalInPeriod: 4,
            collected: 0,
            latestCommitDate: null,
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: '저장소 검색' })
    .fill('project/api');
  await page
    .getByRole('checkbox', { name: 'project/api', exact: true })
    .check();
  await page.getByRole('button', { name: '커밋 불러오기' }).click();
  const results = page.getByRole('region', { name: '저장소별 수집 결과' });
  await expect(results).toContainText('기간 내 4건 · 작성자 일치 0건');
  await expect(results).toContainText(
    '기간 내 커밋은 있지만 Git 작성자 조건에 맞는 커밋은 없어요.',
  );
  await expect(results).toContainText('2026.11.02 — 2026.11.06');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/git-diagnostics-desktop.png',
    fullPage: true,
  });
  await page
    .getByRole('checkbox', { name: 'project/api', exact: true })
    .uncheck();
  await expect(results).toHaveCount(0);
  await page
    .getByRole('checkbox', { name: 'project/api', exact: true })
    .check();
  await page.getByRole('button', { name: '커밋 불러오기' }).click();
  await expect(results).toBeVisible();
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(results).toHaveCount(0);
});

test('mobile collection distinguishes empty history, missing author, limit and Git failure', async ({
  page,
}) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const diagnostics = [
    {
      repository: 'project/outside',
      status: 'period-empty',
      totalInPeriod: 0,
      collected: 0,
      latestCommitDate: '2026-10-30',
    },
    {
      repository: 'project/empty',
      status: 'period-empty',
      totalInPeriod: 0,
      collected: 0,
      latestCommitDate: null,
    },
    {
      repository: 'project/missing',
      status: 'missing-author',
      totalInPeriod: 2,
      collected: null,
      latestCommitDate: null,
    },
    {
      repository: 'project/busy',
      status: 'limit',
      totalInPeriod: 501,
      collected: null,
      latestCommitDate: null,
    },
    {
      repository: 'project/broken',
      status: 'error',
      totalInPeriod: null,
      collected: null,
      latestCommitDate: null,
    },
  ];
  await page.route('**/api/bootstrap', (route) =>
    route.fulfill({
      json: {
        repositories: diagnostics.map((item) => ({
          id: item.repository,
          name: item.repository,
        })),
        repositoryWarnings: [],
        rootLabel: 'fixture',
        notionConfigured: false,
        aiConfigured: false,
      },
    }),
  );
  await page.route('**/api/collect', (route) =>
    route.fulfill({
      json: {
        commits: [],
        warnings: ['일부 저장소를 수집하지 못했어요.'],
        diagnostics,
      },
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: '모두 선택', exact: true }).click();
  await page.getByRole('button', { name: '커밋 불러오기' }).click();
  const results = page.getByRole('region', { name: '저장소별 수집 결과' });
  await expect(results).toContainText('최근 커밋: 2026.10.30');
  await expect(results).toContainText('병합 커밋을 제외한 기록이 없어요.');
  await expect(results).toContainText('Git user.email 설정이 없어');
  await expect(results).toContainText('500개를 넘어요');
  await expect(results).toContainText('Git 기록을 읽지 못했어요');
  await expect(
    results.locator('li').filter({ hasText: 'project/missing' }),
  ).toContainText('작성자 일치 미확인');
  await expect(
    results.locator('li').filter({ hasText: 'project/broken' }),
  ).toContainText('기간 내 미확인');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/git-diagnostics-mobile.png',
    fullPage: true,
  });
});

test('inventory warnings remain visible while valid repositories can still be collected', async ({
  page,
}) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const warning = `unreadable/${'x'.repeat(150)}: 폴더를 읽을 수 없어 탐색에서 제외했어요.`;
  await page.route('**/api/bootstrap', (route) =>
    route.fulfill({
      json: {
        repositories: [{ id: 'api', name: 'api' }],
        repositoryWarnings: [warning],
        rootLabel: 'fixture',
        notionConfigured: false,
        aiConfigured: false,
      },
    }),
  );
  await page.goto('/');
  await expect(page.locator('.source-panel')).toContainText(warning);
  await page.getByRole('checkbox', { name: 'api', exact: true }).check();
  await page.getByRole('button', { name: '커밋 불러오기' }).click();
  await expect(page.locator('#collection-status')).toContainText('1개 커밋');
  await expect(page.locator('.source-panel')).toContainText(warning);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

const aiMarkdown =
  '### 요청 처리 개선\n- 이슈\n  - 빈 입력에서 작업이 중단됨\n- 해결\n  - 입력 파서의 빈 값 처리 보완\n  - 재시도 횟수 제한 추가\n  - 실패 응답을 구분하도록 수정\n- 검증\n  - 타입 검사 통과\n- 남은 작업\n  - 외부 연동 확인 대기\n- 참고\n  - api · aaaaaaa\n  - 메모 2026.11.02 1행';
const aiResult = {
  entries: [{ date: '2026-11-02', markdown: aiMarkdown }],
  taskCount: 1,
  model: 'gpt-5-mini',
};

const conversationSources = [
  {
    source: 'codex',
    project: 'api',
    title: '입력 오류 조사',
    date: '2026-11-02',
    text: '사용자 11:00\n대화 전용 근거 문장 <script>window.injected=true</script>\n\nAI 응답(미검증) 11:01\n입력 조건 보완을 제안함.',
    messageCount: 2,
    truncated: false,
  },
  {
    source: 'kiro',
    project: 'api',
    title: '안내 문구 검토',
    date: '2026-11-02',
    text: '사용자 12:00\n오류 안내를 쉽게 고치자.\n\nAI 응답(미검증) 12:00\n문구 변경을 논의함.',
    messageCount: 2,
    truncated: true,
  },
];

async function mockConversations(page: Page) {
  await page.route('**/api/conversations', (route) =>
    route.fulfill({
      json: {
        conversations: conversationSources.map((source, index) => ({
          id: (index ? 'b' : 'a').repeat(32),
          source: source.source,
          project: source.project,
          title: source.title,
          dates: [source.date],
          characters: source.text.length,
          messageCount: source.messageCount,
          truncated: source.truncated,
        })),
        warnings: ['테스트: 일부 기록을 제외했어요.'],
      },
    }),
  );
  await page.route('**/api/conversations/preview', (route) => {
    const ids = route.request().postDataJSON().ids;
    const sources = conversationSources.filter((_, index) =>
      ids.includes((index ? 'b' : 'a').repeat(32)),
    );
    return route.fulfill({
      json: {
        previewId: 'f'.repeat(32),
        sources,
        characters: sources.reduce(
          (sum, source) => sum + source.text.length,
          0,
        ),
      },
    });
  });
}

for (const viewport of [{ width: 1280, height: 960 }, { width: 390, height: 844 }]) {
  test(`conversation previews above 60000 characters allow generation and keep selection limits at ${viewport.width}px`, async ({ page }) => {
    // Selecting 50 conversations and capturing the full preview exceeds the default 30 seconds.
    test.setTimeout(60_000);
    await setup(page, false, true);
    await page.setViewportSize(viewport);
    const longText = '첫 작업. ' + '가'.repeat(21600) + '중간 작업 보존. ' + '나'.repeat(21600) + '마지막 작업.';
    const texts = Array.from({ length: 50 }, (_, index) => index === 0 ? longText : '검토 내용 '.repeat(1000));
    const conversations = Array.from({ length: 51 }, (_, index) => ({
      id: index.toString(16).padStart(32, '0'), source: 'codex', project: 'api',
      title: `작업 대화 ${index + 1}`, dates: ['2026-11-02'], characters: texts[index]?.length ?? 6000, messageCount: 1, truncated: false,
    }));
    await page.route('**/api/conversations', route => route.fulfill({ json: { conversations, warnings: [] } }));
    await page.route('**/api/conversations/preview', route => {
      expect(route.request().postDataJSON().ids).toEqual(conversations.slice(0, 50).map(item => item.id));
      const sources = conversations.slice(0, 50).map((item, index) => ({ ...conversationSources[0], title: item.title, text: texts[index] }));
      return route.fulfill({ json: { previewId: 'f'.repeat(32), sources, characters: sources.reduce((sum, item) => sum + item.text.length, 0) } });
    });
    let calls = 0;
    await page.route('**/api/generate', route => {
      calls++;
      expect(route.request().postDataJSON()).toEqual({
        start: '2026-11-02', end: '2026-11-06', commits: [], notes: {}, conversationPreviewId: 'f'.repeat(32),
      });
      return route.fulfill({ json: aiResult });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '대화 불러오기', exact: true }).click();
    const choices = page.getByRole('group', { name: '가져올 AI 대화 선택' }).getByRole('checkbox');
    for (let index = 0; index < 50; index++) await choices.nth(index).check();
    await expect(page.getByText('50 / 50개 선택', { exact: true })).toBeVisible();
    await choices.nth(50).click();
    await expect(choices.nth(50)).not.toBeChecked();
    await expect(page.locator('#message')).toContainText('50개까지');
    await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
    await expect(page.locator('#conversation-status')).toContainText(`${texts.reduce((sum, text) => sum + text.length, 0).toLocaleString()}자의 대화 자료를 준비했어요.`);
    await expect(page.getByRole('region', { name: '전송할 대화 미리보기' }).locator('article')).toHaveCount(50);
    await expect(page.locator('.conversation-transcript').first()).toHaveText(longText);
    await expect(page.locator('#ai-generate-button')).toBeEnabled();
    expect(calls).toBe(0);
    await page.screenshot({ path: `artifacts/conversation-large-preview-${viewport.width}.png`, fullPage: true });
    await page.locator('#ai-generate-button').click();
    await expect(page.locator('#preview-content')).toContainText('요청 처리 개선');
    expect(calls).toBe(1);
  });
}

test('select-all stops at the conversation limit, reports skipped ones and disables at the limit', async ({ page }) => {
  await setup(page, false, true);
  const conversations = Array.from({ length: 60 }, (_, index) => ({
    id: index.toString(16).padStart(32, '0'), source: 'codex', project: 'api',
    title: `작업 대화 ${index + 1}`, dates: ['2026-11-02'], characters: 100, messageCount: 1, truncated: false,
  }));
  await page.route('**/api/conversations', route => route.fulfill({ json: { conversations, warnings: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: '대화 불러오기', exact: true }).click();
  const selectAll = page.getByRole('button', { name: '전체 선택', exact: true });
  const note = page.locator('#conversation-selection-note');
  await expect(note).toHaveText('');
  await selectAll.click();
  await expect(page.getByText('50 / 50개 선택', { exact: true })).toBeVisible();
  await expect(note).toHaveText('50개까지 선택했어요. 나머지 10개는 선택하지 않았어요.');
  await expect(selectAll).toBeDisabled();
  // A new search replaces the skipped notice with the plain limit note.
  await page.getByPlaceholder('도구·프로젝트·대화 검색').fill('작업 대화 5');
  await expect(note).toHaveText('최대 50개까지 선택할 수 있어요.');
  await expect(page.getByRole('button', { name: '검색 결과 전체 선택', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '대화 선택 해제' }).click();
  await expect(note).toHaveText('');
});

test('local conversations require explicit preview and send only its reference without persisting transcripts', async ({
  page,
}) => {
  await setup(page, false, true);
  await mockConversations(page);
  let calls = 0;
  await page.route('**/api/generate', (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({
      start: '2026-11-02',
      end: '2026-11-06',
      commits: [],
      notes: {},
      conversationPreviewId: 'f'.repeat(32),
    });
    return route.fulfill({ json: aiResult });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: '대화 불러오기', exact: true })
    .click();
  await expect(page.locator('#conversation-status')).toContainText('2개 대화');
  await page
    .getByRole('checkbox', {
      name: 'Codex · api · 입력 오류 조사',
      exact: true,
    })
    .check();
  await expect(page.locator('#ai-generate-button')).toBeDisabled();
  await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
  const preview = page.getByRole('region', { name: '전송할 대화 미리보기' });
  await expect(preview).toContainText(conversationSources[0].text);
  expect(await page.evaluate(() => 'injected' in window)).toBe(false);
  expect(calls).toBe(0);
  await expect(page.locator('#ai-generate-button')).toBeEnabled();
  await page.screenshot({
    path: 'artifacts/conversation-desktop.png',
    fullPage: true,
  });
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#preview-content')).toContainText(
    '요청 처리 개선',
  );
  expect(calls).toBe(1);
  const storage = await page.evaluate(() => JSON.stringify(localStorage));
  expect(storage).not.toContain('대화 전용 근거 문장');
  expect(storage).not.toContain('f'.repeat(32));
  const draft = await page.evaluate(() =>
    JSON.parse(
      localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06')!,
    ),
  );
  expect(Object.keys(draft).sort()).toEqual([
    'commits',
    'edited',
    'entries',
    'notes',
    'selected',
  ]);
  await page.reload();
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole('group', { name: '가져올 AI 대화 선택' }),
  ).toHaveCount(0);
  await expect(page.locator('#preview-content')).toContainText(
    '요청 처리 개선',
  );
});

for (const viewport of [{ width: 1280, height: 960 }, { width: 390, height: 844 }]) {
  test(`Claude Code conversations support search, explicit preview and generation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, false, true);
    const source = { ...conversationSources[0], source: 'claude', title: '오류 처리 논의', text: '사용자 11:00\nClaude 전용 대화 근거\n\nAI 응답(미검증) 11:01\n입력 조건 보완을 제안함.' };
    let calls = 0;
    await page.route('**/api/conversations', route => route.fulfill({ json: {
      conversations: [{ id: 'c'.repeat(32), source: source.source, project: source.project, title: source.title,
        dates: [source.date], messageCount: source.messageCount, characters: source.text.length, truncated: false }], warnings: [],
    } }));
    await page.route('**/api/conversations/preview', route => {
      expect(route.request().postDataJSON().ids).toEqual(['c'.repeat(32)]);
      return route.fulfill({ json: { previewId: 'f'.repeat(32), sources: [source], characters: source.text.length } });
    });
    await page.route('**/api/generate', route => {
      calls++;
      expect(route.request().postDataJSON()).toEqual({ start: '2026-11-02', end: '2026-11-06', commits: [], notes: {}, conversationPreviewId: 'f'.repeat(32) });
      return route.fulfill({ json: { ...aiResult, entries: [{ date: source.date, markdown: '### 입력 처리 논의\n- 해결\n  - 입력 조건 보완을 제안함.\n- 참고\n  - Claude Code 대화 · api · 2026.11.02' }] } });
    });
    await page.goto('/');
    await expect(page.locator('.conversation-section')).toContainText('Claude Code');
    await page.getByRole('button', { name: '대화 불러오기', exact: true }).click();
    await page.getByRole('searchbox', { name: 'AI 대화 검색' }).fill('Claude');
    await page.getByRole('checkbox', { name: 'Claude Code · api · 오류 처리 논의', exact: true }).check();
    await expect(page.locator('#ai-generate-button')).toBeDisabled();
    await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
    await expect(page.getByRole('region', { name: '전송할 대화 미리보기' })).toContainText('Claude Code · api');
    expect(calls).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('.conversation-section').screenshot({ path: `artifacts/claude-conversation-${viewport.width}.png` });
    await page.locator('#ai-generate-button').click();
    await expect(page.locator('#preview-content')).toContainText('Claude Code 대화');
    expect(calls).toBe(1);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Claude 전용 대화 근거');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('f'.repeat(32));
    await page.reload();
    await expect(page.getByRole('region', { name: '전송할 대화 미리보기' })).toHaveCount(0);
    await expect(page.locator('#preview-content')).toContainText('Claude Code 대화');
  });
}

test('conversation changes clear preview; mobile search and failed generation preserve the draft', async ({
  page,
}) => {
  await setup(page, false, true);
  await mockConversations(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  await page.route('**/api/generate', (route) =>
    route.fulfill({
      status: 400,
      json: { error: '대화 미리보기가 만료됐어요. 다시 준비해주세요.' },
    }),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: '대화 불러오기', exact: true })
    .click();
  await page.getByRole('searchbox', { name: 'AI 대화 검색' }).fill('Kiro');
  await expect(
    page.getByRole('checkbox', {
      name: 'Codex · api · 입력 오류 조사',
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByRole('checkbox', {
      name: 'Kiro CLI · api · 안내 문구 검토',
      exact: true,
    })
    .check();
  await page.getByRole('searchbox', { name: 'AI 대화 검색' }).fill('');
  await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
  const preview = page.getByRole('region', { name: '전송할 대화 미리보기' });
  await expect(preview).toContainText('문구 변경을 논의함.');
  await page
    .getByRole('checkbox', {
      name: 'Codex · api · 입력 오류 조사',
      exact: true,
    })
    .check();
  await expect(preview).toHaveCount(0);
  await expect(page.locator('#ai-generate-button')).toBeDisabled();
  await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
  await expect(preview).toContainText('입력 조건 보완');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: 'artifacts/conversation-mobile.png',
    fullPage: true,
  });
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText('미리보기가 만료');
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  await page.getByRole('checkbox', { name: 'web', exact: true }).check();
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole('group', { name: '가져올 AI 대화 선택' }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: '대화 불러오기', exact: true })
    .click();
  await page
    .getByRole('checkbox', {
      name: 'Codex · api · 입력 오류 조사',
      exact: true,
    })
    .check();
  await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
  await expect(preview).toBeVisible();
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(preview).toHaveCount(0);
});

test('missing AI key still permits local conversation preview and read errors preserve existing drafts', async ({
  page,
}) => {
  await setup(page);
  await mockConversations(page);
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: '대화 불러오기', exact: true })
    .click();
  await page
    .getByRole('checkbox', {
      name: 'Codex · api · 입력 오류 조사',
      exact: true,
    })
    .check();
  await page.getByRole('button', { name: '선택한 대화 미리보기' }).click();
  await expect(
    page.getByRole('region', { name: '전송할 대화 미리보기' }),
  ).toBeVisible();
  await expect(page.locator('#ai-generate-button')).toBeDisabled();
  await page.route('**/api/conversations', (route) =>
    route.fulfill({ status: 400, json: { error: '로컬 기록 읽기 실패' } }),
  );
  await page
    .getByRole('button', { name: '대화 불러오기', exact: true })
    .click();
  await expect(page.locator('#conversation-status')).toContainText(
    '로컬 기록 읽기 실패',
  );
  await expect(
    page.getByRole('region', { name: '전송할 대화 미리보기' }),
  ).toHaveCount(0);
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
});

test('AI generation locks editing, sends selected sources, persists a validated work-unit draft', async ({
  page,
}) => {
  await setup(page, true, true);
  await page.addInitScript((data) => {
    if (!localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06'))
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify({
          ...data,
          notes: { '2026-11-02': '검증: 타입 검사 통과' },
        }),
      );
  }, saved);
  let finish!: () => void;
  let calls = 0;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/api/generate', async (route) => {
    calls++;
    const body = route.request().postDataJSON();
    expect(body.commits[0].hash).toBe(hash);
    expect(body.notes['2026-11-02']).toBe('검증: 타입 검사 통과');
    expect(Object.keys(body).sort()).toEqual([
      'commits',
      'end',
      'notes',
      'start',
    ]);
    await pending;
    await route.fulfill({ json: aiResult });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집' }).click();
  await expect(page.locator('#ai-generate-button')).toBeEnabled();
  await expect(page.locator('#ai-generate-button')).toHaveClass(
    /button-primary/,
  );
  await expect(page.locator('#generate-button')).toHaveText('커밋 원문 모으기');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#ai-generate-button')).toHaveText(
    'AI 초안 생성 중…',
  );
  const loading = page.getByRole('dialog', { name: '업무일지 초안을 만들고 있어요' });
  await expect(loading).toBeVisible();
  expect(await loading.evaluate(element => element.matches(':modal'))).toBe(true);
  const box = (await loading.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - 480)).toBeLessThan(2);
  await page.keyboard.press('Escape');
  await expect(loading).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await loading.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  expect(await loading.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.screenshot({ path: 'artifacts/generation-loading-desktop.png' });
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeDisabled();
  await expect(
    page.getByRole('textbox', { name: '해당 날짜의 작업 메모' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '노션에 반영' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '이전 주', exact: true }),
  ).toBeDisabled();
  finish();
  await expect(page.locator('#generation-dialog')).not.toBeVisible();
  await expect(page.locator('#ai-generate-button')).toBeFocused();
  await expect(page.locator('#preview-content')).toContainText(
    '요청 처리 개선',
  );
  await expect(page.locator('#preview-content')).toContainText(
    '메모 2026.11.02 1행',
  );
  await expect(page.locator('#preview-content')).toContainText(
    '빈 값 처리 보완',
  );
  await expect(page.locator('#preview-content')).toContainText(
    '재시도 횟수 제한 추가',
  );
  await expect(page.locator('#message')).toContainText('1개 업무로 AI 초안');
  await expect(page.locator('#preview-content')).toContainText('빈 입력에서 작업이 중단됨');
  await expect(page.locator('#preview-content')).toContainText('외부 연동 확인 대기');
  expect(calls).toBe(1);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/ai-draft-desktop.png',
    fullPage: true,
  });
  await page.reload();
  await expect(page.locator('#preview-content')).toContainText(
    '요청 처리 개선',
  );
  expect(calls).toBe(1);
});

test('AI provider failure and malformed replies preserve the edited draft', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  let malformed = false;
  let providerStatus = 502;
  let providerError = 'OpenAI 응답을 확인하지 못했어요.';
  await page.route('**/api/generate', (route) =>
    malformed
      ? route.fulfill({
          json: {
            ...aiResult,
            entries: [{ date: '2026-11-09', markdown: 'outside' }],
          },
        })
      : route.fulfill({
          status: providerStatus,
          json: { error: providerError },
        }),
  );
  await page.goto('/');
  await expect(page.locator('#ai-generate-button')).toBeEnabled();
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText(
    'OpenAI 응답을 확인하지 못했어요.',
  );
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  providerError = 'AI 작업 설명을 해당 업무의 해결 근거와 연결하지 못했어요. 기존 초안은 유지됩니다.';
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText(providerError);
  await expect(page.locator('#generation-dialog')).not.toBeVisible();
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  providerStatus = 504;
  providerError = 'AI 응답 시간이 초과됐어요. 기존 초안은 유지됩니다.';
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText(providerError);
  await expect(page.locator('#generation-dialog')).not.toBeVisible();
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  providerStatus = 502;
  providerError = 'AI 초안이 한국어로 작성되지 않았어요. 기존 초안은 유지됩니다.';
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText(providerError);
  await expect(page.locator('#generation-dialog')).not.toBeVisible();
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  for (const error of [
    'AI가 이슈로 분류한 대화의 설명·본문 근거를 빠뜨렸어요. 기존 초안은 유지됩니다.',
    'AI가 하루 업무 한도(10개)를 넘겼어요. 기존 초안은 유지됩니다.',
  ]) {
    providerError = error;
    await page.locator('#ai-generate-button').click();
    await expect(page.locator('#message')).toContainText(error);
    await expect(page.locator('#generation-dialog')).not.toBeVisible();
    await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  }
  malformed = true;
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#message')).toContainText(
    'AI 초안 응답을 확인하지 못했어요.',
  );
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06')!,
        ).entries[0].markdown,
    ),
  ).toBe(saved.entries[0].markdown);
});

test('cancelling AI regeneration sends no request and keeps the existing draft', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  let calls = 0;
  await page.route('**/api/generate', (route) => {
    calls++;
    return route.fulfill({ json: aiResult });
  });
  await page.goto('/');
  await expect(page.locator('#ai-generate-button')).toBeEnabled();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.locator('#ai-generate-button').click();
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  expect(calls).toBe(0);
});

test('missing AI credentials disables only AI and explains server-side setup', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('로컬에서 정리할 메모');
  await expect(page.locator('#ai-generate-button')).toBeDisabled();
  await expect(page.locator('#ai-status')).toContainText('OPENAI_API_KEY');
  await page.getByText('AI 연결 설정 안내', { exact: true }).click();
  await expect(page.locator('.ai-setup')).toContainText('서버를 재시작');
  await page.getByRole('button', { name: '업무일지 초안 만들기' }).click();
  await expect(page.locator('#preview-content')).toContainText(
    '로컬에서 정리할 메모',
  );
});

test('mobile AI draft flow remains readable without horizontal overflow', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/generate', async (route) => {
    await pending;
    await route.fulfill({
      json: {
        ...aiResult,
        entries: [
          {
            date: '2026-11-02',
            markdown:
              '### 브라우저 확인\n- 검증\n  - 브라우저 확인 완료\n- 참고\n  - 메모 2026.11.02 1행',
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page
    .getByRole('textbox', { name: '해당 날짜의 작업 메모' })
    .fill('검증: 브라우저 확인 완료');
  await page.locator('#ai-generate-button').click();
  const loading = page.getByRole('dialog', { name: '업무일지 초안을 만들고 있어요' });
  await expect(loading).toBeVisible();
  const box = (await loading.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(16);
  expect(box.width).toBeLessThanOrEqual(358);
  expect(Math.abs(box.x + box.width / 2 - 195)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - 422)).toBeLessThan(2);
  await expect(loading.locator('.generation-spinner')).toHaveCSS('animation-name', 'none');
  await page.screenshot({ path: 'artifacts/generation-loading-mobile.png' });
  finish();
  await expect(loading).not.toBeVisible();
  await expect(page.locator('#preview-content')).toContainText(
    '브라우저 확인 완료',
  );
  await expect(page.locator('#ai-status')).toContainText(
    '코드 일부와 작업 메모를 OpenAI로',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/ai-draft-mobile.png',
    fullPage: true,
  });
});

const weeklyMarkdown =
  '### 주간 업무 요약 · 2026.11.02 ~ 2026.11.06\n\n### 주요 업무\n- 요청 처리 개선 (11.02, 11.03)\n\n### 확인된 결과\n- 테스트 3개 통과 (11.03)\n\n### 이슈와 남은 일\n- 배포 대기 (11.03)';
const summaryStorageKey = 'weekly-worklog:summary:v1:2026-11-02:2026-11-06';
const pastNotionEntries = [{ date: '2026-10-26', markdown: '### 검수 접수 중복 방지\n- 해결\n  - 같은 요청의 작업 중복 생성을 방지함.\n- 검증\n  - 테스트 22개 통과, 외부 배포 미수행' }];
const pastNotionResponse = {
  page: { id: '2'.repeat(32), title: '2026.10.26 ~ 2026.10.30', url: 'https://www.notion.so/' + '2'.repeat(32) },
  entries: pastNotionEntries, warnings: [],
};

for (const viewport of [
  { width: 1280, height: 960 },
  { width: 390, height: 844 },
]) {
  test(`Notion import is visible before scrolling at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setup(page, true, false);
    await page.goto('/');
    const button = page.getByRole('button', { name: '노션 기록 불러오기', exact: true });
    await expect(button).toHaveCount(1);
    await expect(button).toBeInViewport();
    await expect(button).toBeEnabled();
    await expect(page.locator('.weekly-summary').getByRole('button', { name: '노션 기록 불러오기', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('.page-heading').screenshot({ path: `artifacts/notion-import-top-${viewport.width}.png` });
  });
}

test('imports the previous Notion week for review before explicit summary generation and persists it', async ({ page }) => {
  await setup(page, true, true);
  await page.addInitScript((data) => {
    if (!localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06'))
      localStorage.setItem('weekly-worklog:v1:2026-11-02:2026-11-06', JSON.stringify(data));
  }, saved);
  let aiCalls = 0;
  let reads = 0;
  await page.route('**/api/notion/entries?**', async (route) => {
    reads++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('start')).toBe('2026-10-26');
    expect(url.searchParams.get('end')).toBe('2026-10-30');
    await route.fulfill({ json: pastNotionResponse });
  });
  await page.route('**/api/summarize', async (route) => {
    aiCalls++;
    expect(route.request().postDataJSON()).toEqual({ start: '2026-10-26', end: '2026-10-30', entries: pastNotionEntries });
    await route.fulfill({ json: { markdown: '### 주요 업무\n- 접수 중복 방지 보완 (10.26)\n### 확인된 결과\n- 테스트 22개 통과, 외부 배포 미수행 (10.26)', model: 'gpt-5-mini' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await page.getByRole('button', { name: '노션 기록 불러오기', exact: true }).click();
  await expect(page.locator('#preview-content')).toContainText('검수 접수 중복 방지');
  expect(aiCalls).toBe(0);
  expect(reads).toBe(1);
  await page.locator('#summarize-button').click();
  await expect(page.locator('#summary-preview')).toContainText('외부 배포 미수행');
  const previous = await page.evaluate(() => JSON.parse(localStorage.getItem('weekly-worklog:v1:2026-10-26:2026-10-30')!));
  expect(previous.entries).toEqual(pastNotionEntries);
  await page.reload();
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(page.locator('#summary-preview')).toContainText('접수 중복 방지 보완');
  expect(aiCalls).toBe(1);
  expect(reads).toBe(1);
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(page.getByLabel('시작일')).toHaveValue('2026-11-02');
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(saved.entries[0].markdown);
});

test('Notion import cancellation, failed requests and malformed data preserve edited drafts and summaries', async ({ page }) => {
  await setup(page, true, true);
  await page.addInitScript(({ data, key }) => {
    localStorage.setItem('weekly-worklog:v1:2026-11-02:2026-11-06', JSON.stringify(data));
    localStorage.setItem(key, JSON.stringify({ markdown: '### 기존 요약\n- 검토한 요약', sourceEntries: data.entries }));
  }, { data: saved, key: summaryStorageKey });
  let calls = 0;
  await page.route('**/api/notion/entries?**', async (route) => {
    calls++;
    if (calls === 1) await route.fulfill({ status: 502, json: { error: '노션을 읽지 못했어요.' } });
    else await route.fulfill({ json: { ...pastNotionResponse, entries: [{ date: '2026-11-02', markdown: 'x'.repeat(12001) }] } });
  });
  await page.goto('/');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: '노션 기록 불러오기', exact: true }).click();
  expect(calls).toBe(0);
  for (let index = 0; index < 2; index++) {
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '노션 기록 불러오기', exact: true }).click();
    await expect(page.locator('#message')).toContainText(index === 0 ? '노션을 읽지 못했어요.' : '노션 기록 응답을 확인하지 못했어요.');
    await expect(page.locator('#summary-preview')).toContainText('검토한 요약');
  }
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(saved.entries[0].markdown);
});

test('mobile Notion import works without an AI key and locks controls while loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, true, false);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/notion/entries?**', async route => {
    await pending;
    await route.fulfill({ json: { ...pastNotionResponse, entries: [{ date: '2026-11-02', markdown: '### 노션에서 읽은 작업\n- 검토 기록' }], warnings: ['민감 정보로 보이는 줄을 제외했어요.'] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '노션 기록 불러오기', exact: true }).click();
  await expect(page.getByRole('button', { name: '노션 기록 불러오는 중…', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '이전 주', exact: true })).toBeDisabled();
  await expect(page.locator('#summarize-button')).toBeDisabled();
  finish();
  await expect(page.locator('#message')).toContainText('민감 정보로 보이는 줄을 제외했어요.');
  await expect(page.locator('#preview-content')).toContainText('노션에서 읽은 작업');
  await expect(page.locator('#summarize-button')).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('.weekly-summary').screenshot({ path: 'artifacts/notion-week-import-mobile.png' });
});

test('confirmed Notion replacement locks draft inputs and preserves materials and an existing summary', async ({ page }) => {
  await setup(page, true, true);
  await page.addInitScript(({ data, key }) => {
    localStorage.setItem('weekly-worklog:v1:2026-11-02:2026-11-06', JSON.stringify(data));
    localStorage.setItem(key, JSON.stringify({ markdown: '### 기존 요약\n- 기존 요약 보존', sourceEntries: data.entries }));
  }, { data: saved, key: summaryStorageKey });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const entries = [{ date: '2026-11-02', markdown: '### 노션의 원문\n- 배포 미수행' }];
  await page.route('**/api/notion/entries?**', async route => {
    await pending;
    await route.fulfill({ json: { ...pastNotionResponse, entries } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '노션 기록 불러오기', exact: true }).click();
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeDisabled();
  await expect(page.getByLabel('해당 날짜의 작업 메모')).toBeDisabled();
  finish();
  await expect(page.locator('#preview-content')).toContainText('노션의 원문');
  await expect(page.locator('#summary-preview')).toContainText('기존 요약 보존');
  await expect(page.locator('#summary-status')).toContainText('날짜별 초안이 변경됐어요');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06')!));
  expect(stored).toEqual({ ...saved, entries, edited: false });
  await page.locator('.weekly-summary').screenshot({ path: 'artifacts/notion-week-import-desktop.png' });
});
const weeklySaved = {
  ...saved,
  entries: [
    ...saved.entries,
    {
      date: '2026-11-03',
      markdown: '- 요청 처리 테스트 3개 통과\n- 배포 대기',
    },
  ],
};

test('weekly summary uses edited daily drafts, locks editing, persists separately and detects stale sources', async ({
  page,
}) => {
  await setup(page, true, true);
  await page.addInitScript((data) => {
    if (!localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06'))
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      );
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copied: string }).copied = text;
        },
      },
    });
  }, weeklySaved);
  let finish!: () => void;
  let calls = 0;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/api/summarize', async (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({
      start: '2026-11-02',
      end: '2026-11-06',
      entries: [
        { date: '2026-11-02', markdown: '### 수정\n- 직접 다듬은 일별 초안' },
        weeklySaved.entries[1],
      ],
    });
    await pending;
    await route.fulfill({
      json: { markdown: weeklyMarkdown, model: 'gpt-5-mini' },
    });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  await page
    .getByLabel('2026-11-02 업무일지 Markdown')
    .fill('### 수정\n- 직접 다듬은 일별 초안');
  await page.locator('#summarize-button').click();
  await expect(page.locator('#summarize-button')).toHaveText(
    '주간 요약 생성 중…',
  );
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toBeDisabled();
  await expect(page.getByLabel('해당 날짜의 작업 메모')).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '노션에 반영', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '이전 주', exact: true }),
  ).toBeDisabled();
  finish();
  await expect(page.locator('#summary-preview')).toContainText(
    '요청 처리 개선 (11.02, 11.03)',
  );
  await expect(page.getByLabel('2026-11-02 업무일지 Markdown')).toHaveValue(
    '### 수정\n- 직접 다듬은 일별 초안',
  );
  await page.getByText('주간 요약 Markdown 편집', { exact: true }).click();
  await page
    .getByLabel('주간 요약 Markdown', { exact: true })
    .fill(weeklyMarkdown + '\n- 검토 완료');
  await page
    .getByRole('button', { name: '주간 요약 복사', exact: true })
    .click();
  expect(
    await page.evaluate(() => (window as unknown as { copied: string }).copied),
  ).toBe(weeklyMarkdown + '\n- 검토 완료');
  const storage = await page.evaluate(
    (key) => ({
      daily: JSON.parse(
        localStorage.getItem('weekly-worklog:v1:2026-11-02:2026-11-06')!,
      ),
      summary: JSON.parse(localStorage.getItem(key)!),
    }),
    summaryStorageKey,
  );
  expect(Object.keys(storage.daily).sort()).toEqual([
    'commits',
    'edited',
    'entries',
    'notes',
    'selected',
  ]);
  expect(storage.summary.markdown).toContain('검토 완료');
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await expect(page.locator('#summary-preview')).toHaveCount(0);
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(page.locator('#summary-preview')).toContainText('검토 완료');
  await page.reload();
  await expect(page.locator('#summary-preview')).toContainText('검토 완료');
  expect(calls).toBe(1);
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  await page
    .getByLabel('2026-11-02 업무일지 Markdown')
    .fill('내용이 바뀐 일별 초안');
  await expect(page.locator('#summary-status')).toContainText(
    '날짜별 초안이 변경됐어요',
  );
  await expect(page.locator('#summary-preview')).toContainText('검토 완료');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/weekly-summary-desktop.png',
    fullPage: true,
  });
});

test('weekly summary failure, malformed replies and cancelled regeneration keep the previous summary', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.addInitScript(
    ({ data, summary, key }) => {
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      );
      localStorage.setItem(
        key,
        JSON.stringify({ markdown: summary, sourceEntries: data.entries }),
      );
    },
    { data: weeklySaved, summary: weeklyMarkdown, key: summaryStorageKey },
  );
  let calls = 0;
  await page.route('**/api/summarize', (route) => {
    calls++;
    return calls === 1
      ? route.fulfill({ status: 502, json: { error: '주간 요약 응답 오류' } })
      : route.fulfill({ json: { markdown: '', model: 'gpt-5-mini' } });
  });
  await page.goto('/');
  await expect(page.locator('#summary-preview')).toContainText('배포 대기');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.locator('#summarize-button').click();
  expect(calls).toBe(0);
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#summarize-button').click();
  await expect(page.locator('#message')).toContainText('주간 요약 응답 오류');
  await page.locator('#summarize-button').click();
  await expect(page.locator('#message')).toContainText(
    '주간 요약 응답을 확인하지 못했어요',
  );
  await expect(page.locator('#summary-preview')).toContainText('배포 대기');
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).markdown,
      summaryStorageKey,
    ),
  ).toBe(weeklyMarkdown);
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
});

test('weekly summary storage failure retains the summary across period changes', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.addInitScript((data) => {
    localStorage.setItem(
      'weekly-worklog:v1:2026-11-02:2026-11-06',
      JSON.stringify(data),
    );
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('weekly-worklog:summary:'))
        throw new DOMException('quota', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  }, saved);
  await page.route('**/api/summarize', (route) =>
    route.fulfill({ json: { markdown: weeklyMarkdown, model: 'gpt-5-mini' } }),
  );
  await page.goto('/');
  await page.locator('#summarize-button').click();
  await expect(page.locator('#summary-preview')).toContainText('테스트');
  await expect(page.locator('#message')).toContainText('브라우저');
  await page.getByRole('button', { name: '다음 주', exact: true }).click();
  await page.getByRole('button', { name: '이전 주', exact: true }).click();
  await expect(page.locator('#summary-preview')).toContainText('배포 대기');
  await expect(page.locator('#save-status')).toContainText(
    '현재 탭에만 보관 중',
  );
  // Leave the isolated page open until the test runner tears it down; reload would discard the fallback.
});

test('mobile weekly summary supports review and editing without overflow', async ({
  page,
}) => {
  await setup(page, false, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    (data) =>
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      ),
    saved,
  );
  await page.route('**/api/summarize', (route) =>
    route.fulfill({ json: { markdown: weeklyMarkdown, model: 'gpt-5-mini' } }),
  );
  await page.goto('/');
  await page.locator('#summarize-button').click();
  await expect(page.locator('#summary-preview')).toContainText(
    '테스트 3개 통과',
  );
  await page.getByText('주간 요약 Markdown 편집', { exact: true }).click();
  await page
    .getByLabel('주간 요약 Markdown', { exact: true })
    .fill(weeklyMarkdown + '\n- ' + 'long-source-'.repeat(30));
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: 'artifacts/weekly-summary-mobile.png',
    fullPage: true,
  });
});

test('corrupt saved summary preserves daily drafts and missing key disables generation', async ({
  page,
}) => {
  await setup(page);
  await page.addInitScript(
    ({ data, key }) => {
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      );
      localStorage.setItem(key, '{invalid');
    },
    { data: saved, key: summaryStorageKey },
  );
  await page.goto('/');
  await expect(page.locator('#preview-content')).toContainText('저장된 초안');
  await expect(page.locator('#message')).toContainText(
    '주간 요약을 읽지 못했어요',
  );
  await expect(page.locator('#summarize-button')).toBeDisabled();
  await expect(page.locator('#summary-status')).toContainText('OPENAI_API_KEY');
  expect(
    await page.evaluate((key) => localStorage.getItem(key), summaryStorageKey),
  ).toBe('{invalid');
});

test('stale warning remains visible for a saved summary when the API key is unavailable', async ({
  page,
}) => {
  await setup(page);
  await page.addInitScript(
    ({ data, summary, key }) => {
      localStorage.setItem(
        'weekly-worklog:v1:2026-11-02:2026-11-06',
        JSON.stringify(data),
      );
      localStorage.setItem(
        key,
        JSON.stringify({ markdown: summary, sourceEntries: data.entries }),
      );
    },
    { data: weeklySaved, summary: weeklyMarkdown, key: summaryStorageKey },
  );
  await page.goto('/');
  await page.getByRole('tab', { name: 'Markdown 편집', exact: true }).click();
  await page
    .getByLabel('2026-11-02 업무일지 Markdown')
    .fill('수정한 업무 기록');
  await expect(page.locator('#summary-status')).toContainText(
    '날짜별 초안이 변경됐어요',
  );
  await expect(page.locator('#summary-status')).toContainText('OPENAI_API_KEY');
  await expect(page.locator('#summarize-button')).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '주간 요약 복사', exact: true }),
  ).toBeEnabled();
});
