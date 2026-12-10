import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Onboarding } from "./Onboarding";
import type {
  CheckKind,
  GenerationCheck,
  OnboardingServices,
  OnboardingSnapshot,
  ServiceCheck,
  StartLevel,
} from "./types";

const readStorage = vi.fn(),
  writeStorage = vi.fn();
beforeEach(() => {
  readStorage.mockReset();
  writeStorage.mockReset();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("localStorage", {
    getItem: readStorage,
    setItem: writeStorage,
    removeItem: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function previewServices(demo = false) {
  const checking: ServiceCheck = { state: "checking" };
  let snapshot: OnboardingSnapshot = {
    connections: { deepseek: checking, generation: checking },
    speech: checking,
    transcription: {
      state: "unavailable",
      message: "还没有下载转写模型。",
      models: [
        {
          id: "small-test",
          label: "轻量转写测试模型",
          expectedBytes: 32 * 1024 ** 2,
          installed: false,
        },
        {
          id: "turbo-test",
          label: "完整转写测试模型",
          expectedBytes: 1.5 * 1024 ** 3,
          recommended: true,
          installed: false,
        },
      ],
      download: null,
      busy: false,
    },
  };
  const listeners = new Set<() => void>();
  const update = (next: OnboardingSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const connection = (kind: "deepseek" | "generation", value: GenerationCheck) =>
    update({
      ...snapshot,
      connections: { ...snapshot.connections, [kind]: value },
    });
  const transcription = (
    changes: Partial<OnboardingSnapshot["transcription"]>,
  ) =>
    update({
      ...snapshot,
      transcription: { ...snapshot.transcription, ...changes },
    });
  const services: OnboardingServices = {
    demo,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check: vi.fn((kind: CheckKind) => {
      if (kind === "deepseek" || kind === "generation")
        connection(kind, { state: "checking" });
    }),
    startDownload: vi.fn((modelId: string) =>
      transcription({
        download: { modelId, state: "downloading", progress: 25 },
      }),
    ),
    cancelDownload: vi.fn(() =>
      transcription({
        download: {
          modelId: snapshot.transcription.download!.modelId,
          state: "cancelled",
          progress: 0,
        },
      }),
    ),
    saveStartLevel: vi.fn((level: StartLevel) => {
      update({ ...snapshot, startLevel: level });
      return Promise.resolve();
    }),
    dispose: vi.fn(),
  };
  return {
    services,
    connection,
    transcription,
    update,
    listeners,
    get: () => snapshot,
  };
}

function open(demo = false) {
  const preview = previewServices(demo),
    onFinish = vi.fn();
  const view = render(
    <Onboarding services={preview.services} onFinish={onFinish} />,
  );
  return { ...preview, ...view, onFinish, user: userEvent.setup() };
}

/** Opens page `step` (1-based, as the progress list counts): 开始设置 leads to page 2. */
async function goTo(user: ReturnType<typeof userEvent.setup>, step: number) {
  await user.click(screen.getByRole("button", { name: "开始设置" }));
  for (let i = 2; i < step; i++)
    await user.click(screen.getByRole("button", { name: "继续" }));
}

it("uses ten pages without skip or traffic lights, hides the first back button and finishes after the feature tour", async () => {
  const { user, onFinish, services } = open();
  expect(
    screen.getByRole("dialog", { name: "你好，我是 Benjour" }),
  ).toHaveAttribute("aria-modal", "true");
  expect(
    screen.getByText(
      "你也可以叫我本本猪，我是一只会说法语的荷兰猪，我们从学会配置开始。",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "上一步" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "稍后设置" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "关闭引导" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "开始设置" }));
  expect(
    screen.getByRole("heading", { name: "先认识学习助手" }),
  ).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "上一步" }));
  expect(
    screen.getByRole("heading", { name: "你好，我是 Benjour" }),
  ).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "开始设置" }));
  for (let i = 0; i < 3; i++)
    await user.click(screen.getByRole("button", { name: "继续" }));
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent),
  ).toEqual(["输入", "语言聚焦", "输出", "流利度"]);
  for (const names of [
    ["课本", "词汇库", "例句库"],
    ["盲听", "阶梯任务", "动词 · 时态"],
    ["电影手册精读", "文学"],
    ["考试样题 · 模拟考", "RFI 节目"],
  ]) {
    await user.click(screen.getByRole("button", { name: "继续" }));
    for (const name of names)
      expect(screen.getByRole("heading", { name })).toBeVisible();
  }
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(screen.getByRole("heading", { name: "从哪一级开始" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(
    screen
      .getByRole("list", { name: "引导进度" })
      .querySelector('[aria-current="step"]'),
  ).toHaveTextContent("第 11 步，共 11 步：完成");
  await user.click(screen.getByRole("button", { name: "开始学习" }));
  expect(onFinish).toHaveBeenCalledOnce();
  expect(services.check).not.toHaveBeenCalled();
  expect(services.startDownload).not.toHaveBeenCalled();
});

it("shows the AI services with the service's reason and a re-check, and takes a key on a card that is not ready", async () => {
  const { user, services, connection, container } = open();
  await goTo(user, 2);
  const deepseek = screen.getByRole("region", { name: "DeepSeek" });
  // Until the settings are read, the drafting service is not named, and no default is assumed.
  expect(screen.getByRole("region", { name: "出题服务" })).toHaveTextContent("出题、批改和重新讲解，在设置里选择");
  expect(screen.queryByRole("region", { name: "Codex" })).toBeNull();
  // A profile that chose Codex before: the card stays 出题服务, with no Codex of its own.
  act(() => connection("generation", { state: "checking", service: "codex" }));
  expect(screen.queryByRole("region", { name: "Codex" })).toBeNull();
  const codex = screen.getByRole("region", { name: "出题服务" });
  expect(deepseek).toHaveTextContent("划词翻译和段落讲解");
  expect(codex).toHaveTextContent("出题、批改和重新讲解，在设置里选择");
  expect(codex).not.toHaveTextContent("默认");
  expect(within(deepseek).getByRole("status")).toHaveTextContent("正在检查…");
  expect(
    within(deepseek).getByRole("button", { name: "正在检查…" }),
  ).toBeDisabled();
  act(() => {
    connection("deepseek", {
      state: "unavailable",
      message: "没有找到 DeepSeek 密钥，暂时不能翻译或讲解。",
    });
    connection("generation", {
      state: "unavailable",
      service: "codex",
      message: "以前选的 Codex 不再提供，请重选一个服务。",
    });
  });
  expect(within(deepseek).getByRole("status")).toHaveTextContent("未就绪");
  expect(deepseek).toHaveTextContent(
    "没有找到 DeepSeek 密钥，暂时不能翻译或讲解。",
  );
  // A card that is not ready takes the key right there; the retired Codex card has nothing to paste.
  expect(within(deepseek).getByLabelText("DeepSeek API 密钥")).toHaveAttribute("type", "password");
  expect(within(deepseek).getByRole("button", { name: "保存" })).toBeDisabled();
  expect(within(codex).queryByRole("button", { name: "保存" })).toBeNull();
  expect(codex).toHaveTextContent("以前选的 Codex 不再提供，请重选一个服务。");
  await user.click(within(codex).getByRole("button", { name: "重新检查" }));
  expect(services.check).toHaveBeenCalledExactlyOnceWith("generation");
  act(() =>
    connection("deepseek", {
      state: "ready",
      message: "已找到密钥；联网和额度尚未验证。",
    }),
  );
  expect(within(deepseek).getByRole("status")).toHaveTextContent("已就绪");
  expect(deepseek).toHaveTextContent("联网和额度尚未验证");
  expect(
    within(deepseek).queryByRole("button", { name: "重新检查" }),
  ).not.toBeInTheDocument();
  expect(container.querySelector("input")).toBeNull();
  expect(container).not.toHaveTextContent(/API Key|OpenAI|演示/u);
  // Nothing blocks the guide while a service is unavailable.
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(screen.getByRole("heading", { name: "听见法语" })).toHaveFocus();
  expect(fetch).not.toHaveBeenCalled();
  expect(writeStorage).not.toHaveBeenCalled();
});

it("names the drafting service the settings choose; DeepSeek doing both is one card, Claude is its own", async () => {
  const { user, services, connection } = open();
  await goTo(user, 2);
  act(() => {
    connection("deepseek", { state: "ready" });
    connection("generation", { state: "ready", service: "deepseek", message: "已找到 DeepSeek 密钥。" });
  });
  const cards = screen.getAllByRole("region");
  expect(cards.filter((card) => card.classList.contains("onboarding-status-card"))).toHaveLength(1);
  const deepseek = screen.getByRole("region", { name: "DeepSeek" });
  expect(deepseek).toHaveTextContent("划词翻译、段落讲解，也负责出题、批改和重新讲解；可在设置里改用 Claude");
  expect(within(deepseek).getByRole("status")).toHaveTextContent("已就绪");
  expect(screen.queryByText(/Codex 是|gpt-6/u)).toBeNull();
  // Drafting not ready shows in the one card, with its own re-check of both.
  act(() => connection("generation", { state: "unavailable", service: "deepseek", message: "没有找到 DeepSeek 密钥。" }));
  expect(within(deepseek).getByRole("status")).toHaveTextContent("未就绪");
  await user.click(within(deepseek).getByRole("button", { name: "重新检查" }));
  expect(services.check).toHaveBeenCalledWith("deepseek");
  expect(services.check).toHaveBeenCalledWith("generation");
  act(() => connection("generation", { state: "ready", service: "claude", message: "已找到 Claude 密钥。" }));
  const claude = screen.getByRole("region", { name: "Claude" });
  expect(claude).toHaveTextContent("出题、批改和重新讲解；可在设置里改用 DeepSeek");
  expect(within(claude).getByRole("status")).toHaveTextContent("已就绪");
  expect(screen.getByRole("region", { name: "DeepSeek" })).toHaveTextContent("划词翻译和段落讲解");
});

it("shows reading aloud as installed with the app, or the service's reason, without a download", async () => {
  const { user, services, update, get, container } = open();
  await goTo(user, 3);
  const card = screen.getByRole("region", { name: "朗读模型" });
  expect(within(card).getByRole("status")).toHaveTextContent("正在检查…");
  act(() => update({ ...get(), speech: { state: "ready" } }));
  expect(within(card).getByRole("status")).toHaveTextContent("已随应用安装");
  expect(
    within(card).queryByRole("button", { name: /下载/u }),
  ).not.toBeInTheDocument();
  act(() =>
    update({
      ...get(),
      speech: {
        state: "unavailable",
        message: "语音模型文件不完整，请重新安装应用。",
      },
    }),
  );
  expect(card).toHaveTextContent("语音模型文件不完整，请重新安装应用。");
  await user.click(within(card).getByRole("button", { name: "重新检查" }));
  expect(services.check).toHaveBeenCalledExactlyOnceWith("speech");
  expect(container).not.toHaveTextContent(/OpenAI|免下载/u);
});

it("lists transcription models from the service, downloads, cancels and downloads again", async () => {
  const { user, services, transcription } = open();
  await goTo(user, 4);
  const select = screen.getByRole("combobox", { name: "转写模型" });
  expect(select).toHaveValue("turbo-test");
  expect(screen.getByText("约 1611 MB")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("还没有下载转写模型。");
  await user.selectOptions(select, "small-test");
  expect(screen.getByText("约 34 MB")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "下载" }));
  expect(services.startDownload).toHaveBeenCalledExactlyOnceWith("small-test");
  expect(
    screen.getByRole("progressbar", { name: "转写模型下载进度" }),
  ).toHaveAttribute("value", "25");
  expect(select).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("正在下载…");
  expect(
    screen.queryByRole("button", { name: "暂停下载" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "取消下载" }));
  expect(services.cancelDownload).toHaveBeenCalledOnce();
  expect(screen.getByRole("status")).toHaveTextContent("已取消下载");
  await user.click(screen.getByRole("button", { name: "重新下载" }));
  expect(services.startDownload).toHaveBeenLastCalledWith("small-test");
  act(() =>
    transcription({
      state: "ready",
      message: undefined,
      download: null,
      models: [
        { id: "small-test", label: "轻量转写测试模型", installed: true },
      ],
    }),
  );
  expect(screen.getByRole("button", { name: "已安装" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("已安装，可以开始录音");
});

it("shows a failed status request with a retry, and a refused download as an alert", async () => {
  const { user, services, transcription } = open();
  await goTo(user, 4);
  act(() =>
    transcription({
      state: "unavailable",
      message: "本机服务没有响应，请稍后再试。",
      models: [],
    }),
  );
  expect(screen.getByRole("combobox", { name: "转写模型" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "本机服务没有响应，请稍后再试。",
  );
  await user.click(screen.getByRole("button", { name: "重新检查" }));
  expect(services.check).toHaveBeenCalledExactlyOnceWith("transcription");
  act(() =>
    transcription({
      state: "unavailable",
      message: "还没有下载转写模型。",
      models: [{ id: "small-test", label: "轻量", installed: false }],
      actionError: "已有模型正在下载，请等待完成或先取消。",
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "已有模型正在下载，请等待完成或先取消。",
  );
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(
    screen.getByRole("heading", { name: "今天，沿着四条线学习" }),
  ).toHaveFocus();
});

it("says it is a preview only when the services are the demo stand-in", async () => {
  const demo = open(true);
  expect(screen.getByText("演示模式 · 不会连接或下载")).toBeVisible();
  await goTo(demo.user, 2);
  act(() => demo.connection("generation", { state: "ready", service: "claude" }));
  expect(
    within(screen.getByRole("region", { name: "Claude" })).getByRole("status"),
  ).toHaveTextContent("已就绪 · 演示");
  demo.unmount();
  open(false);
  expect(screen.queryByText(/演示/u)).not.toBeInTheDocument();
});

it("keeps keyboard focus in the guide and shows the crayon illustration and tutorial", async () => {
  const { user, onFinish, container } = open();
  const start = screen.getByRole("button", { name: "开始设置" });
  start.focus();
  await user.tab();
  expect(start).toHaveFocus();
  await user.tab({ shift: true });
  expect(start).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(onFinish).not.toHaveBeenCalled();
  expect(
    screen.getByRole("img", { name: "本本猪的法国一日游蜡笔插画" }),
  ).toBeInTheDocument();
  expect(container.querySelector("canvas")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /动画音乐|静音|插画/ }),
  ).not.toBeInTheDocument();
  expect(container.querySelector(".onboarding-tutorial img")).toHaveAttribute(
    "src",
    "/onboarding/tutorials/welcome.webp",
  );
  expect(screen.getByText("配置助手").parentElement).toHaveClass(
    "onboarding-sr-only",
  );
});

it("keeps the illustration stage mounted while advancing the guide without audio preferences", async () => {
  const { user, container } = open();
  const stage = container.querySelector(".onboarding-illustrations");
  await user.click(screen.getByRole("button", { name: "开始设置" }));
  await user.click(screen.getByRole("button", { name: "继续" }));
  expect(container.querySelector(".onboarding-illustrations")).toBe(stage);
  expect(container.querySelector("canvas")).not.toBeInTheDocument();
  expect(readStorage).not.toHaveBeenCalled();
  expect(writeStorage).not.toHaveBeenCalled();
});

it("keeps the last page available when opening the app fails", async () => {
  const services = previewServices().services,
    finish = vi.fn().mockRejectedValue(new Error("fixture failure"));
  render(<Onboarding services={services} onFinish={finish} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "开始设置" }));
  for (let i = 0; i < 9; i++)
    await user.click(screen.getByRole("button", { name: "继续" }));
  await user.click(screen.getByRole("button", { name: "开始学习" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "暂时没能打开学习界面，请再试一次。",
  );
  expect(screen.getByRole("button", { name: "开始学习" })).toBeEnabled();
});

it("removes its service subscription on unmount", () => {
  const first = open();
  expect(first.listeners.size).toBe(1);
  first.unmount();
  expect(first.listeners.size).toBe(0);
});

it("chooses a start level on its own page: A1 until one is chosen or saved, saved at once, nothing else touched", async () => {
  const { user, services, update, get } = open();
  await goTo(user, 10);
  expect(screen.getByRole("heading", { name: "从哪一级开始" })).toHaveFocus();
  const group = screen.getByRole("group", { name: "起点级别" });
  const options = within(group).getAllByRole("radio");
  expect(options.map((option) => (option as HTMLInputElement).value)).toEqual(["A1", "A2", "B1", "B2"]);
  expect(within(group).getByRole("radio", { name: /A1/ })).toBeChecked();
  for (const [level, fit] of [["A1", "没学过法语"], ["B1", "能读懂日常短文"]])
    expect(within(group).getByRole("radio", { name: new RegExp(`${level}.*${fit}`) })).toBeInTheDocument();
  await user.click(within(group).getByRole("radio", { name: /B1/ }));
  expect(services.saveStartLevel).toHaveBeenCalledExactlyOnceWith("B1");
  expect(get().startLevel).toBe("B1");
  expect(within(group).getByRole("radio", { name: /B1/ })).toBeChecked();
  // A level saved earlier (the guide opened again from 设置) is shown as chosen.
  act(() => update({ ...get(), startLevel: "B2" }));
  expect(within(group).getByRole("radio", { name: /B1/ })).toBeChecked();
  expect(services.check).not.toHaveBeenCalled();
});

it("shows a saved start level and says when a choice was not saved", async () => {
  const { user, services, update, get } = open();
  act(() => update({ ...get(), startLevel: "B2" }));
  await goTo(user, 10);
  const group = screen.getByRole("group", { name: "起点级别" });
  expect(within(group).getByRole("radio", { name: /B2/ })).toBeChecked();
  vi.mocked(services.saveStartLevel).mockRejectedValueOnce(new Error("offline"));
  await user.click(within(group).getByRole("radio", { name: /A2/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("没有保存上");
  expect(within(group).getByRole("radio", { name: /B2/ })).toBeChecked();
});
