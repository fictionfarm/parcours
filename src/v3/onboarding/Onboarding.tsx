import { OnboardingIllustrations } from "./OnboardingIllustrations";
import { TutorialDiagram } from "./TutorialDiagram";
import { START_LEVEL_FITS } from "./startLevels";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import type {
  GenerationServiceKind,
  OnboardingServices,
  OnboardingSnapshot,
  ServiceCheck,
  StartLevel,
  TranscriptionCheck,
} from "./types";
import { GENERATION_SERVICE_NAMES } from "../../../server/generationPreferences.mjs";
import { keyApis, type KeyedService } from "../api";
import "./onboarding.css";

const steps = [
  {
    name: "欢迎",
    title: "你好，我是 Benjour",
    description:
      "你也可以叫我本本猪，我是一只会说法语的荷兰猪，我们从学会配置开始。",
  },
  {
    name: "AI 服务",
    title: "先认识学习助手",
    description: "AI 服务都在应用外配置，这里只查看状态。",
  },
  {
    name: "朗读",
    title: "听见法语",
    description: "朗读模型随应用安装，不用下载。",
  },
  {
    name: "转写",
    title: "把说的话留下来",
    description: "录音只在本机转成文字，首次使用先下载模型。",
  },
  {
    name: "每天",
    title: "今天，沿着四条线学习",
    description: "先理解，再表达，让学过的法语慢慢熟练。",
  },
  {
    name: "常用工具",
    title: "读到的好句子，留下来",
    description: "读课本，也积累自己的词句。",
  },
  {
    name: "练习",
    title: "想多练一点，就来这里",
    description: "按自己的需要，挑一种练习。",
  },
  {
    name: "阅读",
    title: "去法语的世界里逛逛",
    description: "电影与文学，让阅读走出课本。",
  },
  {
    name: "考试与电台",
    title: "听真实节目，也试试考场",
    description: "在不同场景里，用一用学会的法语。",
  },
  {
    name: "起点",
    title: "从哪一级开始",
    description: "之前的单元随时可以打开，设置里也能改。",
  },
  {
    name: "完成",
    title: "我们开始吧",
    description: "今天的第一步，就从一点点法语开始。",
  },
];

function stateLabel(check: ServiceCheck, ready: string, demo?: boolean) {
  if (check.state === "checking") return "正在检查…";
  if (check.state === "unavailable") return "未就绪";
  return demo ? `${ready} · 演示` : ready;
}

function RecheckButton({
  checking,
  onClick,
}: {
  checking: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="onboarding-button onboarding-small"
      type="button"
      data-motion-state={checking ? "busy" : "idle"}
      disabled={checking}
      onClick={onClick}
    >
      {checking ? "正在检查…" : "重新检查"}
    </button>
  );
}

/** One service's status: what it is for, whether it is ready, and where to fix it when it is not. */
const DEEPSEEK_HINT = "在下面粘贴密钥，保存在本机钥匙串。";
const KEY_HINT = "在下面粘贴密钥，保存在本机钥匙串；以后可以在设置 › AI 服务里更换。";
const SERVICE_NAMES: Record<GenerationServiceKind, string> = GENERATION_SERVICE_NAMES;
/* The app offers DeepSeek, Claude, OpenAI and Gemini. A profile that chose Codex before is asked to choose again (设置 › AI 服务). */
const OTHERS = (service: GenerationServiceKind) =>
  (Object.keys(SERVICE_NAMES) as GenerationServiceKind[]).filter((item) => item !== service && item !== "codex").map((item) => SERVICE_NAMES[item]).join(" 或 ");

/** DeepSeek does lookups and explanations; the service chosen in 设置 (read from the service, never assumed)
    drafts questions and corrections. When that is DeepSeek too, one card says both, so no name shows twice. */
function ConnectionCards({ services, snapshot }: { services: OnboardingServices; snapshot: OnboardingSnapshot }) {
  const { deepseek, generation } = snapshot.connections;
  const service = generation.service;
  const recheck = () => { services.check("deepseek"); services.check("generation"); };
  if (service === "deepseek") {
    // Lookups need the reading key; drafting reports its own state. Either one missing is shown.
    const check = deepseek.state === "ready" ? generation : deepseek;
    return (
      <StatusCard
        title="DeepSeek"
        purpose={`划词翻译、段落讲解，也负责出题、批改和重新讲解；可在设置里改用 ${OTHERS("deepseek")}`}
        check={check}
        ready="已就绪"
        hint={DEEPSEEK_HINT}
        demo={services.demo}
        onRecheck={recheck}
        keyService="deepseek"
      />
    );
  }
  return (
    <>
      <StatusCard
        title="DeepSeek"
        purpose="划词翻译和段落讲解"
        check={deepseek}
        ready="已就绪"
        hint={DEEPSEEK_HINT}
        demo={services.demo}
        onRecheck={() => services.check("deepseek")}
        keyService="deepseek"
      />
      <StatusCard
        title={service && service !== "codex" ? SERVICE_NAMES[service] : "出题服务"}
        purpose={service && service !== "codex" ? `出题、批改和重新讲解；可在设置里改用 ${OTHERS(service)}` : "出题、批改和重新讲解，在设置里选择"}
        check={generation}
        ready="已就绪"
        hint={service && service !== "codex" ? KEY_HINT : undefined}
        demo={services.demo}
        onRecheck={() => services.check("generation")}
        keyService={service && service !== "codex" ? service : undefined}
      />
    </>
  );
}

function StatusCard({
  title,
  purpose,
  check,
  ready,
  hint,
  demo,
  onRecheck,
  keyService,
}: {
  title: string;
  purpose: string;
  check: ServiceCheck;
  ready: string;
  hint?: string;
  demo?: boolean;
  onRecheck: () => void;
  /** The service whose key can be pasted on this card while it is not ready (never in the demo). */
  keyService?: KeyedService;
}) {
  const id = useId();
  const note =
    check.state === "unavailable"
      ? [check.message, hint].filter(Boolean).join(" ")
      : check.state === "ready"
        ? check.message
        : undefined;
  return (
    <section
      className="onboarding-card onboarding-status-card"
      aria-labelledby={`${id}-title`}
      data-state={check.state}
    >
      <div className="onboarding-status-text">
        <h2 id={`${id}-title`} className="onboarding-card-title">
          {title}
        </h2>
        <p className="onboarding-card-purpose">{purpose}</p>
      </div>
      <div className="onboarding-status-side">
        <span className="onboarding-status" data-state={check.state} role="status">
          {stateLabel(check, ready, demo)}
        </span>
        {check.state !== "ready" && (
          <RecheckButton
            checking={check.state === "checking"}
            onClick={onRecheck}
          />
        )}
      </div>
      {note && <p className="onboarding-status-note">{note}</p>}
      {keyService && !demo && check.state === "unavailable" && (
        <KeyPaste service={keyService} name={title} onSaved={onRecheck} />
      )}
    </section>
  );
}

/** Paste a key: it goes to the login Keychain through the local service and is never shown again. The card is re-checked once it is saved. */
function KeyPaste({ service, name, onSaved }: { service: KeyedService; name: string; onSaved: () => void }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await keyApis[service].saveKey(draft.trim());
      setDraft("");
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "密钥没有保存上。");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="onboarding-key"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim() && !busy) void save();
      }}
    >
      <input
        type="password"
        className="onboarding-key-input"
        aria-label={`${name} API 密钥`}
        placeholder={`粘贴 ${name} API 密钥`}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <button className="onboarding-button onboarding-small" type="submit" disabled={busy || !draft.trim()}>
        {busy ? "正在保存…" : "保存"}
      </button>
      {error && (
        <p className="onboarding-status-note onboarding-key-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** The same wording as 设置 › 语音转写 (TranscriptionSettings), so one model has one size. */
function modelSize(bytes?: number) {
  if (bytes === undefined) return "大小待确认";
  return `约 ${Math.round(bytes / 1_000_000)} MB`;
}

function TranscriptionCard({
  transcription,
  services,
}: {
  transcription: TranscriptionCheck;
  services: OnboardingServices;
}) {
  const id = useId();
  const { models, download, busy } = transcription;
  const [choice, setChoice] = useState<string>();
  const running = download?.state === "downloading" ? download : undefined;
  const selected =
    running?.modelId ??
    (models.some((model) => model.id === choice) ? choice : undefined) ??
    models.find((model) => model.recommended)?.id ??
    models[0]?.id ??
    "";
  const model = models.find((item) => item.id === selected);
  const own = download?.modelId === selected ? download : undefined;
  const progress = running ? Math.round(running.progress) : 0;
  const actionLabel = model?.installed
    ? "已安装"
    : running
      ? "取消下载"
      : own?.state === "failed" || own?.state === "cancelled"
        ? "重新下载"
        : "下载";
  const status = running
    ? "正在下载…"
    : own?.state === "failed"
      ? (own.message ?? "下载没有完成，请重试。")
      : own?.state === "cancelled"
        ? "已取消下载"
        : transcription.state === "checking"
          ? "正在检查…"
          : transcription.state === "unavailable"
            ? (transcription.message ?? "")
            : model?.installed
              ? services.demo
                ? "已安装 · 演示"
                : "已安装，可以开始录音"
              : "";
  const canRecheck = transcription.state !== "ready" && !running;
  return (
    <section
      className="onboarding-card onboarding-download-card"
      aria-label="转写模型"
      data-state={transcription.state}
    >
      <label className="onboarding-field-label" htmlFor={id}>
        转写模型
      </label>
      <select
        id={id}
        className="onboarding-select"
        value={selected}
        disabled={Boolean(running) || busy || !models.length}
        onChange={(event) => setChoice(event.target.value)}
      >
        {!models.length && <option value="">暂时没有可选模型</option>}
        {models.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
            {item.recommended ? " · 推荐" : ""}
          </option>
        ))}
      </select>
      <div className="onboarding-download-meta">
        <span>{model ? modelSize(model.expectedBytes) : "—"}</span>
        <button
          className="onboarding-button"
          type="button"
          data-motion-state={
            running ? "busy" : model?.installed ? "success" : "idle"
          }
          disabled={!model || model.installed || busy}
          onClick={() => {
            if (running) services.cancelDownload();
            else if (model) services.startDownload(model.id);
          }}
        >
          {actionLabel}
        </button>
      </div>
      <div
        className="onboarding-download-progress"
        data-state={running ? "downloading" : "idle"}
        aria-hidden={!running || undefined}
      >
        <progress
          className="onboarding-progress"
          aria-label="转写模型下载进度"
          max={100}
          value={progress}
        />
        <span className="onboarding-progress-number">{progress}%</span>
      </div>
      <div className="onboarding-download-footer">
        <span className="onboarding-download-status" role="status">
          {status}
        </span>
        {canRecheck && (
          <RecheckButton
            checking={transcription.state === "checking"}
            onClick={() => services.check("transcription")}
          />
        )}
      </div>
      {transcription.actionError && (
        <p className="onboarding-error" role="alert">
          {transcription.actionError}
        </p>
      )}
    </section>
  );
}

const START_STEP = steps.findIndex((item) => item.name === "起点");

/** Saved at once; nothing else changes, and the earlier units are not marked as done. */
function StartLevelPicker({ services, saved }: { services: OnboardingServices; saved?: StartLevel }) {
  const [choice, setChoice] = useState<StartLevel>();
  const [error, setError] = useState("");
  const value = choice ?? saved ?? "A1";
  const choose = (level: StartLevel) => {
    setChoice(level);
    setError("");
    services.saveStartLevel(level).catch(() => {
      setChoice(undefined);
      setError("没有保存上，请再选一次。");
    });
  };
  return (
    <fieldset className="onboarding-levels">
      <legend className="onboarding-sr-only">起点级别</legend>
      {START_LEVEL_FITS.map(([level, fit]) => (
        <label key={level} className="onboarding-level" data-checked={value === level || undefined}>
          <input type="radio" name="onboarding-start-level" value={level} checked={value === level} onChange={() => choose(level)} />
          <span className="onboarding-level-name">{level}</span>
          <span className="onboarding-level-fit">{fit}</span>
        </label>
      ))}
      {error && <p className="onboarding-error" role="alert">{error}</p>}
    </fieldset>
  );
}

export function Onboarding({
  services,
  onFinish,
}: {
  services: OnboardingServices;
  onFinish: () => void | Promise<void>;
}) {
  const subscribe = useCallback(
    (listener: () => void) => services.subscribe(listener),
    [services],
  );
  const getSnapshot = useCallback(() => services.getSnapshot(), [services]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const [step, setStep] = useState(0);
  const [launching, setLaunching] = useState(false),
    [launchError, setLaunchError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null),
    dialog = useRef<HTMLDivElement>(null),
    titleId = useId();
  useEffect(() => {
    heading.current?.focus();
  }, [step]);
  const next = async () => {
    if (launching) return;
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    setLaunching(true);
    setLaunchError("");
    try {
      await onFinish();
    } catch {
      setLaunchError("暂时没能打开学习界面，请再试一次。");
      setLaunching(false);
    }
  };
  const trapKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const controls = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]',
      ) ?? [],
    );
    const first = controls[0],
      last = controls.at(-1);
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === heading.current)
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };
  const current = steps[step];
  return (
    <div className="onboarding-overlay">
      <div
        ref={dialog}
        className="onboarding-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={launching}
        onKeyDown={trapKeyboard}
      >
        <div className="onboarding-art">
          <OnboardingIllustrations />
        </div>
        <div className="onboarding-main" data-step={step}>
          <div className="onboarding-top">
            <ol className="onboarding-steps" aria-label="引导进度">
              {steps.map((item, index) => (
                <li
                  key={item.name}
                  className="onboarding-step"
                  aria-current={index === step ? "step" : undefined}
                >
                  <span className="onboarding-step-dot" aria-hidden="true" />
                  <span className="onboarding-sr-only">
                    第 {index + 1} 步，共 {steps.length} 步：{item.name}
                  </span>
                </li>
              ))}
            </ol>
            <span className="onboarding-page-number" aria-hidden="true">
              {step + 1} / {steps.length}
            </span>
          </div>
          <div className="onboarding-content">
            <header className="onboarding-intro">
              <h1
                className="onboarding-title"
                id={titleId}
                ref={heading}
                tabIndex={-1}
              >
                {current.title}
              </h1>
              <p className="onboarding-description">{current.description}</p>
            </header>
            <div className="onboarding-step-content">
              <TutorialDiagram key={step} step={step} />
              {step === 1 && (
                <>
                  <ConnectionCards services={services} snapshot={snapshot} />
                </>
              )}
              {step === 2 && (
                <StatusCard
                  title="朗读模型"
                  purpose="课文、词句的法语朗读，在本机生成"
                  check={snapshot.speech}
                  ready="已随应用安装"
                  demo={services.demo}
                  onRecheck={() => services.check("speech")}
                />
              )}
              {step === 3 && (
                <TranscriptionCard
                  transcription={snapshot.transcription}
                  services={services}
                />
              )}
              {step === START_STEP && (
                <StartLevelPicker services={services} saved={snapshot.startLevel} />
              )}
            </div>
          </div>
          <footer className="onboarding-footer">
            {launchError && (
              <p className="onboarding-error" role="alert">
                {launchError}
              </p>
            )}
            <div className="onboarding-actions">
              {step > 0 && (
                <button
                  type="button"
                  className="onboarding-button onboarding-back"
                  disabled={launching}
                  onClick={() => setStep(step - 1)}
                >
                  上一步
                </button>
              )}
              <button
                type="button"
                className="onboarding-button onboarding-primary"
                data-motion-busy={launching}
                disabled={launching}
                onClick={() => {
                  void next();
                }}
              >
                {launching
                  ? "正在打开…"
                  : step === steps.length - 1
                    ? "开始学习"
                    : step === 0
                      ? "开始设置"
                      : "继续"}
              </button>
            </div>
            {services.demo && (
              <p className="onboarding-demo-note">演示模式 · 不会连接或下载</p>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
}
