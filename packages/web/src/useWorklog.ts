import { useEffect, useRef, useState } from 'react';
import {
  weekRange,
  kstDate,
  validateRange,
  generateEntries,
  markdownBlocks,
  readDraft,
  writeDraft,
  toMarkdown,
  MAX_CONVERSATIONS,
  MAX_RESUME_MARKDOWN,
} from '@weekly-worklog/shared';
import {
  api,
  clearBridgeConfig,
  errorMessage,
  getBridgeConfig,
  parseBootstrap,
  parseCollection,
  parseDraft,
  parseGeneratedDraft,
  parseGeneratedSummary,
  parseStoredSummary,
  parsePageResponse,
  parsePublication,
  parsePublicationPreview,
  parseConversations,
  parseConversationPreview,
  parseNotionEntries,
  parseStoredResume,
  parseResumePreview,
  parseResumePage,
  setBridgeConfig,
} from './data';
import {
  demoBootstrap,
  demoCollect,
  demoConversationPreview,
  demoConversations,
  demoGenerateDraft,
  demoImportNotion,
  demoMakeResume,
  demoPreviewResume,
  demoSummarize,
  isRemoteHost,
} from './demo';
import type {
  BridgeConfig,
  Draft,
  Model,
  Range,
  ResumeSummary,
  WeeklySummary,
} from './types';

const unsavedDrafts = new Map<string, string>();
let browserStorage: Storage | undefined;
try {
  browserStorage = window.localStorage;
} catch {
  /* Keep the in-memory fallback when browser storage is blocked. */
}
const key = (range: Range) => `weekly-worklog:v1:${range.start}:${range.end}`;
const summaryKey = (range: Range) =>
  `weekly-worklog:summary:v1:${range.start}:${range.end}`;
const resumeKey = 'weekly-worklog:resume:v1';
const resumeNamesKey = 'weekly-worklog:resume-names:v1';
const restoreResume = () => {
  try {
    const raw = readDraft(browserStorage, unsavedDrafts, resumeKey);
    return raw ? parseStoredResume(raw) : null;
  } catch {
    return null;
  }
};
const initialNoteDate = (range: Range) =>
  validateRange(range.start, range.end).includes(kstDate())
    ? kstDate()
    : range.start;
const emptyConversations = () => ({
  conversations: [],
  conversationIds: [],
  conversationPreview: null,
  conversationWarnings: [],
  conversationStatus: '',
  conversationQuery: '',
});

function restore(range: Range, selected: string[]) {
  let draft: Draft = {
    selected,
    commits: [],
    notes: {},
    entries: [],
    edited: false,
  };
  let saveStatus = '이 브라우저에 임시 저장';
  let message = '';
  let summary: WeeklySummary | null = null;
  try {
    const raw = readDraft(browserStorage, unsavedDrafts, key(range));
    if (raw) {
      draft = parseDraft(raw, range);
      saveStatus = unsavedDrafts.has(key(range))
        ? '임시 저장 실패 · 현재 탭에만 보관 중'
        : '이 브라우저에서 저장한 기록을 불러왔어요';
    }
  } catch {
    message =
      '이 기간의 임시 저장 기록을 읽지 못했어요. 기존 저장값은 덮어쓰지 않았습니다.';
  }
  try {
    const raw = readDraft(browserStorage, unsavedDrafts, summaryKey(range));
    if (raw) summary = parseStoredSummary(raw, range);
    if (unsavedDrafts.has(summaryKey(range)))
      saveStatus = '임시 저장 실패 · 현재 탭에만 보관 중';
  } catch {
    message = [
      message,
      '이 기간의 주간 요약을 읽지 못했어요. 기존 저장값은 덮어쓰지 않았습니다.',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return {
    ...draft,
    summary,
    saveStatus,
    message,
    messageError: Boolean(message),
  };
}

export function useWorklog() {
  const [state, setState] = useState<Model>(() => {
    const range = weekRange();
    return {
      ...range,
      ...restore(range, []),
      ...emptyConversations(),
      resume: restoreResume(),
      resumePreview: null,
      resumeMonths: 3,
      resumeNames: readDraft(browserStorage, unsavedDrafts, resumeNamesKey) ?? '',
      resumePage: null,
      repositories: [],
      repositoryWarnings: [],
      serverReady: false,
      serverStatus: '로컬 서버 연결 중',
      demoMode: false,
      bridgeConnected: false,
      rootLabel: '불러오는 중',
      configured: false,
      aiConfigured: false,
      page: null,
      publicationPreview: null,
      publicationSelected: [],
      busy: '',
      tab: 'preview',
      query: '',
      noteDate: initialNoteDate(range),
      collectionStatus: '',
      collectionDiagnostics: [],
      connectionMessage: '',
    };
  });
  const current = useRef(state);

  function patch(changes: Partial<Model>) {
    const next = { ...current.current, ...changes };
    current.current = next;
    setState(next);
  }

  function notify(message: string, messageError = false) {
    patch({ message, messageError });
  }

  function updateDraft(changes: Partial<Draft>, extra: Partial<Model> = {}) {
    const next = { ...current.current, ...changes, ...extra, publicationPreview: null, publicationSelected: [] };
    const data: Draft = {
      selected: next.selected,
      commits: next.commits,
      notes: next.notes,
      entries: next.entries,
      edited: next.edited,
    };
    const stored = writeDraft(
      browserStorage,
      unsavedDrafts,
      key(next),
      JSON.stringify(data),
    );
    patchStored(next, stored);
  }

  function patchStored(next: Model, stored: boolean) {
    const time = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
    patch({
      ...next,
      saveStatus:
        stored && !unsavedDrafts.size
          ? `${time} 이 브라우저에 임시 저장`
          : '임시 저장 불가 · 복사해 보관해주세요',
      ...(!stored || unsavedDrafts.size
        ? {
            message:
              '브라우저 임시 저장을 사용할 수 없어요. 페이지를 닫기 전 초안과 주간 요약을 복사해 따로 보관해주세요.',
            messageError: true,
          }
        : {}),
    });
  }

  function updateSummary(summary: WeeklySummary, extra: Partial<Model> = {}) {
    const next = { ...current.current, summary, ...extra };
    const stored = writeDraft(
      browserStorage,
      unsavedDrafts,
      summaryKey(next),
      JSON.stringify(summary),
    );
    patchStored(next, stored);
  }

  async function loadServer() {
    const data = parseBootstrap(await api('/api/bootstrap'));
    const bridgeActive = Boolean(getBridgeConfig().url);
    patch({
      repositories: data.repositories,
      repositoryWarnings: data.repositoryWarnings,
      serverReady: true,
      demoMode: false,
      bridgeConnected: bridgeActive,
      configured: data.notionConfigured,
      aiConfigured: data.aiConfigured,
      rootLabel: data.rootLabel,
      serverStatus: bridgeActive ? '로컬 브리지 연결됨' : '로컬에서 실행 중',
      selected: current.current.selected
        .filter((id) => data.repositories.some((repo) => repo.id === id))
        .slice(0, 20),
    });
  }

  function enterDemoMode(notice?: string) {
    const data = demoBootstrap();
    const restoredSelected = current.current.selected.filter((id) =>
      data.repositories.some((repo) => repo.id === id),
    );
    const nextSelected = restoredSelected.length
      ? restoredSelected
      : data.repositories.map((repo) => repo.id);
    patch({
      repositories: data.repositories,
      repositoryWarnings: data.repositoryWarnings,
      serverReady: true,
      demoMode: true,
      bridgeConnected: false,
      configured: data.notionConfigured,
      aiConfigured: data.aiConfigured,
      rootLabel: data.rootLabel,
      serverStatus: '데모 모드',
      selected: nextSelected,
      message:
        notice ??
        '데모 모드로 열렸어요. 샘플 데이터로 체험하거나 우측 상단 설정에서 내 로컬 브리지·API 키를 연결해보세요.',
      messageError: false,
    });
  }

  useEffect(() => {
    let active = true;
    void loadServer().catch((error: unknown) => {
      if (!active) return;
      if (isRemoteHost() && !getBridgeConfig().url) {
        enterDemoMode();
        return;
      }
      patch({
        serverStatus: '서버 연결 필요',
        rootLabel: '연결 필요',
        message: errorMessage(error),
        messageError: true,
      });
    });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!unsavedDrafts.size) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      active = false;
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  function changeRange(start: string, end: string) {
    if (current.current.busy) return;
    try {
      validateRange(start, end);
    } catch (error) {
      notify(errorMessage(error), true);
      return;
    }
    const previous = current.current;
    const restored = restore({ start, end }, previous.selected);
    if (previous.serverReady)
      restored.selected = restored.selected.filter((id) =>
        previous.repositories.some((repo) => repo.id === id),
      );
    patch({
      ...restored,
      ...emptyConversations(),
      start,
      end,
      page: null,
      publicationPreview: null,
      publicationSelected: [],
      noteDate: initialNoteDate({ start, end }),
      collectionStatus: restored.commits.length
        ? '저장해둔 커밋 기록을 불러왔어요.'
        : '',
      collectionDiagnostics: [],
    });
  }

  function selectRepositories(selected: string[]) {
    if (current.current.busy) return;
    if (selected.length > 20) {
      notify(
        '한 번에 저장소를 20개까지 선택할 수 있어요. 검색으로 범위를 줄여주세요.',
        true,
      );
      return;
    }
    updateDraft(
      { selected, commits: [] },
      {
        ...emptyConversations(),
        collectionStatus: selected.length
          ? '저장소를 선택했어요. 커밋을 불러와주세요.'
          : '',
        collectionDiagnostics: [],
      },
    );
  }

  async function collect() {
    if (current.current.busy) return;
    const source = current.current;
    patch({
      busy: 'collect',
      message: '',
      messageError: false,
      collectionDiagnostics: [],
    });
    try {
      const raw = source.demoMode
        ? demoCollect(source, source.selected)
        : await api('/api/collect', {
            repositories: source.selected,
            start: source.start,
            end: source.end,
          });
      const result = parseCollection(raw, source);
      updateDraft(
        { commits: result.commits },
        {
          collectionStatus: result.commits.length
            ? `${result.commits.length}개 커밋을 불러왔어요. 초안에 반영할 준비가 됐어요.`
            : '수집된 커밋이 없어요. 아래 저장소별 결과를 확인해주세요.',
          collectionDiagnostics: result.diagnostics,
          ...(result.warnings.length
            ? {
                message: `일부 경로를 탐색하거나 저장소 기록을 가져오지 못했어요.\n${result.warnings.join('\n')}`,
                messageError: true,
              }
            : {}),
        },
      );
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  function generate() {
    const source = current.current;
    if (source.busy) return;
    if (
      source.entries.length &&
      !window.confirm(
        '현재 초안을 커밋과 메모로 다시 만들까요? 초안에서 직접 편집한 내용은 교체됩니다.',
      )
    )
      return;
    try {
      const entries = generateEntries(source.commits, source.notes);
      for (const entry of entries) markdownBlocks(entry.markdown);
      updateDraft(
        { entries, edited: false },
        {
          tab: 'preview',
          message: `${entries.length}일의 초안을 만들었어요. 내용을 확인하고 Markdown 편집에서 다듬어주세요.`,
          messageError: false,
        },
      );
      if (window.matchMedia('(max-width:800px)').matches)
        document.getElementById('draft-title')?.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches
            ? 'auto'
            : 'smooth',
          block: 'start',
        });
    } catch (error) {
      notify(errorMessage(error), true);
    }
  }

  async function generateAI() {
    const source = current.current;
    if (source.busy) return;
    if (source.conversationIds.length && !source.conversationPreview) {
      notify('선택한 대화의 미리보기를 먼저 확인해주세요.', true);
      return;
    }
    if (
      source.entries.length &&
      !window.confirm(
        '현재 초안을 AI로 다시 정리할까요? 초안에서 직접 편집한 내용은 교체됩니다.',
      )
    )
      return;
    patch({ busy: 'generate', message: '', messageError: false });
    try {
      const raw = source.demoMode
        ? demoGenerateDraft(source, source.commits, source.notes)
        : await api('/api/generate', {
            start: source.start,
            end: source.end,
            commits: source.commits,
            notes: source.notes,
            ...(source.conversationPreview
              ? { conversationPreviewId: source.conversationPreview.previewId }
              : {}),
          });
      const result = parseGeneratedDraft(raw, source);
      for (const entry of result.entries) markdownBlocks(entry.markdown);
      updateDraft(
        { entries: result.entries, edited: false },
        {
          tab: 'preview',
          message: `${result.taskCount}개 업무로 AI 초안을 정리했어요. 제목과 근거를 확인하고 내용을 다듬어주세요.`,
          messageError: false,
        },
      );
      if (window.matchMedia('(max-width:800px)').matches)
        document.getElementById('draft-title')?.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches
            ? 'auto'
            : 'smooth',
          block: 'start',
        });
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  async function importNotion() {
    const source = current.current;
    if (source.busy) return;
    if (source.entries.some((entry) => entry.markdown.trim()) &&
      !window.confirm('현재 날짜별 초안을 노션 기록으로 바꿀까요? 직접 편집한 초안은 교체됩니다. 커밋·메모와 주간 요약은 유지됩니다.'))
      return;
    patch({ busy: 'importNotion', message: '', messageError: false });
    try {
      const query = new URLSearchParams({ start: source.start, end: source.end });
      const raw = source.demoMode
        ? demoImportNotion(source)
        : await api(`/api/notion/entries?${query}`);
      const result = parseNotionEntries(raw, source);
      for (const entry of result.entries) markdownBlocks(entry.markdown);
      updateDraft({ entries: result.entries, edited: false }, {
        page: result.page,
        tab: 'preview',
        message: `${result.entries.length}일의 노션 기록을 불러왔어요. 내용을 확인한 뒤 주간 요약 만들기를 눌러주세요.${result.warnings.length ? `\n${result.warnings.join('\n')}` : ''}`,
        messageError: false,
      });
      document.getElementById('draft-title')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  async function summarize() {
    const source = current.current;
    if (source.busy) return;
    if (
      source.summary &&
      !window.confirm(
        '주간 요약을 다시 만들까요? 요약에서 직접 편집한 내용은 교체됩니다.',
      )
    )
      return;
    patch({ busy: 'summarize', message: '', messageError: false });
    try {
      const sourceEntries = source.entries
        .filter((entry) => entry.markdown.trim())
        .map(({ date, markdown }) => ({ date, markdown }));
      const raw = source.demoMode
        ? demoSummarize(sourceEntries)
        : await api('/api/summarize', {
            start: source.start,
            end: source.end,
            entries: sourceEntries,
          });
      const result = parseGeneratedSummary(raw);
      markdownBlocks(result.markdown);
      updateSummary(
        { markdown: result.markdown, sourceEntries },
        {
          message:
            '주간 업무 요약을 만들었어요. 원문과 비교해 확인된 결과와 남은 일을 검토해주세요.',
          messageError: false,
        },
      );
      document.getElementById('summary-title')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches
          ? 'auto'
          : 'smooth',
        block: 'start',
      });
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  // Reads the Notion week pages of the chosen period on the server; nothing is sent to OpenAI yet.
  const previewResume = async () => {
    const source = current.current;
    if (source.busy) return;
    const months = source.resumeMonths;
    patch({ busy: 'previewResume', resumePreview: null, message: '', messageError: false });
    try {
      const raw = source.demoMode
        ? demoPreviewResume(source, months)
        : await api('/api/resume/preview', { months });
      const resumePreview = parseResumePreview(raw);
      // A period changed during the read makes this result stale.
      if (current.current.resumeMonths === months) patch({ resumePreview });
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  };

  const makeResume = async () => {
    const source = current.current;
    const preview = source.resumePreview;
    if (source.busy || !preview) return;
    if (
      source.resume &&
      !window.confirm('이력서용 요약을 다시 만들까요? 기존 이력서용 요약은 교체됩니다.')
    )
      return;
    patch({ busy: 'resume', message: '', messageError: false });
    try {
      const raw = source.demoMode
        ? demoMakeResume(source.resumeMonths)
        : await api('/api/resume', { previewId: preview.previewId, names: source.resumeNames });
      const result = parseGeneratedSummary(
        raw,
        '이력서용 요약',
        MAX_RESUME_MARKDOWN,
      );
      markdownBlocks(result.markdown, MAX_RESUME_MARKDOWN);
      const resume: ResumeSummary = { markdown: result.markdown, since: preview.since, weeks: preview.weeks.length };
      patchStored(
        {
          ...current.current,
          resume,
          resumePage: null,
          message: `노션 ${preview.weeks.length}주 기록으로 이력서용 요약을 만들었어요. 원문과 비교해 결과 수치를 검토해주세요.`,
          messageError: false,
        },
        writeDraft(browserStorage, unsavedDrafts, resumeKey, JSON.stringify(resume)),
      );
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  };

  const demoNotionWriteNotice =
    '데모 모드에서는 실제 노션에 저장하지 않아요. 우측 상단에서 로컬 브리지를 연결하면 내 노션에 반영할 수 있어요.';

  // Creates the summary as a new Notion child page only on this explicit click; an existing page of the same period is reused.
  const createResumePage = async () => {
    const source = current.current;
    const resume = source.resume;
    if (source.busy || !resume) return;
    if (source.demoMode) {
      notify(demoNotionWriteNotice);
      return;
    }
    patch({ busy: 'resumeNotion', message: '', messageError: false });
    try {
      const { page, created } = parseResumePage(await api('/api/resume/notion', { markdown: resume.markdown }));
      // A summary replaced during the request belongs to another page.
      if (current.current.resume === resume) patch({ resumePage: page });
      notify(created
        ? `노션에 '${page.title}' 페이지를 만들었어요.`
        : `노션에 '${page.title}' 페이지가 이미 있어 새로 만들지 않았어요.`);
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  };

  async function loadConversations() {
    if (current.current.busy) return;
    const source = current.current;
    patch({
      ...emptyConversations(),
      busy: 'conversations',
      conversationStatus: '로컬 대화 기록을 확인하고 있어요…',
    });
    try {
      const raw = source.demoMode
        ? demoConversations(source)
        : await api('/api/conversations', {
            start: source.start,
            end: source.end,
            repositories: source.selected,
          });
      const result = parseConversations(raw, source);
      patch({
        conversations: result.conversations,
        conversationWarnings: result.warnings,
        conversationStatus: result.conversations.length
          ? `${result.conversations.length}개 대화를 찾았어요. 가져올 대화를 선택해주세요.`
          : '이 기간·작업 폴더에서 가져올 대화를 찾지 못했어요. 기간과 저장소를 확인해주세요.',
      });
    } catch (error) {
      patch({ conversationStatus: errorMessage(error) });
    } finally {
      patch({ busy: '' });
    }
  }

  function selectConversations(ids: string[]) {
    if (current.current.busy) return;
    if (ids.length > MAX_CONVERSATIONS) {
      notify(`대화는 한 번에 ${MAX_CONVERSATIONS}개까지 선택할 수 있어요.`, true);
      return;
    }
    patch({
      conversationIds: ids,
      conversationPreview: null,
      conversationStatus: ids.length
        ? `${ids.length}개 대화를 선택했어요. 전송할 내용을 미리 확인해주세요.`
        : '가져올 대화를 선택해주세요.',
    });
  }

  async function previewConversations() {
    if (current.current.busy) return;
    const source = current.current;
    patch({
      busy: 'previewConversations',
      conversationPreview: null,
      conversationStatus: '선택한 대화를 미리보기로 준비하고 있어요…',
    });
    try {
      const raw = source.demoMode
        ? demoConversationPreview(source, source.conversationIds)
        : await api('/api/conversations/preview', {
            start: source.start,
            end: source.end,
            ids: source.conversationIds,
          });
      const preview = parseConversationPreview(raw, source);
      patch({
        conversationPreview: preview,
        conversationStatus: `${preview.characters.toLocaleString()}자의 대화 자료를 준비했어요. 아래 내용을 확인한 뒤 AI 초안을 만들어주세요.`,
      });
    } catch (error) {
      patch({ conversationStatus: errorMessage(error) });
    } finally {
      patch({ busy: '' });
    }
  }

  async function copyText(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(message);
    } catch {
      notify(
        '클립보드에 접근하지 못했어요. Markdown 편집창에서 직접 복사해주세요.',
        true,
      );
    }
  }

  function download() {
    const source = current.current;
    const url = URL.createObjectURL(
      new Blob([toMarkdown(source.entries)], {
        type: 'text/markdown;charset=utf-8',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `업무일지_${source.start}_${source.end}.md`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function checkNotion() {
    if (current.current.busy) return;
    if (current.current.demoMode) {
      patch({
        connectionMessage:
          '데모 모드예요. 우측 상단 설정에서 로컬 브리지를 연결하면 내 노션 페이지 연결을 확인할 수 있어요.',
      });
      return;
    }
    patch({
      busy: 'connect',
      connectionMessage: '연결과 주차 페이지를 확인하고 있어요…',
    });
    try {
      await loadServer();
      if (!current.current.configured)
        throw new Error(
          '.env의 NOTION_TOKEN을 설정하고 서버를 재시작한 뒤 다시 확인해주세요.',
        );
      const range = current.current;
      const page = parsePageResponse(
        await api(`/api/notion?start=${range.start}&end=${range.end}`),
      );
      patch({
        page,
        connectionMessage: `연결됐어요. ${page.title} 페이지에 반영할 수 있어요.`,
      });
    } catch (error) {
      patch({ connectionMessage: errorMessage(error) });
    } finally {
      patch({ busy: '' });
    }
  }

  async function previewPublish() {
    if (current.current.busy) return;
    const source = current.current;
    if (source.demoMode) {
      notify(demoNotionWriteNotice);
      return;
    }
    patch({ busy: 'previewPublish', publicationPreview: null, publicationSelected: [], message: '', messageError: false });
    try {
      const preview = parsePublicationPreview(await api('/api/publish/preview', {
        start: source.start, end: source.end,
        entries: source.entries.filter(entry => entry.markdown.trim()),
      }), source);
      if (current.current.start !== source.start || current.current.end !== source.end || current.current.entries !== source.entries) {
        notify('비교 중 초안이 바뀌었어요. 기존 기록을 다시 비교해주세요.', true);
        return;
      }
      patch({ publicationPreview: preview, page: preview.page,
        publicationSelected: preview.items.filter(item => item.status === 'new').map(item => item.id) });
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  async function publish() {
    if (current.current.busy) return;
    const source = current.current;
    if (source.demoMode) {
      notify(demoNotionWriteNotice);
      return;
    }
    if (!source.publicationPreview || !source.publicationSelected.length) return;
    patch({ busy: 'publish', message: '', messageError: false });
    try {
      const result = parsePublication(
        await api('/api/publish', {
          start: source.start,
          end: source.end,
          previewId: source.publicationPreview.previewId,
          selectedIds: source.publicationSelected,
        }),
        source,
      );
      const summary = `${result.published.length}일 반영 · 동일 내용 ${result.skipped.length}일 건너뜀`;
      patch({
        publicationPreview: null,
        publicationSelected: [],
        page: result.page,
        message: result.complete
          ? `${summary}. 노션에서 확인할 수 있어요.`
          : `${summary}.\n${result.failed} 반영을 확인하지 못했어요. ${result.error}`,
        messageError: !result.complete,
      });
    } catch (error) {
      patch({ publicationPreview: null, publicationSelected: [] });
      notify(errorMessage(error), true);
    } finally {
      patch({ busy: '' });
    }
  }

  async function connectBridge(config: BridgeConfig): Promise<string> {
    const previous = getBridgeConfig();
    patch({ busy: 'connect' });
    try {
      setBridgeConfig(config);
      await loadServer();
      const hasBridge = Boolean(getBridgeConfig().url);
      notify(
        hasBridge
          ? '로컬 브리지와 연결했어요. 이제 내 컴퓨터의 Git·AI 대화·키 설정으로 작업할 수 있어요.'
          : '입력한 API 키·노션 설정을 현재 브라우저 탭 메모리에 적용했어요.',
      );
      return '';
    } catch (error) {
      setBridgeConfig(previous);
      return errorMessage(error);
    } finally {
      patch({ busy: '' });
    }
  }

  async function disconnectBridge() {
    clearBridgeConfig();
    if (isRemoteHost()) {
      enterDemoMode('로컬 브리지 연결과 메모리의 키를 초기화해 데모 모드로 돌아왔어요.');
      return;
    }
    try {
      await loadServer();
      notify('브리지·키 오버라이드 설정을 초기화했어요.');
    } catch (error) {
      notify(errorMessage(error), true);
    }
  }

  return {
    state,
    patch,
    updateDraft,
    changeRange,
    selectRepositories,
    collect,
    generate,
    generateAI,
    loadConversations,
    selectConversations,
    previewConversations,
    summarize,
    previewResume,
    makeResume,
    createResumePage,
    importNotion,
    updateSummary,
    connectBridge,
    disconnectBridge,
    copy: () =>
      copyText(
        toMarkdown(current.current.entries),
        '업무일지 Markdown을 복사했어요.',
      ),
    copySummary: () =>
      copyText(
        current.current.summary?.markdown ?? '',
        '주간 요약 Markdown을 복사했어요.',
      ),
    updateResumeNames: (resumeNames: string) => {
      writeDraft(browserStorage, unsavedDrafts, resumeNamesKey, resumeNames);
      patch({ resumeNames });
    },
    copyResume: () =>
      copyText(
        current.current.resume?.markdown ?? '',
        '이력서용 요약 Markdown을 복사했어요.',
      ),
    download,
    checkNotion,
    publish,
    previewPublish,
  };
}

export type Worklog = ReturnType<typeof useWorklog>;
