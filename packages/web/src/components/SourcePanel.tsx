import type { Worklog } from '../useWorklog';
import { validateRange } from '@weekly-worklog/shared';
import { Icon } from './Icon';
import type { CollectionDiagnostic } from '../types';
import { ConversationSection } from './ConversationSection';

function diagnosticReason(item: CollectionDiagnostic) {
  switch (item.status) {
    case 'ok':
      return '작성자 조건에 맞는 커밋을 불러왔어요.';
    case 'author-empty':
      return '기간 내 커밋은 있지만 Git 작성자 조건에 맞는 커밋은 없어요.';
    case 'period-empty':
      return item.latestCommitDate
        ? `선택한 기간에 커밋이 없어요. 최근 커밋: ${item.latestCommitDate.replaceAll('-', '.')}`
        : '조회하는 브랜치에 병합 커밋을 제외한 기록이 없어요.';
    case 'missing-author':
      return 'Git user.email 설정이 없어 작성자 일치 여부를 확인하지 못했어요.';
    case 'limit':
      return '작성자 조건에 맞는 커밋이 500개를 넘어요. 기간을 줄여 다시 불러와주세요.';
    case 'error':
      return 'Git 기록을 읽지 못했어요. 저장소 상태를 확인해주세요.';
  }
}

export const dayLabel = (date: string) =>
  ['일', '월', '화', '수', '목', '금', '토'][
    new Date(`${date}T12:00:00Z`).getUTCDay()
  ];

export function SourcePanel({ worklog }: { worklog: Worklog }) {
  const {
    state,
    patch,
    updateDraft,
    selectRepositories,
    collect,
    generate,
    generateAI,
  } = worklog;
  const visible = state.repositories.filter((repo) =>
    repo.name.toLowerCase().includes(state.query.trim().toLowerCase()),
  );
  const all =
    visible.length > 0 &&
    visible.every((repo) => state.selected.includes(repo.id));
  const note = state.notes[state.noteDate] ?? '';
  const hasSource =
    state.commits.length > 0 ||
    Object.values(state.notes).some((value) => value.trim());
  const busy = Boolean(state.busy);
  const needsConversationPreview =
    state.conversationIds.length > 0 && !state.conversationPreview;
  const hasAiSource = hasSource || Boolean(state.conversationPreview);
  const inputLocked =
    state.busy === 'publish' ||
    state.busy === 'previewPublish' ||
    state.busy === 'generate' ||
    state.busy === 'summarize' ||
    state.busy === 'importNotion';

  function selectVisible() {
    const ids = visible.map((repo) => repo.id);
    selectRepositories(
      all
        ? state.selected.filter((id) => !ids.includes(id))
        : [...new Set([...state.selected, ...ids])],
    );
  }

  const aiButton = (
    <button
      className={`button ${state.aiConfigured ? 'button-primary' : 'button-outline'} ai-generate-button`}
      id="ai-generate-button"
      type="button"
      disabled={
        busy || !hasAiSource || !state.aiConfigured || needsConversationPreview
      }
      aria-describedby="ai-status"
      title={
        state.aiConfigured
          ? needsConversationPreview
            ? '선택한 대화를 미리보기로 먼저 확인해주세요'
            : '커밋 본문·코드 일부·메모·미리보기한 대화를 OpenAI로 보내 업무일지를 작성합니다'
          : '서버에 OPENAI_API_KEY 설정이 필요해요'
      }
      onClick={() => void generateAI()}
    >
      <span>
        {state.busy === 'generate'
          ? 'AI 초안 생성 중…'
          : 'AI로 상세 업무일지 만들기'}
      </span>
      <Icon name="arrow" />
    </button>
  );

  return (
    <section className="source-panel panel" aria-labelledby="source-title">
      <div className="panel-heading">
        <div>
          <span className="step">01</span>
          <h2 id="source-title">작업 모으기</h2>
        </div>
        <span className="panel-caption">초안의 재료</span>
      </div>
      <div className="source-section">
        <div className="section-label">
          <h3>
            <Icon name="git" />
            Git 저장소
          </h3>
          <span id="root-label" className="subtle">
            {state.rootLabel}
          </span>
        </div>
        <label className="search-field">
          <Icon name="search" />
          <span className="sr-only">저장소 검색</span>
          <input
            id="repository-search"
            type="search"
            placeholder="저장소 검색"
            autoComplete="off"
            value={state.query}
            disabled={busy}
            onChange={(event) => patch({ query: event.target.value })}
          />
        </label>
        <div className="repository-toolbar">
          <span id="repository-total">
            {state.serverReady
              ? `${visible.length}개 저장소${state.query.trim() ? ' 검색됨' : ''}`
              : state.serverStatus === '서버 연결 필요'
                ? '저장소를 불러오지 못했어요'
                : '저장소를 불러오는 중이에요'}
          </span>
          <button
            className="text-button"
            id="select-visible"
            type="button"
            disabled={busy || !state.repositories.length}
            onClick={selectVisible}
          >
            {all ? '선택 해제' : '모두 선택'}
          </button>
        </div>
        <div
          className="repository-list"
          id="repository-list"
          role="group"
          aria-label="Git 저장소 선택"
        >
          {!state.serverReady ? (
            <p className="muted loading-label">
              {state.serverStatus === '서버 연결 필요'
                ? '로컬 서버를 실행하고 새로고침해주세요.'
                : '저장소를 불러오는 중이에요…'}
            </p>
          ) : !visible.length ? (
            <p className="muted loading-label">
              {state.query.trim()
                ? '검색 결과가 없어요.'
                : '이 폴더에 Git 저장소가 없어요. WORKLOG_ROOT 설정을 확인해주세요.'}
            </p>
          ) : (
            visible.map((repo) => (
              <label className="repository-row" key={repo.id}>
                <input
                  type="checkbox"
                  value={repo.id}
                  checked={state.selected.includes(repo.id)}
                  disabled={busy}
                  onChange={(event) =>
                    selectRepositories(
                      event.target.checked
                        ? [...state.selected, repo.id]
                        : state.selected.filter((id) => id !== repo.id),
                    )
                  }
                />
                <span title={repo.name}>{repo.name}</span>
              </label>
            ))
          )}
        </div>
        {state.repositoryWarnings.length > 0 && (
          <p className="collection-status" role="status">
            일부 폴더를 탐색하지 못했어요.
            <br />
            {state.repositoryWarnings.join('\n')}
          </p>
        )}
        <button
          className="button button-outline collect-button"
          id="collect-button"
          type="button"
          disabled={busy || !state.selected.length}
          onClick={() => void collect()}
        >
          <Icon name="git" />
          <span>
            {state.busy === 'collect' ? '커밋 불러오는 중…' : '커밋 불러오기'}
          </span>
        </button>
        <p className="field-help">
          각 저장소의 Git 작성자 설정으로 내 커밋을 모아요.
        </p>
        <p
          className="collection-status"
          id="collection-status"
          aria-live="polite"
        >
          {state.collectionStatus}
        </p>
        {state.collectionDiagnostics.length > 0 && (
          <div
            className="collection-diagnostics"
            role="region"
            aria-label="저장소별 수집 결과"
          >
            <p className="diagnostic-filter">
              {state.start.replaceAll('-', '.')} —{' '}
              {state.end.replaceAll('-', '.')} · KST
              <br />
              작성자: 저장소의 Git user.email 일치 · 병합 커밋 제외
            </p>
            <ul>
              {state.collectionDiagnostics.map((item) => (
                <li key={item.repository}>
                  <strong>{item.repository}</strong>
                  <span>
                    기간 내{' '}
                    {item.totalInPeriod === null
                      ? '미확인'
                      : `${item.totalInPeriod.toLocaleString()}건`}{' '}
                    · 작성자 일치{' '}
                    {item.collected === null
                      ? '미확인'
                      : `${item.collected.toLocaleString()}건`}
                  </span>
                  <p>{diagnosticReason(item)}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
        <details
          className="commit-details"
          id="commit-details"
          hidden={!state.commits.length}
        >
          <summary>
            근거 커밋 보기{' '}
            <span id="evidence-count">({state.commits.length})</span>
          </summary>
          <ol id="commit-list">
            {state.commits.map((commit) => (
              <li key={`${commit.repository}:${commit.hash}`}>
                <span>{commit.subject}</span>
                <small>
                  {commit.date.slice(5).replace('-', '.')} · {commit.repository}{' '}
                  · {commit.hash.slice(0, 7)}
                </small>
              </li>
            ))}
          </ol>
        </details>
      </div>
      <div className="source-section notes-section">
        <div className="section-label">
          <h3>
            <Icon name="note" />
            작업 메모
          </h3>
          <label>
            <span className="sr-only">메모 날짜</span>
            <select
              id="note-date"
              value={state.noteDate}
              disabled={inputLocked}
              onChange={(event) => patch({ noteDate: event.target.value })}
            >
              {validateRange(state.start, state.end).map((date) => (
                <option value={date} key={date}>
                  {date.slice(5).replace('-', '.')} ({dayLabel(date)})
                </option>
              ))}
            </select>
          </label>
        </div>
        <label htmlFor="work-note" className="sr-only">
          해당 날짜의 작업 메모
        </label>
        <textarea
          id="work-note"
          rows={7}
          maxLength={12000}
          placeholder={
            '커밋에 담기지 않은 일을 적어주세요.\n\n이슈 · 해결 과정 · 확인한 결과\nAI와 정리한 내용을 붙여 넣어도 좋아요.'
          }
          value={note}
          disabled={inputLocked}
          onChange={(event) =>
            updateDraft({
              notes: { ...state.notes, [state.noteDate]: event.target.value },
            })
          }
        />
        <div className="note-bottom">
          <span>메모는 날짜별로 보관해요.</span>
          <span id="note-length">{note.length.toLocaleString()} / 12,000</span>
        </div>
      </div>
      <ConversationSection worklog={worklog} />
      <div className="generate-area">
        {state.aiConfigured && aiButton}
        <button
          className={`button ${state.aiConfigured ? 'button-outline' : 'button-primary'}`}
          id="generate-button"
          type="button"
          disabled={busy || !hasSource}
          onClick={generate}
        >
          <span>
            {state.aiConfigured
              ? '커밋 원문 모으기'
              : state.entries.length
                ? '초안 다시 만들기'
                : '업무일지 초안 만들기'}
          </span>
          <Icon name="arrow" />
        </button>
        <p>원문 초안은 AI 호출 없이 커밋 제목과 메모를 그대로 모아요.</p>
        {!state.aiConfigured && aiButton}
        <p className="ai-generation-help" id="ai-status">
          {state.aiConfigured
            ? 'AI 초안은 커밋 제목·본문·변경 파일·코드 일부와 작업 메모를 OpenAI로 보냅니다. 미리보기한 대화를 선택한 경우 함께 보냅니다. 민감 파일·의심 줄은 제외하지만 모든 비밀을 탐지하지는 못합니다. API 사용량이 발생합니다.'
            : 'AI 사용은 서버의 OPENAI_API_KEY 설정이 필요해요. 기본 초안은 바로 사용할 수 있어요.'}
        </p>
        {!state.aiConfigured && (
          <details className="ai-setup">
            <summary>AI 연결 설정 안내</summary>
            <p>
              프로젝트의 .env에 <code>OPENAI_API_KEY=발급받은_키</code>를
              설정하고 서버를 재시작한 뒤 새로고침해주세요.
            </p>
          </details>
        )}
      </div>
    </section>
  );
}
