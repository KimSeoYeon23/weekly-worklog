import { useEffect, useRef, useState } from 'react';
import { shiftDate, weekRange } from '@weekly-worklog/shared';
import { useWorklog } from './useWorklog';
import {
  Button,
  Header,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderName,
  IconButton,
  SkipToContent,
  TextInput,
} from '@carbon/react';
import { ChevronLeft, ChevronRight, Close, Help, Notebook, Report, Save, Settings, UserProfile } from '@carbon/icons-react';
import { SourcePanel } from './components/SourcePanel';
import { DraftPanel } from './components/DraftPanel';
import { WeeklySummaryPanel } from './components/WeeklySummaryPanel';
import { ResumeSummaryPanel } from './components/ResumeSummaryPanel';
import { Dialogs } from './components/Dialogs';

// The left menu switches between these screens; hidden screens stay mounted, so their inputs keep state.
const screens = [
  { id: 'worklog', label: '업무일지', caption: '작업 모으기 · 날짜별 초안', Icon: Notebook },
  { id: 'summary', label: '주간 요약', caption: '한 주 업무 정리', Icon: Report },
  { id: 'resume', label: '이력서 요약', caption: '프로젝트 경력 정리', Icon: UserProfile },
] as const;
type Screen = (typeof screens)[number]['id'];

// Start on the title, not the close button, so its tooltip does not pop up over the title on open.
function openDialog(dialog: HTMLDialogElement | null) {
  dialog?.showModal();
  dialog?.querySelector<HTMLElement>('h2')?.focus();
}

export function App() {
  const worklog = useWorklog();
  const { state, changeRange, importNotion } = worklog;
  const settingsRef = useRef<HTMLDialogElement>(null);
  const helpRef = useRef<HTMLDialogElement>(null);
  const bridgeRef = useRef<HTMLDialogElement>(null);
  const busy = Boolean(state.busy);
  const [screen, setScreen] = useState<Screen>('worklog');

  // A closed dialog hands focus back to the button that opened it, which shows its focus ring and tooltip.
  // Keep that for keyboard users; after a mouse or touch close, drop the focus so nothing is left highlighted.
  useEffect(() => {
    let pointer = false;
    const onPointer = () => (pointer = true);
    const onKey = () => (pointer = false);
    // Dialogs fire 'close' after focus is restored, and it does not bubble, so listen in the capture phase.
    const onClose = (event: Event) => {
      if (pointer && event.target instanceof HTMLDialogElement) {
        (document.activeElement as HTMLElement | null)?.blur();
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('close', onClose, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('close', onClose, true);
    };
  }, []);

  return (
    <>
      <Header aria-label="주간 업무 기록">
        <SkipToContent href="#main">본문으로 이동</SkipToContent>
        <HeaderName href="/" prefix="주간">
          업무 기록을 한곳에
        </HeaderName>
        <HeaderGlobalBar>
          <span className="local-badge" id="server-status">
            <span className="status-dot" />
            {state.serverStatus}
          </span>
          <HeaderGlobalAction
            aria-label="로컬 브리지 및 API 키 설정"
            tooltipAlignment="end"
            onClick={() => openDialog(bridgeRef.current)}
          >
            <Settings size={20} />
          </HeaderGlobalAction>
          <HeaderGlobalAction
            aria-label="사용 안내"
            tooltipAlignment="end"
            onClick={() => openDialog(helpRef.current)}
          >
            <Help size={20} />
          </HeaderGlobalAction>
        </HeaderGlobalBar>
      </Header>
      <div className="app-shell">
        <nav className="side-nav" aria-label="작업 화면">
          <ul>
            {screens.map(({ id, label, caption, Icon }) => (
              <li key={id}>
                <button
                  type="button"
                  className="side-nav-item"
                  aria-current={screen === id ? 'page' : undefined}
                  onClick={() => setScreen(id)}
                >
                  <Icon size={20} />
                  <span>
                    <strong>{label}</strong>
                    <small>{caption}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="overview" aria-label="작성 현황">
            <div>
              <span className="overview-label">선택한 저장소</span>
              <strong id="repository-count">{state.selected.length}</strong>
              <span className="overview-unit">개</span>
            </div>
            <div>
              <span className="overview-label">불러온 커밋</span>
              <strong id="commit-count">{state.commits.length}</strong>
              <span className="overview-unit">개</span>
            </div>
            <div>
              <span className="overview-label">작성한 날짜</span>
              <strong id="day-count">
                {state.entries.filter((entry) => entry.markdown.trim()).length}
              </strong>
              <span className="overview-unit">일</span>
            </div>
            <div className="overview-save">
              <Save />
              <span id="save-status">{state.saveStatus}</span>
            </div>
          </div>
        </nav>
        <main id="main" className="workspace">
          <section className="page-heading" aria-labelledby="page-title">
            <div>
              <p className="eyebrow">내 업무일지</p>
              <h1 id="page-title">
                이번 주 업무 정리<span className="title-period">.</span>
              </h1>
              <p className="page-description">
                커밋·메모·AI 대화를 모아, 쓰던 노션에 그대로.
              </p>
            </div>
            <div className="week-control">
              <div className="week-topline">
                <span>
                  작성 기간 <span className="timezone">KST</span>
                </span>
                <Button
                  kind="ghost"
                  size="sm"
                  id="this-week"
                  disabled={busy}
                  onClick={() => {
                    const range = weekRange();
                    changeRange(range.start, range.end);
                  }}
                >
                  이번 주
                </Button>
              </div>
              <div className="date-picker">
                <IconButton
                  kind="ghost"
                  id="previous-week"
                  label="이전 주"
                  disabled={busy}
                  onClick={() =>
                    changeRange(
                      shiftDate(state.start, -7),
                      shiftDate(state.end, -7),
                    )
                  }
                >
                  <ChevronLeft />
                </IconButton>
                <TextInput
                  id="start-date"
                  type="date"
                  labelText="시작일"
                  hideLabel
                  required
                  value={state.start}
                  disabled={busy}
                  onChange={(event) =>
                    changeRange(event.target.value, state.end)
                  }
                />
                <span className="date-divider">—</span>
                <TextInput
                  id="end-date"
                  type="date"
                  labelText="종료일"
                  hideLabel
                  required
                  value={state.end}
                  disabled={busy}
                  onChange={(event) =>
                    changeRange(state.start, event.target.value)
                  }
                />
                <IconButton
                  kind="ghost"
                  id="next-week"
                  label="다음 주"
                  disabled={busy}
                  onClick={() =>
                    changeRange(
                      shiftDate(state.start, 7),
                      shiftDate(state.end, 7),
                    )
                  }
                >
                  <ChevronRight />
                </IconButton>
              </div>
              <Button
                kind="ghost"
                className="collect-button"
                disabled={busy || !state.configured}
                aria-describedby="notion-import-help"
                onClick={() => void importNotion()}
              >
                {state.busy === 'importNotion'
                  ? '노션 기록 불러오는 중…'
                  : '노션 기록 불러오기'}
              </Button>
            </div>
          </section>
          <div
            id="message"
            className={`message${state.messageError ? ' error' : ''}`}
            role="status"
            aria-live="polite"
            hidden={!state.message}
          >
            <span>{state.message}</span>
            <IconButton
              kind="ghost"
              size="sm"
              className="message-close"
              label="알림 닫기"
              align="left"
              onClick={() => worklog.patch({ message: '' })}
            >
              <Close />
            </IconButton>
          </div>
          <div className="editor-layout" hidden={screen !== 'worklog'}>
            <SourcePanel worklog={worklog} />
            <DraftPanel
              worklog={worklog}
              openSettings={() => openDialog(settingsRef.current)}
            />
          </div>
          <div className="screen" hidden={screen !== 'summary'}>
            <WeeklySummaryPanel worklog={worklog} />
          </div>
          <div className="screen" hidden={screen !== 'resume'}>
            <ResumeSummaryPanel worklog={worklog} />
          </div>
          <footer className="page-footer">
            <span>주간</span>
            <p>
              기본 초안은 로컬에서, AI 초안은 OpenAI로, 반영할 때는 노션으로
              보내요.
            </p>
            <span>Asia / Seoul</span>
          </footer>
        </main>
      </div>
      <Dialogs
        settingsRef={settingsRef}
        helpRef={helpRef}
        bridgeRef={bridgeRef}
        worklog={worklog}
      />
    </>
  );
}
