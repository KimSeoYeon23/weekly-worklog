import type { Worklog } from '../useWorklog';
import { summaryIsStale } from '../data';
import { MarkdownPreview } from './DraftPanel';
import { Button, TextArea } from '@carbon/react';
import { ArrowRight, Copy } from '@carbon/icons-react';

export function WeeklySummaryPanel({ worklog }: { worklog: Worklog }) {
  const { state, summarize, updateSummary, copySummary } = worklog;
  const summary = state.summary;
  const busy = Boolean(state.busy);
  const hasEntries = state.entries.some((entry) => entry.markdown.trim());
  const stale = summary && summaryIsStale(summary, state.entries);
  return (
    <section className="weekly-summary panel" aria-labelledby="summary-title">
      <div className="panel-heading">
        <div>
          <span className="step">03</span>
          <h2 id="summary-title">주간 업무 요약</h2>
        </div>
        <span className="panel-caption">
          {state.start.replaceAll('-', '.')} — {state.end.replaceAll('-', '.')}
        </span>
      </div>
      <div className="summary-controls">
        <p id="summary-help">
          날짜별 초안을 한 주의 주요 업무·확인된 결과·이슈와 남은 일로 요약해요.
          현재 초안을 OpenAI로 보내며 API 사용량이 발생합니다.
          지난 업무는 상단 기간 선택 영역에서 노션 기록을 불러와주세요.
        </p>
        <div className="summary-actions">
          <Button
            kind="primary"
            id="summarize-button"
            renderIcon={ArrowRight}
            disabled={busy || !hasEntries || !state.aiConfigured}
            aria-describedby="summary-help summary-status"
            onClick={() => void summarize()}
          >
            {state.busy === 'summarize'
              ? '주간 요약 생성 중…'
              : summary
                ? '주간 요약 다시 만들기'
                : '주간 요약 만들기'}
          </Button>
          <Button
            kind="ghost"
            renderIcon={Copy}
            disabled={busy || !summary?.markdown.trim()}
            onClick={() => void copySummary()}
          >
            주간 요약 복사
          </Button>
        </div>
      </div>
      <p id="notion-import-help" className="summary-status">
        불러오기는 노션 원문을 수정하지 않으며 AI를 호출하지 않아요. 제목·본문·목록·토글의 텍스트를 날짜별 초안으로 가져옵니다.
        {!state.configured && ' 노션 연결을 먼저 설정해주세요.'}
      </p>
      <p
        id="summary-status"
        className={`summary-status${stale ? ' stale' : ''}`}
        role="status"
      >
        {state.busy === 'summarize'
          ? '날짜별 초안을 읽고 한 주의 업무를 정리하고 있어요.'
          : stale
            ? '날짜별 초안이 변경됐어요. 현재 요약에는 변경 내용이 반영되지 않았습니다. 필요하면 다시 만들어주세요.'
            : summary
              ? 'AI 요약과 근거 날짜를 원문과 비교해 검토해주세요. 요약은 이 브라우저에 별도로 보관합니다.'
              : !hasEntries
                ? '노션 기록을 불러오거나 커밋과 메모로 날짜별 초안을 만들어주세요.'
                : '현재 날짜별 초안을 기준으로 주간 요약을 생성합니다.'}
        {!state.aiConfigured &&
          ' 서버의 OPENAI_API_KEY 설정 후 생성할 수 있어요.'}
      </p>
      {summary && (
        <div className="summary-content">
          <div
            className="entry-content"
            id="summary-preview"
            aria-label="주간 요약 미리보기"
          >
            {summary.markdown.trim() ? (
              <MarkdownPreview markdown={summary.markdown} />
            ) : (
              <p>요약 내용이 비어 있어요. 아래 편집창에서 입력해주세요.</p>
            )}
          </div>
          <details className="summary-editor">
            <summary>주간 요약 Markdown 편집</summary>
            <TextArea
              id="summary-markdown"
              className="markdown-editor"
              labelText="주간 요약 Markdown"
              hideLabel
              maxLength={12000}
              rows={14}
              disabled={busy}
              value={summary.markdown}
              onChange={(event) =>
                updateSummary({
                  ...summary,
                  markdown: event.target.value,
                })
              }
            />
          </details>
        </div>
      )}
    </section>
  );
}
