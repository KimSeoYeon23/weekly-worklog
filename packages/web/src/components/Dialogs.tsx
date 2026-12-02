import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Worklog } from '../useWorklog';
import { getBridgeConfig } from '../data';
import { isRemoteHost } from '../demo';
import type { BridgeConfig } from '../types';
import { Button, IconButton, Link, TextInput } from '@carbon/react';
import { ArrowRight, Close, Launch } from '@carbon/icons-react';
import { PublicationReview } from './PublicationReview';

function BridgeDialog({
  bridgeRef,
  worklog,
}: {
  bridgeRef: RefObject<HTMLDialogElement | null>;
  worklog: Worklog;
}) {
  const defaultBridgeUrl = () => (isRemoteHost() ? 'http://127.0.0.1:4317' : '');
  const [form, setForm] = useState<BridgeConfig>(() => {
    const saved = getBridgeConfig();
    return {
      ...saved,
      url: saved.url || defaultBridgeUrl(),
    };
  });
  const [statusMessage, setStatusMessage] = useState('');
  const busy = Boolean(worklog.state.busy);

  const updateField = (field: keyof BridgeConfig, value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const handleApply = async () => {
    setStatusMessage('');
    const error = await worklog.connectBridge(form);
    if (error) {
      setStatusMessage(error);
      return;
    }
    bridgeRef.current?.close();
  };

  const handleReset = async () => {
    setStatusMessage('');
    await worklog.disconnectBridge();
    setForm({
      url: defaultBridgeUrl(),
      token: '',
      openaiApiKey: '',
      openaiModel: '',
      notionToken: '',
      notionParentId: '',
      notionResumeParentId: '',
    });
  };

  return (
    <dialog
      id="bridge-dialog"
      className="bridge-dialog"
      ref={bridgeRef}
      aria-labelledby="bridge-title"
    >
      <div className="dialog-heading">
        <h2 id="bridge-title" tabIndex={-1}>로컬 브리지 · API 키 설정</h2>
        <IconButton
          kind="ghost"
          id="close-bridge"
          label="닫기"
          align="left"
          onClick={() => bridgeRef.current?.close()}
        >
          <Close />
        </IconButton>
      </div>
      <p>
        현재 상태: <strong>{worklog.state.serverStatus}</strong> · 키와 토큰은 이 브라우저 탭 메모리에만 보관되며 로컬 서버로만 전송됩니다.
      </p>
      <div className="bridge-section">
        <h3 className="bridge-subheading">1. 내 컴퓨터 로컬 브리지 연결</h3>
        <p className="bridge-help">
          내 PC의 Git 저장소와 AI 대화를 사용하려면 터미널에서 <code>pnpm bridge</code>를 실행한 뒤 주소와 출력된 페어링 토큰을 입력하세요.
        </p>
        <div className="bridge-fields">
          <TextInput
            id="bridge-url"
            labelText="로컬 브리지 주소"
            placeholder="http://127.0.0.1:4317"
            value={form.url}
            disabled={busy}
            onChange={(event) => updateField('url', event.target.value)}
          />
          <TextInput
            id="bridge-token"
            type="password"
            labelText="브리지 페어링 토큰"
            placeholder="터미널에 표시된 64자리 토큰"
            value={form.token}
            disabled={busy}
            onChange={(event) => updateField('token', event.target.value)}
          />
        </div>
      </div>
      <div className="bridge-section">
        <h3 className="bridge-subheading">2. 개인 API 키 · 노션 설정 (선택)</h3>
        <p className="bridge-help">
          비워두면 로컬 서버의 <code>.env</code> 설정을 그대로 사용합니다.
        </p>
        <div className="bridge-fields">
          <TextInput
            id="byok-openai-key"
            type="password"
            labelText="OpenAI API Key"
            placeholder="sk-..."
            value={form.openaiApiKey}
            disabled={busy}
            onChange={(event) => updateField('openaiApiKey', event.target.value)}
          />
          <TextInput
            id="byok-openai-model"
            labelText="OpenAI Model (선택)"
            placeholder="gpt-5-mini"
            value={form.openaiModel}
            disabled={busy}
            onChange={(event) => updateField('openaiModel', event.target.value)}
          />
          <TextInput
            id="byok-notion-token"
            type="password"
            labelText="Notion Token"
            placeholder="ntn_... 또는 secret_..."
            value={form.notionToken}
            disabled={busy}
            onChange={(event) => updateField('notionToken', event.target.value)}
          />
          <TextInput
            id="byok-notion-parent"
            labelText="Notion 주간업무 상위 페이지 ID"
            placeholder="32자리 페이지 ID"
            value={form.notionParentId}
            disabled={busy}
            onChange={(event) => updateField('notionParentId', event.target.value)}
          />
          <TextInput
            id="byok-notion-resume-parent"
            labelText="Notion 이력서 상위 페이지 ID (선택)"
            placeholder="32자리 페이지 ID"
            value={form.notionResumeParentId}
            disabled={busy}
            onChange={(event) => updateField('notionResumeParentId', event.target.value)}
          />
        </div>
      </div>
      {statusMessage && (
        <p className="connection-message error" role="alert">
          {statusMessage}
        </p>
      )}
      <div className="bridge-actions">
        <Button
          kind="secondary"
          id="bridge-reset-button"
          disabled={busy}
          onClick={() => void handleReset()}
        >
          초기화
        </Button>
        <Button
          kind="primary"
          id="bridge-apply-button"
          renderIcon={ArrowRight}
          disabled={busy}
          onClick={() => void handleApply()}
        >
          {worklog.state.busy === 'connect' ? '연결 확인 중…' : '연결 / 적용'}
        </Button>
      </div>
    </dialog>
  );
}

export function Dialogs({
  settingsRef,
  helpRef,
  bridgeRef,
  worklog,
}: {
  settingsRef: RefObject<HTMLDialogElement | null>;
  helpRef: RefObject<HTMLDialogElement | null>;
  bridgeRef: RefObject<HTMLDialogElement | null>;
  worklog: Worklog;
}) {
  const generationRef = useRef<HTMLDialogElement>(null);
  const generating = worklog.state.busy === 'generate';
  useEffect(() => {
    if (!generating) return;
    const dialog = generationRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [generating]);

  return (
    <>
      <BridgeDialog bridgeRef={bridgeRef} worklog={worklog} />
      <PublicationReview worklog={worklog} />
      <dialog
        id="generation-dialog"
        className="generation-dialog"
        ref={generationRef}
        aria-labelledby="generation-title"
        aria-describedby="generation-description"
        onCancel={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === 'Tab') event.preventDefault();
        }}
      >
        <span className="generation-spinner" aria-hidden="true" />
        <h2 id="generation-title">업무일지 초안을 만들고 있어요</h2>
        <p id="generation-description" role="status">
          선택한 자료를 읽고 업무별로 정리하고 있어요.
          <br />
          잠시만 기다려주세요.
        </p>
      </dialog>
      <dialog
        id="settings-dialog"
        ref={settingsRef}
        aria-labelledby="settings-title"
      >
        <div className="dialog-heading">
          <h2 id="settings-title" tabIndex={-1}>노션 연결하기</h2>
          <IconButton
            kind="ghost"
            id="close-settings"
            label="닫기"
            align="left"
            onClick={() => settingsRef.current?.close()}
          >
            <Close />
          </IconButton>
        </div>
        <p>
          처음 한 번 연결하면 기존 주간업무 페이지를 그대로 사용할 수 있어요.
        </p>
        <ol className="setup-steps">
          <li>
            <Link
              href="https://www.notion.so/profile/integrations"
              target="_blank"
              rel="noopener noreferrer"
              renderIcon={Launch}
            >
              노션 내부 연결 만들기
            </Link>
            <span>콘텐츠 읽기·추가 권한을 켜주세요.</span>
          </li>
          <li>
            <strong>‘주간 업무 정리’ 상위 페이지 공유</strong>
            <span>페이지의 ··· → 연결에서 만든 연결을 추가해주세요.</span>
          </li>
          <li>
            <strong>프로젝트의 .env에 연결 정보 설정</strong>
            <code>NOTION_TOKEN=발급받은_토큰</code>
            <code>NOTION_PARENT_PAGE_ID=상위_페이지_ID</code>
            <span>
              토큰은 서버에서만 사용해요. 설정 후 서버를 재시작해주세요.
            </span>
          </li>
        </ol>
        <p className="setup-note">
          같은 주차의 페이지와 날짜 제목이 있어야 해요. 기존 내용 아래에 업무
          기록을 추가하며, 같은 내용을 다시 보내면 건너뜁니다.
        </p>
        <Button
          kind="primary"
          id="check-notion-button"
          renderIcon={ArrowRight}
          disabled={Boolean(worklog.state.busy)}
          onClick={() => void worklog.checkNotion()}
        >
          연결 확인
        </Button>
        <p id="connection-message" className="connection-message" role="status">
          {worklog.state.connectionMessage}
        </p>
      </dialog>
      <dialog id="help-dialog" ref={helpRef} aria-labelledby="help-title">
        <div className="dialog-heading">
          <h2 id="help-title" tabIndex={-1}>업무일지 작성 순서</h2>
          <IconButton
            kind="ghost"
            id="close-help"
            label="닫기"
            align="left"
            onClick={() => helpRef.current?.close()}
          >
            <Close />
          </IconButton>
        </div>
        <ol className="setup-steps">
          <li>
            <strong>기간과 저장소를 선택해요</strong>
            <span>
              로컬 브랜치와 이미 받아온 원격 브랜치에서 내 커밋을 읽어요. 원격
              저장소를 새로 가져오지는 않아요.
            </span>
          </li>
          <li>
            <strong>커밋을 불러오고 날짜별 메모를 적어요</strong>
            <span>
              회의, 조사, 해결 과정과 실제 검증 결과를 함께 남겨주세요.
            </span>
          </li>
          <li>
            <strong>필요하면 AI 대화를 가져와요</strong>
            <span>
              대화 불러오기에서 같은 기간·저장소의 Codex·Kiro CLI·Claude Code·Gemini CLI 기록을
              선택하고 미리보기를 확인해주세요. 조회는 로컬에서만 처리하며, AI
              초안 만들기를 누르면 확인한 발췌를 OpenAI로 보냅니다.
            </span>
          </li>
          <li>
            <strong>초안을 만들고 내용을 다듬어요</strong>
            <span>
              AI 초안은 선택한 커밋의 본문·변경 파일·코드 일부와 메모를 OpenAI로
              보내 실제 변경점을 설명합니다. 커밋 원문 모으기는 제목과 메모만
              모아요. AI 초안은 이슈·해결·검증 순서로 정리하고 출처는 참고에
              모아요. 남은 작업: 메모는 별도 항목으로 표시합니다. 내용을
              검토하고 Markdown 편집에서 다듬어주세요.
            </span>
          </li>
          <li>
            <strong>한 주의 요약을 만들어요</strong>
            <span>
              날짜별 초안을 다듬은 뒤 주간 요약 만들기를 누르면 주요 업무·확인된
              결과·이슈와 남은 일을 정리합니다. 요약을 편집하고 복사할 수
              있어요. 지난 업무는 이전 주로 이동한 뒤 노션 기록 불러오기에서
              기존 기록을 가져와 확인하고 요약해주세요. 불러오기만으로는 AI를
              호출하거나 노션 원문을 수정하지 않습니다.
            </span>
          </li>
          <li>
            <strong>복사하거나 노션에 반영해요</strong>
            <span>
              초안은 현재 브라우저에 임시 저장돼요. 브라우저 데이터를 지우기 전
              파일로 저장해주세요. 노션에 반영을 누르면 기존 기록과 비교하고
              선택한 업무만 추가합니다. 수정 후보는 직접 선택해야 하며 기존 기록은 유지합니다.
            </span>
          </li>
        </ol>
      </dialog>
    </>
  );
}
