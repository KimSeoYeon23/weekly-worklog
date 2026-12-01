import { useRef } from 'react';
import { shiftDate, weekRange } from '@weekly-worklog/shared';
import { useWorklog } from './useWorklog';
import { Icon } from './components/Icon';
import { SourcePanel } from './components/SourcePanel';
import { DraftPanel } from './components/DraftPanel';
import { WeeklySummaryPanel } from './components/WeeklySummaryPanel';
import { ResumeSummaryPanel } from './components/ResumeSummaryPanel';
import { Dialogs } from './components/Dialogs';

export function App() {
  const worklog = useWorklog();
  const { state, changeRange, importNotion } = worklog;
  const settingsRef = useRef<HTMLDialogElement>(null);
  const helpRef = useRef<HTMLDialogElement>(null);
  const busy = Boolean(state.busy);

  return (
    <>
      <a className="skip-link" href="#main">
        본문으로 이동
      </a>
      <header className="site-header">
        <a className="brand" href="/" aria-label="주간 홈">
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span>
            주간<span className="brand-description">업무 기록을 한곳에</span>
          </span>
        </a>
        <div className="header-right">
          <span className="local-badge" id="server-status">
            <span className="status-dot" />
            {state.serverStatus}
          </span>
          <button
            className="text-button"
            id="help-button"
            type="button"
            onClick={() => helpRef.current?.showModal()}
          >
            사용 안내 <span aria-hidden="true">?</span>
          </button>
        </div>
      </header>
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
              <button
                className="text-button"
                id="this-week"
                type="button"
                disabled={busy}
                onClick={() => {
                  const range = weekRange();
                  changeRange(range.start, range.end);
                }}
              >
                이번 주
              </button>
            </div>
            <div className="date-picker">
              <button
                className="icon-button"
                id="previous-week"
                type="button"
                aria-label="이전 주"
                disabled={busy}
                onClick={() =>
                  changeRange(
                    shiftDate(state.start, -7),
                    shiftDate(state.end, -7),
                  )
                }
              >
                <Icon name="left" />
              </button>
              <label>
                <span className="sr-only">시작일</span>
                <input
                  id="start-date"
                  type="date"
                  required
                  value={state.start}
                  disabled={busy}
                  onChange={(event) =>
                    changeRange(event.target.value, state.end)
                  }
                />
              </label>
              <span className="date-divider">—</span>
              <label>
                <span className="sr-only">종료일</span>
                <input
                  id="end-date"
                  type="date"
                  required
                  value={state.end}
                  disabled={busy}
                  onChange={(event) =>
                    changeRange(state.start, event.target.value)
                  }
                />
              </label>
              <button
                className="icon-button"
                id="next-week"
                type="button"
                aria-label="다음 주"
                disabled={busy}
                onClick={() =>
                  changeRange(
                    shiftDate(state.start, 7),
                    shiftDate(state.end, 7),
                  )
                }
              >
                <Icon name="right" />
              </button>
            </div>
            <button
              type="button"
              className="button button-outline collect-button"
              disabled={busy || !state.configured}
              aria-describedby="notion-import-help"
              onClick={() => void importNotion()}
            >
              {state.busy === 'importNotion'
                ? '노션 기록 불러오는 중…'
                : '노션 기록 불러오기'}
            </button>
          </div>
        </section>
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
            <Icon name="note" />
            <span id="save-status">{state.saveStatus}</span>
          </div>
        </div>
        <div
          id="message"
          className={`message${state.messageError ? ' error' : ''}`}
          role="status"
          aria-live="polite"
          hidden={!state.message}
        >
          <span>{state.message}</span>
          <button
            type="button"
            className="message-close"
            aria-label="알림 닫기"
            onClick={() => worklog.patch({ message: '' })}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="editor-layout">
          <SourcePanel worklog={worklog} />
          <DraftPanel
            worklog={worklog}
            openSettings={() => settingsRef.current?.showModal()}
          />
        </div>
        <WeeklySummaryPanel worklog={worklog} />
        <ResumeSummaryPanel worklog={worklog} />
        <footer className="page-footer">
          <span>주간</span>
          <p>
            기본 초안은 로컬에서, AI 초안은 OpenAI로, 반영할 때는 노션으로
            보내요.
          </p>
          <span>Asia / Seoul</span>
        </footer>
      </main>
      <Dialogs settingsRef={settingsRef} helpRef={helpRef} worklog={worklog} />
    </>
  );
}
