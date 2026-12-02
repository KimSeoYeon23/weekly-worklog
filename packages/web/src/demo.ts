import { validateRange } from '@weekly-worklog/shared';
import type {
  Bootstrap,
  Collection,
  Commit,
  ConversationIndex,
  ConversationPreview,
  Entry,
  GeneratedDraft,
  GeneratedSummary,
  NotionPage,
  Range,
  ResumePreview,
} from './types';

export const isRemoteHost = (): boolean => {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host !== '127.0.0.1' && host !== 'localhost';
};

export const demoBootstrap = (): Bootstrap => ({
  repositories: [
    { id: 'sample-web', name: 'sample-web' },
    { id: 'sample-api', name: 'sample-api' },
  ],
  repositoryWarnings: [],
  rootLabel: 'demo-workspace',
  notionConfigured: true,
  aiConfigured: true,
});

export const demoCollect = (range: Range, selected: string[]): Collection => {
  const dates = validateRange(range.start, range.end);
  const d0 = dates[0];
  const d1 = dates[Math.min(1, dates.length - 1)];
  const d2 = dates[Math.min(2, dates.length - 1)];

  const allCommits: Commit[] = [
    {
      date: d0,
      repository: 'sample-web',
      subject: '초안 편집기 자동 임시 저장 오류 수정',
      hash: 'a'.repeat(40),
    },
    {
      date: d1,
      repository: 'sample-web',
      subject: '주간 요약 복사 및 Markdown 내보내기 개선',
      hash: 'b'.repeat(40),
    },
    {
      date: d1,
      repository: 'sample-api',
      subject: 'Notion 주차 페이지 중복 검사 로직 보완',
      hash: 'c'.repeat(40),
    },
    {
      date: d2,
      repository: 'sample-api',
      subject: 'AI 초안 생성 타임아웃 안내 문구 정리',
      hash: 'd'.repeat(40),
    },
  ];

  const commits = allCommits.filter((c) => selected.includes(c.repository));
  const diagnostics = selected.map((repo) => {
    const count = commits.filter((c) => c.repository === repo).length;
    if (count > 0) {
      return {
        repository: repo,
        totalInPeriod: count,
        collected: count,
        latestCommitDate: null,
        status: 'ok' as const,
      };
    }
    return {
      repository: repo,
      totalInPeriod: 0,
      collected: 0,
      latestCommitDate: null,
      status: 'period-empty' as const,
    };
  });

  return {
    commits,
    warnings: [],
    diagnostics,
  };
};

export const demoConversations = (range: Range): ConversationIndex => {
  const dates = validateRange(range.start, range.end);
  const d0 = dates[0];
  const d1 = dates[Math.min(1, dates.length - 1)];
  return {
    conversations: [
      {
        id: '1'.repeat(32),
        source: 'claude',
        project: 'sample-web',
        title: '날짜 변경 시 임시 저장 충돌 원인 확인',
        dates: [d0],
        messageCount: 8,
        characters: 320,
        truncated: false,
      },
      {
        id: '2'.repeat(32),
        source: 'codex',
        project: 'sample-api',
        title: '노션 블록 비교 시 중복 등록 방지 점검',
        dates: [d1],
        messageCount: 6,
        characters: 260,
        truncated: false,
      },
    ],
    warnings: [],
  };
};

export const demoConversationPreview = (
  range: Range,
  ids: string[],
): ConversationPreview => {
  const dates = validateRange(range.start, range.end);
  const d0 = dates[0];
  const d1 = dates[Math.min(1, dates.length - 1)];
  const catalog = [
    {
      id: '1'.repeat(32),
      source: 'claude' as const,
      project: 'sample-web',
      title: '날짜 변경 시 임시 저장 충돌 원인 확인',
      date: d0,
      messageCount: 8,
      truncated: false,
      text: '사용자 요청: 기간을 바꿀 때 이전 주의 임시 저장 상태가 덮어쓰이지 않도록 확인.\n정리: 날짜 변경 직후 복원 결과를 검증해 기존 저장값을 보존하도록 수정함.',
    },
    {
      id: '2'.repeat(32),
      source: 'codex' as const,
      project: 'sample-api',
      title: '노션 블록 비교 시 중복 등록 방지 점검',
      date: d1,
      messageCount: 6,
      truncated: false,
      text: '사용자 요청: 같은 업무 제목을 다시 보낼 때 중복 블록이 생기지 않게 처리.\n정리: 미리보기 단계에서 기존 항목과 대조해 변경된 항목만 선택 반영하도록 보완함.',
    },
  ];
  const selected = catalog.filter((item) => ids.includes(item.id));
  const sources = (selected.length ? selected : [catalog[0]]).map(
    ({ id: _id, ...rest }) => rest,
  );
  const characters = sources.reduce((sum, item) => sum + item.text.length, 0);
  return {
    previewId: '3'.repeat(32),
    sources,
    characters,
  };
};

export const demoGenerateDraft = (
  range: Range,
  commits: Commit[],
  notes: Record<string, string>,
): GeneratedDraft => {
  const dates = validateRange(range.start, range.end);
  const d0 = dates[0];
  const d1 = dates[Math.min(1, dates.length - 1)];

  const entries: Entry[] = [
    {
      date: d0,
      markdown: [
        '### 초안 편집기 임시 저장 안정화 (sample-web)',
        '- 이슈: 기간 전환 직후 브라우저 임시 저장 키가 겹쳐 이전 초안이 덮어쓰일 수 있는 문제가 있었음',
        '- 해결: 복원 실패 시 덮어쓰기를 중단하고 안내 메시지를 띄우도록 보완함',
        '- 참고: 커밋 기록 및 메모',
      ].join('\n'),
    },
  ];

  if (d1 !== d0 || commits.length > 1 || Object.values(notes).some((v) => v.trim())) {
    entries.push({
      date: d1,
      markdown: [
        '### 노션 주차 페이지 중복 반영 방지 (sample-api)',
        '- 해결: 미리보기 단계에서 기존 노션 기록과 대조해 새 항목과 수정 후보만 선택 반영하도록 정리함',
        '- 남은 일: 실운영 브리지 연결 후 실제 노션 페이지에서 반영 동작 최종 확인',
        '- 참고: 커밋 기록 및 대화 발췌',
      ].join('\n'),
    });
  }

  return {
    entries,
    taskCount: entries.length,
    model: 'demo-preview',
  };
};

export const demoSummarize = (entries: Entry[]): GeneratedSummary => {
  const activeDates = entries.filter((e) => e.markdown.trim()).map((e) => e.date);
  const dateLabel = activeDates.length ? activeDates.join(', ') : '선택한 기간';
  return {
    markdown: [
      '### 주요 업무',
      '- 초안 편집기 브라우저 임시 저장 복원·보호 흐름 보완',
      '- 노션 주차 페이지 기존 기록 비교 및 중복 반영 방지 로직 점검',
      '',
      '### 확인된 결과',
      '- 데모 환경에서 날짜별 초안 생성, Markdown 편집 및 내보내기 흐름 확인',
      '',
      '### 이슈 및 남은 일',
      '- 실제 로컬 Git·AI 대화·노션 연동을 쓰려면 우측 상단 설정에서 로컬 브리지를 연결해 사용',
      '',
      `- 참고 날짜: ${dateLabel}`,
    ].join('\n'),
    model: 'demo-preview',
  };
};

export const demoNotionPage = (range: Range): NotionPage => {
  const id = '4'.repeat(32);
  return {
    id,
    title: `${range.start.replaceAll('-', '.')} ~ ${range.end.replaceAll('-', '.')}`,
    url: `https://www.notion.so/${id}`,
  };
};

export const demoImportNotion = (range: Range) => {
  const dates = validateRange(range.start, range.end);
  const d0 = dates[0];
  return {
    page: demoNotionPage(range),
    entries: [
      {
        date: d0,
        markdown: [
          '### 주간 업무 정리 도구 웹 배포 구조 검토',
          '- 해결: 정적 웹 UI는 Cloudflare Pages로 배포하고 로컬 브리지로 Git·AI 대화에 접근하는 방식 확정',
          '- 참고: 데모 샘플 노션 기록',
        ].join('\n'),
      },
    ],
    warnings: [],
  };
};

export const demoPreviewResume = (range: Range, months: number): ResumePreview => ({
  previewId: '5'.repeat(32),
  since: range.start,
  until: range.end,
  weeks: [
    {
      start: range.start,
      end: range.end,
      days: 2,
      characters: 420,
    },
  ],
  emptyWeeks: [],
  characters: 420,
  warnings: [`데모 모드에서는 ${months}개월 샘플 기록 1주만 미리봅니다.`],
});

export const demoMakeResume = (months: number): GeneratedSummary => ({
  markdown: [
    `## 주간 업무 기록 자동화 (최근 ${months}개월 데모)`,
    '### 로컬 Git·AI 대화 기반 업무일지 자동 정리 및 노션 연동 웹앱',
    '- 로컬 저장소 커밋·diff와 AI CLI 대화 기록을 수집해 한국어 업무일지와 주간 요약을 생성하고 기존 노션 주차 페이지에 중복 없이 반영하는 도구를 구현함.',
    '- 원격 웹 UI(Cloudflare Pages)와 로컬 브리지 간 페어링 토큰 인증 및 메모리 기반 BYOK 키 전달 구조를 적용해 민감 코드와 토큰이 외부 서버를 거치지 않도록 설계함.',
  ].join('\n'),
  model: 'demo-preview',
});
