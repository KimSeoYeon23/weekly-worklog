import type { ReactNode } from 'react';
import type { MarkdownBlock, View } from '../types';
import type { Worklog } from '../useWorklog';
import { markdownBlocks } from '@weekly-worklog/shared';
import { errorMessage } from '../data';
import { dayLabel } from './SourcePanel';
import { Icon } from './Icon';

function BlockList({ blocks }: { blocks: MarkdownBlock[] }) {
  const nodes: ReactNode[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block.type === 'bulleted_list_item') {
      const items: ReactNode[] = [];
      const key = index;
      while (index < blocks.length) {
        const item = blocks[index];
        if (item.type !== 'bulleted_list_item') break;
        items.push(
          <li key={index}>
            {item.bulleted_list_item.rich_text
              .map((part) => part.text.content)
              .join('')}
            {item.bulleted_list_item.children && (
              <BlockList blocks={item.bulleted_list_item.children} />
            )}
          </li>,
        );
        index++;
      }
      index--;
      nodes.push(<ul key={key}>{items}</ul>);
    } else if (block.type === 'heading_3')
      nodes.push(
        <h3 key={index}>
          {block.heading_3.rich_text.map((part) => part.text.content).join('')}
        </h3>,
      );
    else
      nodes.push(
        <p key={index}>
          {block.paragraph.rich_text.map((part) => part.text.content).join('')}
        </p>,
      );
  }
  return <>{nodes}</>;
}

export function MarkdownPreview({ markdown }: { markdown: string }) {
  try {
    return markdown.trim() ? (
      <BlockList blocks={markdownBlocks(markdown)} />
    ) : (
      <p className="entry-empty">
        내용이 비어 있어요. 이 날짜는 반영하지 않습니다.
      </p>
    );
  } catch (error) {
    return <p className="entry-empty">{errorMessage(error)}</p>;
  }
}

function DayHeading({ date }: { date: string }) {
  return (
    <h3 className="day-heading">
      <span className="day-number">{date.slice(5).replace('-', '.')}</span>
      <span className="day-label">
        {date.slice(0, 4)} · {dayLabel(date)}요일
      </span>
    </h3>
  );
}

export function DraftPanel({
  worklog,
  openSettings,
}: {
  worklog: Worklog;
  openSettings: () => void;
}) {
  const { state, patch, updateDraft, copy, download, previewPublish } = worklog;
  const hasContent = state.entries.some((entry) => entry.markdown.trim());
  const hasEntries = state.entries.length > 0;
  const busy = Boolean(state.busy);
  function changeTab(tab: View) {
    patch({ tab });
  }

  return (
    <section className="draft-panel panel" aria-labelledby="draft-title">
      <div className="panel-heading">
        <div>
          <span className="step">02</span>
          <h2 id="draft-title">업무일지 초안</h2>
        </div>
        <span
          className={`draft-state${hasContent ? ' ready' : ''}`}
          id="draft-state"
        >
          {hasContent
            ? state.edited
              ? '편집한 초안'
              : '초안 준비됨'
            : '작성 전'}
        </span>
      </div>
      <div className="draft-toolbar">
        <div className="view-tabs" role="tablist" aria-label="초안 보기 방식">
          {(['preview', 'markdown'] as const).map((tab) => (
            <button
              key={tab}
              id={`${tab}-tab`}
              role="tab"
              aria-selected={state.tab === tab}
              aria-controls={`${tab}-content`}
              tabIndex={state.tab === tab ? 0 : -1}
              type="button"
              onClick={() => changeTab(tab)}
              onKeyDown={(event) => {
                if (
                  !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const target =
                  event.key === 'Home'
                    ? 'preview'
                    : event.key === 'End'
                      ? 'markdown'
                      : state.tab === 'preview'
                        ? 'markdown'
                        : 'preview';
                changeTab(target);
                document.getElementById(`${target}-tab`)?.focus();
              }}
            >
              {tab === 'preview' ? '미리보기' : 'Markdown 편집'}
            </button>
          ))}
        </div>
        <div className="export-actions">
          <button
            className="icon-button"
            id="download-button"
            type="button"
            aria-label="Markdown 파일 저장"
            title="Markdown 파일 저장"
            disabled={!hasContent}
            onClick={download}
          >
            <Icon name="download" />
          </button>
          <button
            className="copy-button"
            id="copy-button"
            type="button"
            disabled={!hasContent}
            onClick={() => void copy()}
          >
            <Icon name="copy" />
            <span>복사</span>
          </button>
        </div>
      </div>
      <div className="draft-body">
        <div className="empty-state" id="empty-state" hidden={hasEntries}>
          <div className="empty-art" aria-hidden="true">
            <div className="art-back" />
            <div className="art-page">
              <span className="art-line art-line-short" />
              <span className="art-line" />
              <span className="art-line" />
              <span className="art-square" />
              <span className="art-line art-line-bottom" />
            </div>
            <span className="art-plus">+</span>
          </div>
          <h3>한 주의 기록을 채워볼까요?</h3>
          <p>
            커밋·메모·AI 대화로 작업을 모은 뒤<br />
            초안 만들기를 눌러주세요.
          </p>
          <div className="empty-flow">
            <span>커밋 · 메모 · 대화</span>
            <Icon name="arrow" />
            <span>날짜별 초안</span>
            <Icon name="arrow" />
            <span>노션</span>
          </div>
        </div>
        <div
          id="preview-content"
          role="tabpanel"
          aria-labelledby="preview-tab"
          tabIndex={0}
          hidden={!hasEntries || state.tab !== 'preview'}
        >
          {state.entries.map((entry) => (
            <article className="day-entry" key={entry.date}>
              <DayHeading date={entry.date} />
              <div className="entry-content">
                <MarkdownPreview markdown={entry.markdown} />
              </div>
            </article>
          ))}
        </div>
        <div
          id="markdown-content"
          role="tabpanel"
          aria-labelledby="markdown-tab"
          tabIndex={0}
          hidden={!hasEntries || state.tab !== 'markdown'}
        >
          <p className="edit-hint">
            내용을 직접 다듬어주세요. 날짜 제목은 노션의 같은 날짜에 연결돼요.
          </p>
          <div id="markdown-editors">
            {state.entries.map((entry) => (
              <div className="day-entry" key={entry.date}>
                <DayHeading date={entry.date} />
                <textarea
                  className="markdown-editor"
                  value={entry.markdown}
                  maxLength={12000}
                  rows={Math.min(
                    24,
                    Math.max(7, entry.markdown.split('\n').length + 1),
                  )}
                  aria-label={`${entry.date} 업무일지 Markdown`}
                  disabled={
                    state.busy === 'publish' ||
                    state.busy === 'previewPublish' ||
                    state.busy === 'generate' ||
                    state.busy === 'summarize' ||
                    state.busy === 'importNotion'
                  }
                  onChange={(event) =>
                    updateDraft({
                      entries: state.entries.map((item) =>
                        item.date === entry.date
                          ? { ...item, markdown: event.target.value }
                          : item,
                      ),
                      edited: true,
                    })
                  }
                />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="draft-footnote" id="draft-footnote">
        <Icon name="check" />
        <span>검증 결과와 배포 여부는 직접 확인한 내용만 적어주세요.</span>
      </div>
      <div className="notion-bar">
        <div className="notion-description">
          <span className="notion-mark" aria-hidden="true">
            N
          </span>
          <div>
            {state.page ? <a
              id="notion-page-link"
              href={state.page.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              주간 업무 정리 <Icon name="external" />
            </a> : <strong>주간 업무 정리</strong>}
            <p id="notion-status">
              {state.page
                ? `${state.page.title} · 반영 준비됨`
                : state.configured
                  ? '연결 정보 설정됨 · 반영할 때 주차 페이지를 확인해요'
                  : '연결 설정 후 기존 페이지에 반영할 수 있어요'}
            </p>
          </div>
        </div>
        <div className="notion-actions">
          <button
            className="text-button"
            id="notion-settings-button"
            type="button"
            disabled={busy}
            onClick={openSettings}
          >
            연결 설정
          </button>
          <button
            className="button button-dark"
            id="publish-button"
            type="button"
            disabled={busy || !hasContent || !state.configured}
            title={
              state.configured
                ? '기존 노션 기록과 비교한 뒤 반영할 업무를 선택합니다'
                : '노션 연결 설정이 필요해요'
            }
            onClick={() => void previewPublish()}
          >
            {state.busy === 'previewPublish' ? '기존 기록 비교 중…' : state.busy === 'publish' ? '반영하는 중…' : '노션에 반영'}{' '}
            <Icon name="arrow" />
          </button>
        </div>
      </div>
    </section>
  );
}
