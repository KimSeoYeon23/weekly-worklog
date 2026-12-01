import type { Worklog } from '../useWorklog';
import { MarkdownPreview } from './DraftPanel';
import { Icon } from './Icon';

// The resume layout: project headings, a `period` line, **item titles** and paragraphs.
function ResumeMarkdown({ markdown }: { markdown: string }) {
  return markdown
    .split('\n')
    .filter((row) => row.trim())
    .map((row, index) => {
      const heading = row.match(/^#{1,6}\s+(.+)$/);
      const title = row.match(/^\*\*(.+)\*\*$/);
      const period = row.match(/^`(.+)`$/);
      if (heading) return <h3 key={index}>{heading[1]}</h3>;
      if (title) return <p key={index} className="resume-item-title">{title[1]}</p>;
      if (period) return <p key={index} className="resume-period">{period[1]}</p>;
      return <p key={index}>{row}</p>;
    });
}

export function ResumeSummaryPanel({ worklog }: { worklog: Worklog }) {
  const { state, patch, previewResume, makeResume, createResumePage, copyResume, updateResumeNames } = worklog;
  const resume = state.resume;
  const preview = state.resumePreview;
  const busy = Boolean(state.busy);
  const dot = (date: string) => date.replaceAll('-', '.');
  return (
    <section className="resume-summary panel" aria-labelledby="resume-title">
      <div className="panel-heading">
        <div>
          <span className="step">04</span>
          <h2 id="resume-title">이력서용 요약</h2>
        </div>
        {resume && (
          <span className="panel-caption">
            {dot(resume.since)} 이후 · 노션 {resume.weeks}주
          </span>
        )}
      </div>
      <div className="summary-controls">
        <p id="resume-help">
          노션 주차 페이지의 일별 업무 기록을 이력서 프로젝트 경력 형식으로 정리해요.
          결과는 기록에 적힌 성능·비즈니스 수치만 쓰고, 테스트 통과 수는 넣지 않아요.
          노션 기록 확인은 읽기만 하고, 만들기를 누르면 확인한 기록을 OpenAI로 보내며 API 사용량이 발생합니다.
          노션에 새 페이지로 만들기는 서버에 설정한 이력서 상위 페이지 아래에 새 하위 페이지를 만들고, 기존 페이지는 수정하지 않아요.
        </p>
        <div className="summary-actions">
          <label>
            <span className="sr-only">이력서용 요약 기간</span>
            <select
              id="resume-months"
              value={state.resumeMonths}
              disabled={busy}
              onChange={(event) =>
                patch({ resumeMonths: Number(event.target.value), resumePreview: null })
              }
            >
              <option value={1}>최근 1개월</option>
              <option value={3}>최근 3개월</option>
              <option value={6}>최근 6개월</option>
            </select>
          </label>
          <button
            type="button"
            id="resume-preview-button"
            className="button button-outline"
            disabled={busy || !state.configured}
            aria-describedby="resume-help resume-status"
            onClick={() => void previewResume()}
          >
            {state.busy === 'previewResume' ? '노션 기록 확인 중…' : '노션 기록 확인'}
          </button>
          <button
            type="button"
            id="resume-button"
            className="button button-primary"
            disabled={busy || !preview || !state.configured || !state.aiConfigured}
            aria-describedby="resume-help resume-status"
            onClick={() => void makeResume()}
          >
            {state.busy === 'resume'
              ? '이력서용 요약 생성 중…'
              : resume
                ? '이력서용 요약 다시 만들기'
                : '이력서용 요약 만들기'}
            <Icon name="arrow" />
          </button>
          <button
            type="button"
            className="copy-button"
            disabled={busy || !resume?.markdown.trim()}
            onClick={() => void copyResume()}
          >
            <Icon name="copy" />
            이력서용 요약 복사
          </button>
          <button
            type="button"
            id="resume-notion-button"
            className="copy-button"
            disabled={busy || !resume || !/^\*\*/m.test(resume.markdown) || !state.configured}
            onClick={() => void createResumePage()}
          >
            <Icon name="external" />
            {state.busy === 'resumeNotion' ? '노션 페이지 만드는 중…' : '노션에 새 페이지로 만들기'}
          </button>
        </div>
      </div>
      <label className="resume-names">
        <span>프로젝트 이름 매핑</span>
        <textarea
          id="resume-names"
          rows={3}
          value={state.resumeNames}
          disabled={busy}
          aria-describedby="resume-names-help"
          placeholder={'예: api-server = 주문 관리 시스템 - 주문·정산 백오피스'}
          onChange={(event) => updateResumeNames(event.target.value)}
        />
        <small id="resume-names-help">
          기록에 나온 이름을 이력서에 쓸 이름으로 바꿔요. '기록 이름 = 이력서 이름'을 한 줄에 하나씩 적고, 이 브라우저에만 저장됩니다.
        </small>
      </label>
      <p id="resume-status" className="summary-status" role="status">
        {state.busy === 'previewResume'
          ? '노션 주차 페이지를 읽고 있어요. 기록이 많으면 몇 분 걸릴 수 있어요.'
          : state.busy === 'resume'
            ? '확인한 노션 기록을 프로젝트별로 정리하고 있어요.'
            : preview
              ? `${dot(preview.since)} ~ ${dot(preview.until)} · 노션 ${preview.weeks.length}주 · 기록 ${preview.weeks.reduce((days, week) => days + week.days, 0)}일 · ${preview.characters.toLocaleString('ko-KR')}자를 사용합니다.` +
                (preview.emptyWeeks.length ? ` 기록이 없는 ${preview.emptyWeeks.length}주는 제외했어요.` : '') +
                (preview.warnings.length ? ` ${preview.warnings.join(' ')}` : '')
              : '노션 기록 확인을 눌러 선택한 기간의 주차 페이지를 먼저 읽어주세요.'}
        {state.resumePage && (
          <>
            {' '}
            <a id="resume-notion-link" href={state.resumePage.url} target="_blank" rel="noopener noreferrer">
              {state.resumePage.title} 노션에서 보기 <Icon name="external" />
            </a>
          </>
        )}
        {!state.configured &&
          ' 서버의 노션 설정 후 사용할 수 있어요.'}
        {!state.aiConfigured &&
          ' 서버의 OPENAI_API_KEY 설정 후 생성할 수 있어요.'}
      </p>
      {resume && (
        <div className="summary-content">
          <div
            className="entry-content"
            id="resume-preview"
            aria-label="이력서용 요약 미리보기"
          >
            {/* ponytail: summaries saved before the resume layout keep the list preview. */}
            {/^\*\*/m.test(resume.markdown) ? (
              <ResumeMarkdown markdown={resume.markdown} />
            ) : (
              <MarkdownPreview markdown={resume.markdown} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
