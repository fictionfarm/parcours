interface Diagram {
  file: string;
  description: string;
  labels: string[];
}

/** One per page. The AI, speech and start-level pages have none: their old drawings showed entering a key and
    choosing a download, which the read-only guide no longer offers. */
const diagrams: (Diagram | null)[] = [
  {
    file: "welcome",
    description: "先配置学习助手，再打开课本听读，最后沿着每日四条线开始学习。",
    labels: ["配置助手", "读与听", "每天一点"],
  },
  null,
  null,
  {
    file: "transcription",
    description:
      "录下自己的法语，由本机模型转写，再回放录音并对照文字。",
    labels: ["录下法语", "转成文字", "回放对照"],
  },
  {
    file: "daily",
    description:
      "从今天的任务进入听读、词汇语法、说写与快速回想，完成后回到今天查看进度。",
    labels: ["输入", "语言聚焦", "输出", "流利度"],
  },
  {
    file: "library",
    description:
      "在课本中读听并划词，将词加入词汇库，将整句加入例句库，再回到收藏复习和朗读。",
    labels: ["课本", "词汇库", "例句库"],
  },
  {
    file: "practice",
    description:
      "从练习入口选择盲听、阶梯任务或动词与时态，完成练习后查看结果。",
    labels: ["盲听", "阶梯任务", "动词 · 时态"],
  },
  {
    file: "reading",
    description:
      "电影手册精读支持划词和逐段讲解，文学按小节阅读，书签帮助接着上次继续。",
    labels: ["电影手册精读", "文学"],
  },
  {
    file: "exam-radio",
    description:
      "从考试样题进入计时模拟考并查看结果，或播放 RFI 节目，先答题再对照原文回听。",
    labels: ["考试样题 · 模拟考", "RFI 节目"],
  },
  null,
  {
    file: "complete",
    description:
      "进入主窗口后，从今天中圈出的第一项开始，沿着四条线逐步完成任务。",
    labels: ["从「今天」开始"],
  },
];

export function TutorialDiagram({ step }: { step: number }) {
  const diagram = diagrams[step];
  if (!diagram) return null;
  const featurePage = step >= 4 && step <= 8;
  return (
    <figure className="onboarding-tutorial">
      <div className="onboarding-tutorial-canvas">
        <img
          src={`/onboarding/tutorials/${diagram.file}.webp`}
          alt={diagram.description}
          width="1448"
          height="1086"
        />
        <div className="onboarding-sr-only">
          {diagram.labels.map((label) =>
            featurePage ? (
              <h2 key={label}>{label}</h2>
            ) : (
              <span key={label}>{label}</span>
            ),
          )}
        </div>
      </div>
    </figure>
  );
}
