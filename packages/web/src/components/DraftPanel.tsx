import type { ReactNode } from 'react';
import {
  Button,
  IconButton,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Tag,
  TextArea,
} from '@carbon/react';
import {
  ArrowRight,
  Checkmark,
  Copy,
  Download,
  Launch,
} from '@carbon/icons-react';
import type { MarkdownBlock, View } from '../types';
import type { Worklog } from '../useWorklog';
import { markdownBlocks } from '@weekly-worklog/shared';
import { errorMessage } from '../data';
import { dayLabel } from './SourcePanel';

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
        <Tag id="draft-state" type={hasContent ? 'green' : 'gray'}>
          {hasContent
            ? state.edited
              ? '편집한 초안'
              : '초안 준비됨'
            : '작성 전'}
        </Tag>
      </div>
      <Tabs
        selectedIndex={state.tab === 'preview' ? 0 : 1}
        onChange={({ selectedIndex }) =>
          changeTab(selectedIndex === 0 ? 'preview' : 'markdown')
        }
      >
        <div className="draft-toolbar">
          <TabList aria-label="초안 보기 방식">
            <Tab>미리보기</Tab>
            <Tab>Markdown 편집</Tab>
          </TabList>
          <div className="export-actions">
            <IconButton
              id="download-button"
              kind="ghost"
              label="Markdown 파일 저장"
              disabled={!hasContent}
              onClick={download}
            >
              <Download />
            </IconButton>
            <IconButton
              id="copy-button"
              kind="ghost"
              label="복사"
              disabled={!hasContent}
              onClick={() => void copy()}
            >
              <Copy />
            </IconButton>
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
              <ArrowRight />
              <span>날짜별 초안</span>
              <ArrowRight />
              <span>노션</span>
            </div>
          </div>
          {hasEntries && (
            <TabPanels>
              {/* Carbon generates the tabpanel ids; the inner ids keep existing references. */}
              <TabPanel>
                <div id="preview-content">
                  {state.entries.map((entry) => (
                    <article className="day-entry" key={entry.date}>
                      <DayHeading date={entry.date} />
                      <div className="entry-content">
                        <MarkdownPreview markdown={entry.markdown} />
                      </div>
                    </article>
                  ))}
                </div>
              </TabPanel>
              <TabPanel>
                <div id="markdown-content">
                  <p className="edit-hint">
                    내용을 직접 다듬어주세요. 날짜 제목은 노션의 같은 날짜에
                    연결돼요.
                  </p>
                  <div id="markdown-editors">
                    {state.entries.map((entry) => (
                      <div className="day-entry" key={entry.date}>
                        <DayHeading date={entry.date} />
                        <TextArea
                          id={`markdown-${entry.date}`}
                          labelText={`${entry.date} 업무일지 Markdown`}
                          hideLabel
                          value={entry.markdown}
                          maxLength={12000}
                          rows={Math.min(
                            24,
                            Math.max(7, entry.markdown.split('\n').length + 1),
                          )}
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
              </TabPanel>
            </TabPanels>
          )}
        </div>
      </Tabs>
      <div className="draft-footnote" id="draft-footnote">
        <Checkmark />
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
              주간 업무 정리 <Launch />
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
          <Button
            id="notion-settings-button"
            kind="ghost"
            disabled={busy}
            onClick={openSettings}
          >
            연결 설정
          </Button>
          <Button
            id="publish-button"
            kind="primary"
            renderIcon={ArrowRight}
            disabled={busy || !hasContent || !state.configured}
            title={
              state.configured
                ? '기존 노션 기록과 비교한 뒤 반영할 업무를 선택합니다'
                : '노션 연결 설정이 필요해요'
            }
            onClick={() => void previewPublish()}
          >
            {state.busy === 'previewPublish' ? '기존 기록 비교 중…' : state.busy === 'publish' ? '반영하는 중…' : '노션에 반영'}
          </Button>
        </div>
      </div>
    </section>
  );
}
