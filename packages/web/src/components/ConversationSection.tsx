import { useState } from 'react';
import type { Worklog } from '../useWorklog';
import type { ConversationProvider } from '../types';
import { Button, Checkbox, Search } from '@carbon/react';
import { Chat } from '@carbon/icons-react';
import { MAX_CONVERSATIONS, mergeConversationSelection } from '@weekly-worklog/shared';

const provider = (source: ConversationProvider) =>
  source === 'claude' ? 'Claude Code' : source === 'codex' ? 'Codex' : source === 'gemini' ? 'Gemini CLI' : source === 'antigravity' ? 'Antigravity' : 'Kiro CLI';
const projectLabel = (project: string) =>
  project === '.' ? '작업 폴더' : project;

export function ConversationSection({ worklog }: { worklog: Worklog }) {
  const {
    state,
    patch,
    loadConversations,
    selectConversations,
    previewConversations,
  } = worklog;
  const busy = Boolean(state.busy);
  const query = state.conversationQuery.trim().toLowerCase();
  const visible = state.conversations.filter((item) =>
    `${provider(item.source)} ${item.project} ${item.title}`
      .toLowerCase()
      .includes(query),
  );
  const allVisibleSelected =
    visible.length > 0 &&
    visible.every((item) => state.conversationIds.includes(item.id));
  const atLimit = state.conversationIds.length >= MAX_CONVERSATIONS;
  // The notice belongs to one selection and search; it disappears when either changes.
  const noticeKey = `${state.conversationIds.join(',')}|${query}`;
  const [skippedNotice, setSkippedNotice] = useState({ key: '', skipped: 0 });
  function selectAllVisible() {
    const { ids, skipped } = mergeConversationSelection(
      state.conversationIds,
      visible.map((item) => item.id),
    );
    selectConversations(ids);
    setSkippedNotice({ key: `${ids.join(',')}|${query}`, skipped });
  }
  const selectionNote =
    skippedNotice.skipped > 0 && skippedNotice.key === noticeKey
      ? `${MAX_CONVERSATIONS}개까지 선택했어요. 나머지 ${skippedNotice.skipped}개는 선택하지 않았어요.`
      : atLimit
        ? `최대 ${MAX_CONVERSATIONS}개까지 선택할 수 있어요.`
        : '';
  return (
    <div className="source-section conversation-section">
      <div className="section-label">
        <h3>
          <Chat />
          AI 대화
        </h3>
        <span className="subtle conversation-tools">Codex · Kiro CLI · Claude Code · Gemini CLI · Antigravity</span>
      </div>
      <p className="field-help conversation-help">
        {state.selected.length
          ? '선택한 저장소 폴더에서 진행한 대화를 찾아요.'
          : '작업 폴더 안에서 진행한 대화를 찾아요.'}{' '}
        목록 조회와 미리보기는 로컬에서만 처리합니다.
      </p>
      <Button
        kind="ghost"
        id="load-conversations-button"
        disabled={busy || !state.serverReady}
        onClick={() => void loadConversations()}
      >
        {state.busy === 'conversations' ? '대화 불러오는 중…' : '대화 불러오기'}
      </Button>
      {state.conversations.length > 0 && (
        <>
          <Search
            id="conversation-search"
            className="conversation-search"
            size="md"
            labelText="AI 대화 검색"
            closeButtonLabelText="검색어 지우기"
            // ponytail: SearchProps omits maxLength, but Carbon spreads the rest onto the <input>.
            {...{ maxLength: 200 }}
            placeholder="도구·프로젝트·대화 검색"
            value={state.conversationQuery}
            disabled={busy}
            onChange={(event) =>
              patch({ conversationQuery: event.target.value })
            }
          />
          <div
            className="conversation-list"
            role="group"
            aria-label="가져올 AI 대화 선택"
          >
            {visible.length ? (
              visible.map((item) => (
                <Checkbox
                  className="conversation-row"
                  key={item.id}
                  id={`conversation-${item.id}`}
                  disabled={busy}
                  checked={state.conversationIds.includes(item.id)}
                  aria-label={`${provider(item.source)} · ${projectLabel(item.project)} · ${item.title}`}
                  onChange={(_, { checked }) =>
                    selectConversations(
                      checked
                        ? [...state.conversationIds, item.id]
                        : state.conversationIds.filter((id) => id !== item.id),
                    )
                  }
                  labelText={
                  <span>
                    <span className="conversation-meta">
                      {provider(item.source)} · {projectLabel(item.project)}
                    </span>
                    <strong>{item.title}</strong>
                    <small>
                      {item.dates[0].slice(5).replace('-', '.')} —{' '}
                      {item.dates[item.dates.length - 1]
                        .slice(5)
                        .replace('-', '.')}{' '}
                      · 메시지 {item.messageCount}개 ·{' '}
                      {item.characters.toLocaleString()}자
                      {item.truncated ? ' · 일부 내용 제외' : ''}
                    </small>
                  </span>
                  }
                />
              ))
            ) : (
              <p className="field-help">검색 결과가 없어요.</p>
            )}
          </div>
          <div className="conversation-selection">
            <span>{state.conversationIds.length} / {MAX_CONVERSATIONS}개 선택</span>
            <span className="conversation-selection-actions">
              <Button
                kind="ghost"
                size="sm"
                disabled={busy || allVisibleSelected || atLimit}
                onClick={selectAllVisible}
              >
                {query ? '검색 결과 전체 선택' : '전체 선택'}
              </Button>
              <Button
                kind="ghost"
                size="sm"
                disabled={busy || !state.conversationIds.length}
                onClick={() => selectConversations([])}
              >
                대화 선택 해제
              </Button>
            </span>
          </div>
          <p className="field-help" role="status" id="conversation-selection-note">
            {selectionNote}
          </p>
          <Button
            kind="ghost"
            id="preview-conversations-button"
            disabled={busy || !state.conversationIds.length}
            onClick={() => void previewConversations()}
          >
            {state.busy === 'previewConversations'
              ? '미리보기 준비 중…'
              : '선택한 대화 미리보기'}
          </Button>
        </>
      )}
      <p className="conversation-status" role="status" id="conversation-status">
        {state.conversationStatus}
      </p>
      {state.conversationWarnings.length > 0 && (
        <p className="conversation-status">
          {state.conversationWarnings.join('\n')}
        </p>
      )}
      {state.conversationPreview && (
        <div
          className="conversation-preview"
          role="region"
          aria-label="전송할 대화 미리보기"
        >
          <p className="conversation-preview-note">
            아래 발췌만 AI 초안 생성 시 OpenAI로 보냅니다. 코드·도구
            로그·민감정보로 보이는 내용은 제외하며, 모든 비밀을 탐지하지는
            못합니다. 대화의 제안·완료 주장은 검토가 필요합니다. 미리보기는
            15분간 유효해요.
          </p>
          {state.conversationPreview.sources.map((item, index) => (
            <article key={`${item.source}:${item.date}:${index}`}>
              <h4>
                {provider(item.source)} · {projectLabel(item.project)} ·{' '}
                {item.date.replaceAll('-', '.')}
              </h4>
              <small>
                {item.messageCount}개 메시지
                {item.truncated ? ' · 일부 내용 제외' : ''}
              </small>
              <p className="conversation-transcript">{item.text}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
