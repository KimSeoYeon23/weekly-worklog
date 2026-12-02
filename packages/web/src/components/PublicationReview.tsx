import { useEffect, useRef } from 'react';
import type { Worklog } from '../useWorklog';
import { Button, Checkbox, IconButton } from '@carbon/react';
import { Close } from '@carbon/icons-react';

const labels = { new: '새 업무', changed: '수정된 업무 · 확인 필요', unchanged: '이미 반영된 업무' };

export function PublicationReview({ worklog }: { worklog: Worklog }) {
  const { state, patch, publish } = worklog;
  const preview = state.publicationPreview;
  const previewId = preview?.previewId;
  const ref = useRef<HTMLDialogElement>(null);
  const busy = Boolean(state.busy);
  const close = () => patch({ publicationPreview: null, publicationSelected: [] });
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !previewId) return;
    dialog.showModal();
    // Start on the title, not the close button, so its tooltip does not pop up over the title on open.
    dialog.querySelector<HTMLElement>('h2')?.focus();
    return () => dialog.close();
  }, [previewId]);
  if (!preview) return null;
  return (
    <dialog ref={ref} id="publication-dialog" className="publication-dialog"
      aria-labelledby="publication-title" aria-describedby="publication-description"
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      <div className="dialog-heading">
        <h2 id="publication-title" tabIndex={-1}>노션 반영 전 확인</h2>
        <IconButton kind="ghost" label="반영 비교 닫기" align="left" disabled={busy} onClick={close}><Close /></IconButton>
      </div>
      <p id="publication-description">새 업무만 기본 선택했어요. 수정된 업무는 기존 내용과 비교한 뒤 선택해주세요. 선택하면 기존 기록을 유지하고 변경본을 추가합니다.</p>
      <p className="publication-counts">
        {(['new', 'changed', 'unchanged'] as const).map(status => <span key={status}>{labels[status]} <strong>{preview.items.filter(item => item.status === status).length}</strong>개</span>)}
      </p>
      {preview.warnings.map(warning => <p key={warning} role="status">{warning}</p>)}
      <div className="publication-items">
        {preview.items.map(item => (
          <article key={item.id} className="publication-item">
            <Checkbox className="publication-choice" id={`publication-${item.id}`}
              checked={state.publicationSelected.includes(item.id)}
              disabled={busy || item.status === 'unchanged'} aria-label={`${item.date} ${item.title} 반영`}
              onChange={(_, { checked }) => patch({ publicationSelected: checked
                ? [...state.publicationSelected, item.id]
                : state.publicationSelected.filter(id => id !== item.id) })}
              labelText={<span><small>{item.date.replaceAll('-', '.')} · {labels[item.status]}</small><strong>{item.title}</strong></span>} />
            <details className="publication-comparison">
              <summary>{item.status === 'new' ? '추가할 내용 보기' : '기존 기록과 초안 비교'}</summary>
              <div className="publication-columns">
                {item.matches.length > 0 && <div><h3>기존 기록</h3>{item.matches.map(id => {
                  const old = preview.existing.find(value => value.id === id)!;
                  return <pre key={id}>{old.markdown}</pre>;
                })}</div>}
                <div><h3>{item.status === 'new' ? '추가할 내용' : '현재 초안'}</h3><pre>{item.markdown}</pre></div>
              </div>
            </details>
          </article>
        ))}
      </div>
      <p>제목이나 출처가 같은 기록은 수정 후보로 표시합니다. 제목과 출처가 모두 바뀐 동일 업무는 새 업무로 분류될 수 있어요. 목록을 확인해주세요. 비교는 15분간 유효합니다.</p>
      <div className="publication-actions">
        <Button kind="secondary" disabled={busy} onClick={close}>돌아가기</Button>
        <Button kind="primary" disabled={busy || !state.publicationSelected.length} onClick={() => void publish()}>
          {state.busy === 'publish' ? '반영하는 중…' : `선택한 ${state.publicationSelected.length}개 업무 반영`}
        </Button>
      </div>
    </dialog>
  );
}
