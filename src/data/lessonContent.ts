import { curriculumWeeks } from './curriculum'

export interface LessonSentence {
  id: string
  french: string
}

export interface LessonExplanation {
  title: string
  sentenceIds: string[]
  explanation: string
  contrast: { french: string; meaning: string }[]
  commonMistake: string
}

export interface LessonActivity {
  id: string
  kind: 'observe' | 'transform'
  prompt: string
  sentenceIds: string[]
  answers: string[]
  options?: string[]
  explanation: string
}

export interface LessonContent {
  unitId: string
  weekId: number
  title: string
  attribution: string
  observation: string
  sentences: LessonSentence[]
  explanations: LessonExplanation[]
  activities: LessonActivity[]
  transfer: {
    prompt: string
    checks: string[]
    speaking?: { prompt: string; checks: string[] }
  }
}

/** Original teaching examples, never presented as excerpts from private textbooks. */
const FOUNDATION_LESSONS: LessonContent[] = [
  {
    unitId: 'grammar-week-3', weekId: 3, title: '把身份信息说成完整句子',
    attribution: 'Parcours 原创教学短段',
    observation: '观察姓名、身份和年龄分别用了哪个动词。',
    sentences: [
      { id: 'w3-s1', french: 'Bonjour ! Je m’appelle Camille.' },
      { id: 'w3-s2', french: 'Je suis française et j’habite à Lyon.' },
      { id: 'w3-s3', french: 'J’ai vingt ans.' },
      { id: 'w3-s4', french: 'Je parle français et anglais.' },
      { id: 'w3-s5', french: 'Voici Paul : c’est un ami. Il est étudiant.' },
      { id: 'w3-s6', french: 'Nous sommes étudiants et nous apprenons le français.' },
    ],
    explanations: [
      {
        title: '姓名、身份、年龄：三个动词各有用途', sentenceIds: ['w3-s1', 'w3-s2', 'w3-s3'],
        explanation: 's’appeler 表示“叫作”，反身部分随主语变化；être 说明身份或国籍；年龄使用 avoir。',
        contrast: [
          { french: 'Je m’appelle Camille. / Elle s’appelle Camille.', meaning: 'je 配 m’，elle 配 s’。' },
          { french: 'Je suis française. / J’ai vingt ans. / Paul et Léa sont étudiants. / Léa et Camille sont étudiantes.', meaning: '国籍用 être；年龄用 avoir。并列人名作复数主语：Paul et Léa 对应 ils，Léa et Camille 对应 elles；两者都配 sont。' },
        ],
        commonMistake: '不要把“我是二十岁”逐字译成 Je suis vingt ans；应写 J’ai vingt ans。',
      },
      {
        title: '连冠词记名词，再看句子如何介绍身份', sentenceIds: ['w3-s5'],
        explanation: 'un ami / une amie 把性别与名词一起记。C’est un ami 引入一个人；Il est étudiant 中，未修饰的身份名词常直接作表语。',
        contrast: [
          { french: 'C’est un étudiant. / Il est étudiant.', meaning: 'c’est 后用不定冠词引入身份；il est 后的这类身份表达不加冠词。' },
          { french: 'Voici un professeur. Le professeur s’appelle Paul.', meaning: '第一次引入用 un；第二句用 le 指回同一位老师。' },
        ],
        commonMistake: '不能把这组例子泛化成“所有身份名词都不加冠词”；C’est étudiant 不是这里要学的介绍句型。',
      },
      {
        title: '注意拼写，也注意词与词之间的声音', sentenceIds: ['w3-s5', 'w3-s6'],
        explanation: 'étudiant 的 é 要保留。é 常对应闭口的 /e/，è 常对应较开的 /ɛ/，如 été 与 mère。联诵出现在特定词组边界，不是把每个词尾辅音都读出来。',
        contrast: [
          { french: 'les amis / vous êtes', meaning: '这两组在元音前都有 /z/ 联诵。' },
          { french: 'étudiant / étudiante / étudiants', meaning: '书面配合有变化，不代表每一个词尾字母都发音。' },
        ],
        commonMistake: '音符不是装饰，抄写时不要省去 é；这里是拼写与声音观察，不是发音评分。',
      },
    ],
    activities: [
      {
        id: 'w3-observe-age', kind: 'observe', prompt: '根据短段，Camille 多大？', sentenceIds: ['w3-s3'],
        options: ['Elle a vingt ans.', 'Elle a trente ans.', 'Le texte ne le dit pas.'],
        answers: ['Elle a vingt ans.'], explanation: 'J’ai vingt ans 给出年龄；改用 elle 转述时仍使用 avoir：Elle a vingt ans。',
      },
      {
        id: 'w3-transform-name', kind: 'transform', prompt: '把 Je m’appelle Camille. 改为以 Elle 开头，保留姓名。',
        sentenceIds: ['w3-s1'], answers: ['Elle s’appelle Camille.'],
        explanation: '主语改为 elle，反身部分也要从 m’ 变成 s’；appelle 的形式在这里不变。',
      },
    ],
    transfer: {
      prompt: '先构思姓名、身份、居住地、所说语言与学习原因，再到本课写作完成 60–80 词自我介绍。年龄可以不写。',
      checks: ['姓名句中的反身部分与主语一致。', '身份用 être；如果写年龄，使用 avoir。', '用自己的真实信息，不必照抄 Camille 的身份。'],
      speaking: {
        prompt: '离开范文，用法语向新朋友介绍自己，讲 20–30 秒。说出姓名、居住地和学习法语的原因。',
        checks: ['姓名用 je m’appelle；身份用 je suis。', '想说年龄时用 j’ai；按自己的真实情况表达。'],
      },
    },
  },
  {
    unitId: 'grammar-week-11', weekId: 11, title: '按顺序讲一次出发',
    attribution: 'Parcours 原创教学短段',
    observation: '找出已经完成的旅行事件，观察助动词和过去分词。',
    sentences: [
      { id: 'w11-s1', french: 'Samedi, Léa a préparé son sac avant de partir.' },
      { id: 'w11-s2', french: 'Elle a pris le train pour Bordeaux à huit heures.' },
      { id: 'w11-s3', french: 'Elle est arrivée à la gare à dix heures.' },
      { id: 'w11-s4', french: 'Puis, elle a retrouvé une amie et elles ont visité le centre.' },
      { id: 'w11-s5', french: 'Elles ont acheté du pain et elles ont mangé près du fleuve.' },
      { id: 'w11-s6', french: 'Le soir, Léa est rentrée chez elle.' },
    ],
    explanations: [
      {
        title: '助动词现在时 + 过去分词', sentenceIds: ['w11-s1', 'w11-s2'],
        explanation: '复合过去时把事件作为完成的整体来讲。a préparé 由 avoir 的现在时 a 和过去分词 préparé 组成；换主语时，助动词也要变。',
        contrast: [
          { french: 'Elle a préparé son sac. / Nous avons préparé nos sacs.', meaning: 'elle 配 a；nous 配 avons。' },
          { french: 'Elle prépare son sac. / Elle a préparé son sac.', meaning: '第一句是现在时；第二句讲已完成的准备。' },
        ],
        commonMistake: '不要漏掉助动词写成 Elle préparé。过去分词不能独自充当这里的谓语。',
      },
      {
        title: '记住具体动词的助动词', sentenceIds: ['w11-s2', 'w11-s3', 'w11-s6'],
        explanation: 'prendre、visiter 在这些句子中使用 avoir；arriver、rentrer 在这里使用 être。使用 être 的 arrivé、rentré 与主语 Léa 配合，写成 arrivée、rentrée。',
        contrast: [
          { french: 'Elle a pris le train. / Elle est arrivée.', meaning: '乘火车也涉及移动，但 prendre 使用 avoir。' },
          { french: 'Paul est arrivé. / Léa est arrivée.', meaning: 'arrivé 按主语作阳性或阴性配合。' },
        ],
        commonMistake: '不要套用“所有移动动词都用 être”；助动词应和具体动词及其用法一起记。',
      },
      {
        title: '过去分词与时间顺序一起回忆', sentenceIds: ['w11-s4', 'w11-s5'],
        explanation: 'visiter → visité、acheter → acheté、manger → mangé 是常见 -er 形式；prendre → pris 需要单独记。puis 和 le soir 帮助读者复述先后顺序。',
        contrast: [
          { french: 'Elles ont visité le centre. / Elles ont pris le train.', meaning: '同样用 avoir，过去分词的构成却不同。' },
          { french: 'Elle a acheté du pain, puis elle a mangé.', meaning: '先买面包，再吃；连接词说明顺序。' },
        ],
        commonMistake: '不要写 prendu。这里 avoir 后的直接宾语在动词后，visité 不因 elles 自动加 es。',
      },
    ],
    activities: [
      {
        id: 'w11-observe-arrival', kind: 'observe', prompt: 'Léa 几点到达 Bordeaux 的车站？', sentenceIds: ['w11-s2', 'w11-s3'],
        options: ['Elle est arrivée à dix heures.', 'Elle est arrivée à huit heures.', 'Le texte ne le dit pas.'],
        answers: ['Elle est arrivée à dix heures.'], explanation: '八点对应出发乘车，十点才是到站时间。arriver 使用 être，arrivée 与 Léa 配合。',
      },
      {
        id: 'w11-transform-visit', kind: 'transform', prompt: '把 Nous visitons le centre. 改为复合过去时，保留主语和宾语。',
        sentenceIds: ['w11-s4'], answers: ['Nous avons visité le centre.'],
        explanation: 'nous 对应 avons，visiter 的过去分词是 visité。这里 centre 在动词后，过去分词不与 nous 配合。',
      },
    ],
    transfer: {
      prompt: '按准备、出发、抵达的顺序构思一次旅行，再到本课写作完成 120–140 词 Le début de mon voyage。也可以明确写一段虚构经历。',
      checks: ['每个复合过去时都有助动词和过去分词。', 'arriver 等 être 用法与主语配合。', '时间词让读者能复述事件先后。'],
      speaking: {
        prompt: '离开范文，用法语讲 30–45 秒：一次真实或虚构的出行。说清出发、途中和抵达。',
        checks: ['用 puis、ensuite 等词让顺序清楚。', '回想每个复合过去时的助动词；使用 être 时注意配合。'],
      },
    },
  },
  {
    unitId: 'grammar-week-21', weekId: 21, title: '让背景承托事件',
    attribution: 'Parcours 原创教学短段',
    observation: '把叙事背景与推动故事的事件分开观察。',
    sentences: [
      { id: 'w21-s1', french: 'Hier, il pleuvait et j’attendais le bus devant le cinéma.' },
      { id: 'w21-s2', french: 'Les gens parlaient à voix basse.' },
      { id: 'w21-s3', french: 'Soudain, une femme a crié : « Mon sac ! »' },
      { id: 'w21-s4', french: 'Un jeune homme a couru vers elle et lui a rendu son sac.' },
      { id: 'w21-s5', french: 'Pendant ce temps, le bus est arrivé.' },
      { id: 'w21-s6', french: 'Je suis monté et j’ai raconté la scène à un ami.' },
    ],
    explanations: [
      {
        title: '未完成过去时：从场景内部看背景', sentenceIds: ['w21-s1', 'w21-s2'],
        explanation: 'pleuvait、attendais、parlaient 呈现当时正在持续的情况。作者先把读者放进场景，再讲发生了什么。',
        contrast: [
          { french: 'J’attendais le bus.', meaning: '把等待呈现为当时正在持续的背景。' },
          { french: 'J’ai attendu le bus pendant vingt minutes.', meaning: '把二十分钟的等待呈现为一个完整事件。' },
        ],
        commonMistake: '不要用“长动作就用未完成过去时”来判断；同一个等待动作可以因叙述视角不同而改变时态。',
      },
      {
        title: '复合过去时：让故事向前走', sentenceIds: ['w21-s3', 'w21-s4', 'w21-s5'],
        explanation: 'a crié、a couru、a rendu、est arrivé 依次引出事件。soudain 标出突入；pendant ce temps 表示另一件事在这期间发生。',
        contrast: [
          { french: 'J’attendais quand le bus est arrivé.', meaning: '等待是背景，到达是叙述中新发生的事件；这句话不必然表示等待立即结束。' },
          { french: 'Elle est sortie. / Elle a sorti son sac.', meaning: 'sortir 不带直接宾语时用 être；带 son sac 时用 avoir。' },
        ],
        commonMistake: '不是看到过去时间词就把所有动词改为同一种时态；先决定背景与推进事件。',
      },
      {
        title: '保留叙述视角与配合', sentenceIds: ['w21-s6'],
        explanation: '改写自己的经历时，先确定叙述者与时间参照。使用 être 的过去分词需要关注主语配合。',
        contrast: [
          { french: 'Je suis monté. / Je suis montée.', meaning: '按叙述者的配合选择形式；两种都可以用于相应的自述。' },
          { french: 'Nous sommes montés. / Nous sommes montées.', meaning: '复数也需要根据主语作配合。' },
        ],
        commonMistake: '不要把范文中 je 的形式当成所有学习者必须照抄的唯一答案。',
      },
    ],
    activities: [
      {
        id: 'w21-observe-background', kind: 'observe', prompt: '哪一句在本文中呈现叙事背景？', sentenceIds: ['w21-s2', 'w21-s5'],
        options: ['Les gens parlaient à voix basse.', 'Le bus est arrivé.'], answers: ['Les gens parlaient à voix basse.'],
        explanation: 'parlaient 将谈话放在场景背景中；est arrivé 作为新事件推进故事。',
      },
      {
        id: 'w21-transform-event', kind: 'transform', prompt: '将等待写成正在持续的背景，到达写成发生的事件。只填两个空格中的词组，按顺序用 / 分隔：J’___ le bus quand il ___.（attendre / arriver）',
        sentenceIds: ['w21-s1', 'w21-s5'], answers: answerForms(['attendais / est arrivé']),
        explanation: '完整句是 J’attendais le bus quand il est arrivé. attendais 作等待的背景，est arrivé 叙述到达事件。j’ 已在题干中，空格只填 attendais；元音前不能写 Je attendais。',
      },
    ],
    transfer: {
      prompt: '先构思两句背景和三件推进事件，再进入本课写作，写成 180–210 词的经历叙事 Le jour où tout a changé。',
      checks: ['每种过去时都有叙述上的作用。', '至少一个连接词说明事件之间的时间关系。', '回看助动词与过去分词配合，再说明自己的修改理由。'],
      speaking: {
        prompt: '离开范文，用法语讲 45–60 秒：一次真实或虚构的小意外。先交代当时的情况，再按顺序讲两三件事和结尾。',
        checks: ['背景用未完成过去时，推进事件用复合过去时。', '加入一个时间连接词；需要时检查 monté / montée 等配合。'],
      },
    },
  },
  {
    unitId: 'grammar-week-37', weekId: 37, title: '提出立场，也处理限制',
    attribution: 'Parcours 原创教学短段 · 虚构情境，不是现实调查数据',
    observation: '观察作者认同什么、保留什么，以及建议如何回应限制。',
    sentences: [
      { id: 'w37-s1', french: 'Notre quartier souhaite réduire la circulation automobile.' },
      { id: 'w37-s2', french: 'Je partage cet objectif, car les rues seraient plus calmes.' },
      { id: 'w37-s3', french: 'Certes, fermer le centre aux voitures limiterait la pollution locale ; toutefois, certains habitants dépendent encore de leur véhicule pour aller travailler.' },
      { id: 'w37-s4', french: 'Les transports publics restent peu fréquents le soir.' },
      { id: 'w37-s5', french: 'Par conséquent, une interdiction immédiate risquerait de pénaliser ces personnes.' },
      { id: 'w37-s6', french: 'Il serait donc préférable de renforcer d’abord les bus, puis de tester une zone piétonne le week-end.' },
      { id: 'w37-s7', french: 'Cette expérimentation permettrait de comparer les effets avant de prendre une décision définitive.' },
    ],
    explanations: [
      {
        title: '认同目标，不等于同意所有做法', sentenceIds: ['w37-s2', 'w37-s3'],
        explanation: 'Je partage cet objectif 明确认同的对象。Certes 先承认收益，toutefois 再引出具体限制。',
        contrast: [
          { french: 'Je partage votre objectif, mais pas votre méthode. / Je souscris à votre proposition.', meaning: '区分共同目标与对方法的保留。正式表达 souscrire à 表示赞同，后接所赞同的提议，注意保留介词 à。' },
          { french: 'Certes, la mesure serait utile ; toutefois, son coût reste élevé.', meaning: '让步与限制成对出现，不能只堆两个连接词。' },
        ],
        commonMistake: '提出限制不等于全盘反对；读题时要说明作者反对的是哪一种实施方式。',
      },
      {
        title: '因果连接词要对应实际推理', sentenceIds: ['w37-s4', 'w37-s5'],
        explanation: '公交不足是前提，立即禁车可能惩罚依赖汽车的人是推导出的风险。par conséquent 连接的是这两个具体命题。',
        contrast: [
          { french: 'Les bus sont rares ; par conséquent, certains habitants prennent la voiture.', meaning: '先原因，后结果。' },
          { french: 'Certains habitants prennent la voiture parce que les bus sont rares.', meaning: '先结果，后说明原因。' },
        ],
        commonMistake: '不要只靠出现 donc 或 par conséquent 就判定论证成立；前后命题必须存在可解释的因果关系。',
      },
      {
        title: '建议要可执行，预期不能冒充已证实的事实', sentenceIds: ['w37-s6', 'w37-s7'],
        explanation: 'serait、risquerait、permettrait 表达预计或可能的效果。先增公交、再试行、然后比较效果，使建议可以执行和检验。',
        contrast: [
          { french: 'Cette mesure permettrait de réduire le trafic.', meaning: '预期可能带来的效果。' },
          { french: 'Cette mesure a réduit le trafic.', meaning: '宣称已经发生的结果，需要相应依据。' },
        ],
        commonMistake: '本文没有调查数据，不能把虚构论证情境改写成“实验已经证明”。',
      },
    ],
    activities: [
      {
        id: 'w37-observe-reservation', kind: 'observe', prompt: '作者为什么对立即禁车持保留意见？', sentenceIds: ['w37-s3', 'w37-s4', 'w37-s5'],
        options: ['Certains habitants dépendent de leur voiture et les bus sont peu fréquents le soir.', 'La pollution locale a déjà disparu.', 'L’auteur refuse de réduire la circulation.'],
        answers: ['Certains habitants dépendent de leur voiture et les bus sont peu fréquents le soir.'],
        explanation: '原文同时说明出行依赖与夜间公交不足；这两个限制支持“不要立即全面禁车”的保留意见。',
      },
      {
        id: 'w37-transform-concession', kind: 'transform', prompt: '用 Certes… toutefois… 合并，保留原词和两句顺序：La mesure réduirait la pollution. Elle pourrait pénaliser certains habitants.',
        sentenceIds: ['w37-s3', 'w37-s5'],
        answers: ['Certes, la mesure réduirait la pollution ; toutefois, elle pourrait pénaliser certains habitants.', 'Certes, la mesure réduirait la pollution ; elle pourrait toutefois pénaliser certains habitants.'],
        explanation: 'Certes 承认收益。toutefois 可在第二句句首，也可在 pourrait 后；两种位置等义。',
      },
    ],
    transfer: {
      prompt: '到本课写作中分别写一个支持段和一个保留段，共 80–120 词；每段包含观点、理由与例子。建议应回应已指出的限制。',
      checks: ['认同或反对的对象明确。', '理由有来源，或明确标为假设。', '建议回应已指出的限制，而不只是环保口号。'],
      speaking: {
        prompt: '用法语讲 60–90 秒：你是否赞成在街区限制汽车？先表态，再讲一项好处、一项实际限制和你的建议。',
        checks: ['用 certes… toutefois… 说清让步与保留。', '建议回应刚才提出的限制。'],
      },
    },
  },
]

/* Additional authored cores are assembled below; only metadata for writing is shared. */
export function lessonContentFor(unitId: string) {
  return LESSON_CONTENT.find((lesson) => lesson.unitId === unitId)
}

interface AuthoredCore {
  week: number
  title: string
  sentences: string[]
  explanation: string
  meanings: [string, string]
  contrastFrench?: [string, string]
  mistake: string
  observation: [prompt: string, answer: string, distractor: string, reason: string]
  transformation: [prompt: string, answer: string, reason: string]
  alternateAnswers?: string[]
  additionalExplanations?: LessonExplanation[]
}

const AUTHORED_CORES: AuthoredCore[] = [
  {
    week: 4, title: '把同一个问题换一种问法',
    sentences: ['Tu habites à Nantes ?', 'Est-ce que tu habites à Nantes ?', 'Non, je n’habite pas à Nantes. Moi, j’habite à Tours.'],
    explanation: '口语可以保留主语—动词语序，用语调提问；est-ce que 放在陈述句前。书面倒装可写 Habites-tu à Nantes ?。否定把动词夹在 ne…pas 中，元音前 ne 变 n’。Moi 用来突出“至于我”，不替代后面的主语 je。',
    meanings: ['保留陈述语序的问句。', '同一个居住地问题，加 est-ce que。'],
    mistake: '不要写 Est-ce que habites-tu…：这会把两套提问结构混在一起。',
    observation: ['回答者住在哪里？', 'À Tours.', 'À Nantes.', '否定句排除 Nantes；最后一句给出 Tours。'],
    transformation: ['把 Tu parles français. 改为 est-ce que 问句，保留其他词。', 'Est-ce que tu parles français ?', '保留 tu parles 的顺序，只在句前加 est-ce que。'],
  },
  {
    week: 5, title: '从家人写到一天的开始',
    sentences: ['Ma sœur est infirmière ; elle est très patiente.', 'Mon frère et moi, nous nous levons à sept heures.', 'Nous prenons le petit-déjeuner, puis nous partons.'],
    explanation: 'ma/mon 配合被拥有的名词，不取决于拥有者的性别。patiente 与 sœur 配合。nous nous levons 中第一个 nous 是主语，第二个是反身代词；prendre 在 nous 后变 prenons。',
    meanings: ['ma 配 sœur，patiente 描写姐姐或妹妹。', '两个人是 nous，反身代词也用 nous。'],
    mistake: '不要把“我的”固定记作 mon；ma sœur 由 sœur 的阴性决定。也不能漏掉 Nous nous levons 中第二个 nous。',
    observation: ['文中的两人几点起床？', 'À sept heures.', 'À huit heures.', 'nous nous levons 的时间状语是 à sept heures。'],
    transformation: ['把 Je me lève à sept heures. 改为 Nous 开头。', 'Nous nous levons à sept heures.', '主语、反身代词和动词都要变化：nous / nous / levons。'],
  },
  {
    week: 6, title: '说清出发点和目的地',
    sentences: ['Je viens de Lyon et je vais à Paris.', 'À Paris, il y a une librairie près de la gare.', 'Pour y aller, prenez la première rue à droite.'],
    explanation: '城市通常用 à 表示所在或前往，用 de 表示来自。国家常按性别和词形选择 en France、au Canada、aux États-Unis。il y a 引入一个地点中存在的事物，près de 则说明相对位置。',
    meanings: ['de Lyon 是来源，à Paris 是方向。', '先引入书店，再用 près de la gare 定位。'],
    mistake: '不要把国家介词直接套到城市：应写 à Paris，不是 en Paris。près de la gare 也不表示“在车站里面”。',
    observation: ['书店相对车站在哪里？', 'Près de la gare.', 'Dans la gare.', 'près de 是靠近；文本没有说书店在车站内部。'],
    transformation: ['补全两个介词，按顺序用 / 分隔：Je viens ___ Lyon et je vais ___ Paris.', 'de / à', 'venir de 表示来自，aller à 加城市表示前往。'],
    additionalExplanations: [{"title": "听懂这一条指路", "sentenceIds": ["w6-s3"], "explanation": "Pour y aller = pour aller à cette librairie，y 指上一句的书店。prenez 在这里是向听者发出的指路指令；prenez la première rue à droite 表示走右边第一条街。", "contrast": [{"french": "pour y aller", "meaning": "为了去刚才提到的书店。"}, {"french": "prenez la première rue à droite", "meaning": "走右边第一条街；prenez 是指令。"}], "commonMistake": "不要把 y 当成新地名；它需要从上一句找回所指的书店。命令式和 y 的完整用法会在后课继续学习。"}],
  },
  {
    week: 7, title: '把购物数量变成可执行指令',
    sentences: ['Pour la soupe, achetez des tomates et un kilo de pommes de terre.', 'Ajoutez de l’eau, mais ne mettez pas de crème.', 'Mélangez doucement.'],
    explanation: 'de l’eau 表示不定量的水；un kilo de 后名词前用 de。否定一般把不定冠词或部分冠词变成 de，因此这里是 pas de crème。achetez、ajoutez、mélangez 是省去主语 vous 的命令式。',
    meanings: ['指定土豆的重量，数量后用 de。', '水是不定量；奶油被否定排除。'],
    mistake: '不要写 un kilo des pommes de terre 来表示普通的一公斤土豆；也不要把否定后的 de 漏掉。',
    observation: ["这份汤的指令要求不加什么？", "Il ne faut pas ajouter de crème.", "Il ne faut pas ajouter d’eau.", "ne mettez pas de crème 明确禁止加入奶油；水则需要加入。de 属于这里的否定动词结构。"],
    transformation: ['把 Je mets de la crème. 改为 ne…pas 否定句。', 'Je ne mets pas de crème.', '动词放在 ne…pas 之间，de la 在这一否定结构中变为 de。'],
  },
  {
    week: 8, title: '从一个物品走进房间',
    sentences: ['Cette petite lampe est sur mon bureau.', 'C’est un objet ancien, mais il est pratique.', 'Derrière le bureau, il y a une grande fenêtre.'],
    explanation: 'cette 与阴性 lampe 配合；ce 用于一般阳性名词，cet 用于元音或哑音 h 开头的阳性名词。c’est 引入名词组 un objet，il est 接 pratique 评价已提到的物品。petite、grande 在这些常用组合中放在名词前。',
    meanings: ['cette 指示这盏灯，sur 定位在桌面。', '先说明是什么，再评价它是否实用。'],
    mistake: '不要写 Ce lampe；lampe 是阴性。也不能因为中文“它是”相同，就把 C’est un objet 和 Il est pratique 的结构随意交换。',
    observation: ['窗户在哪里？', 'Derrière le bureau.', 'Sur le bureau.', 'sur le bureau 指灯的位置，derrière le bureau 才指窗户。'],
    transformation: ['用指示形容词替换 La，保留其他词：La lampe est pratique.', 'Cette lampe est pratique.', 'lampe 是阴性单数，因此用 cette。'],
  },
  {
    week: 9, title: '邀请里区分刚发生和即将发生',
    sentences: ['Je viens de terminer mon travail.', 'Samedi, je vais marcher au parc ; tu veux venir ?', 'Tu peux venir à dix heures, mais tu dois prendre de l’eau.'],
    explanation: 'venir de + 不定式讲刚发生的事；aller + 不定式讲计划中的近期行动。veux 表愿望，peux 表能力或可行性，dois 表义务。邀请里的时间与要求要分别说清。',
    meanings: ['viens de terminer 表示刚完成。', 'vais marcher 表示接下来计划做的活动。'],
    mistake: 'Je viens de marcher 和 Je vais marcher 的时间方向相反；不要只看到两个动词就把它们当成同一种将来表达。',
    observation: ['哪件事已经刚刚完成？', 'Le travail.', 'La promenade au parc.', 'terminer 使用最近过去时，marcher 则是周六的计划。'],
    transformation: ['用最近将来时改写 Je marche au parc.，保留主语和地点。', 'Je vais marcher au parc.', '把 aller 变为 vais，主要动作 marcher 保留不定式。'],
  },
  {
    week: 10, title: '用时间词把周末串起来',
    sentences: ['Samedi, j’ai regardé un film avec mon frère.', 'Je l’ai aimé, puis nous avons préparé le dîner.', 'Dimanche, nous sommes allés au marché.'],
    explanation: '复合过去时由助动词和过去分词组成。l’ 指回阳性单数 un film，放在 ai 前；puis 说明后续活动。aller 在这里用 être，allés 与男性或混合的 nous 配合。',
    meanings: ['Samedi 定位第一件已完成的事。', 'l’ 避免重复 film，puis 推进顺序。'],
    mistake: '不要把代词放到助动词后写 Je ai l’ aimé；应写 Je l’ai aimé。全女性的 nous 则写 sommes allées。',
    observation: ['l’ 指代什么？', 'Le film.', 'Le dîner.', 'l’ 出现时指回上一句的 film，dîner 尚未引入。'],
    transformation: ['把 J’ai aimé ce film. 中的 ce film 换成直接宾语代词。', 'Je l’ai aimé.', 'ce film 用 le 代替，元音前缩合成 l’，置于助动词 ai 前。'],
  },
  {
    week: 12, title: '移动和起床都要照顾主语',
    sentences: ['Lina et Zoé se sont levées tôt.', 'Elles sont parties à pied, puis elles sont arrivées à l’hôtel.', 'Elles se sont lavé les mains avant le repas.'],
    explanation: 'se lever 在此用 être，levées 与两位女性配合；parties、arrivées 也体现阴性复数。se laver les mains 的直接宾语是后置的 les mains，se 是间接宾语，因此 lavé 不在这里加 es。',
    meanings: ['起床的动作回到主语，levées 与 elles 配合。', '两次移动都使用 être，并保留阴性复数形式。'],
    mistake: '不能把“所有代词式动词都和主语配合”当成规则；Elles se sont lavé les mains 就是反例。',
    observation: ['为什么第三句的 lavé 没有 es？', 'Le COD les mains est placé après le verbe.', 'Le sujet est masculin.', '直接宾语 les mains 在动词后；主语仍是两位女性。'],
    transformation: ['把 Il est arrivé tôt. 改为 Elles 开头。', 'Elles sont arrivées tôt.', '助动词 est 变 sont，过去分词 arrivé 变 arrivées。'],
  },
  {
    week: 13, title: '让一次意外打断童年习惯',
    sentences: ['Quand j’étais enfant, je jouais souvent dans la cour.', 'Un jour, un ballon a cassé une fenêtre.', 'Nous avons appelé le voisin.'],
    explanation: 'étais 与 jouais 建立童年状态和重复习惯；un jour 引出特定一次事件，a cassé 和 avons appelé 推动当天的进程。时态取决于叙述功能，而不是事情距今多久。',
    meanings: ['souvent 与未完成过去时描绘习惯。', 'un jour 缩小到某一天的一次事件。'],
    mistake: '不要因为“童年是很久以前”就一律用未完成过去时；打破窗户这次事件仍可用复合过去时。',
    observation: ['哪一项是重复的童年习惯？', 'Jouer dans la cour.', 'Casser une fenêtre.', 'souvent 明确是经常玩；窗户被打破发生于 un jour。'],
    transformation: ['按童年习惯改写 Je joue souvent dans la cour.，用未完成过去时。', 'Je jouais souvent dans la cour.', 'jouer 的 nous 现在时词干 jou- 加 -ais。'],
  },
  {
    week: 14, title: '把安排与愿景分开说明',
    sentences: ['Demain, je vais visiter un appartement : le rendez-vous est fixé.', 'Dans cinq ans, j’habiterai peut-être dans cette ville.', 'Je serai plus près de ma famille.'],
    explanation: 'vais visiter 把参观连到已安排的现在；habiterai 和 serai 用简单将来时展开预测。两种将来表达的差别不只在日期远近：简单将来时也可以讲明天，最近将来时强调与当前计划的联系。',
    meanings: ['已约定的参观看房计划。', 'peut-être 标出五年愿景仍不确定。'],
    mistake: '不要把 être 的将来时写成 êtrerai；其词干是 ser-，如 je serai。',
    observation: ['哪一项已经约定？', 'La visite de l’appartement.', 'Le déménagement dans cinq ans.', 'le rendez-vous est fixé 只确认看房约定，并未确认五年后搬家。'],
    transformation: ['把 Je suis près de ma famille. 改为简单将来时。', 'Je serai près de ma famille.', 'être 使用不规则词干 ser-，je 的词尾为 -ai。'],
  },
  {
    week: 15, title: '投诉里让物品与收件人各就其位',
    sentences: ['J’ai acheté une lampe, mais elle ne fonctionne pas.', 'Je l’ai rapportée au magasin et j’ai parlé au vendeur.', 'Je lui ai demandé un remboursement.'],
    explanation: 'l’ 指代直接宾语 lampe；它前置于 ai，rapportée 因而与阴性单数 lampe 配合。demander quelque chose à quelqu’un 中，vendeur 是 à 引出的间接宾语，用 lui。',
    meanings: ['先引入有故障的物品。', 'l’ 指 lampe，rapportée 的 e 体现前置 COD 配合。'],
    mistake: 'lui 不因收件人是男性或女性而改变；它不是这里的物品代词。不要用 lui 替换 rapporter la lampe 的 la lampe。',
    observation: ['第三句的 lui 指谁？', 'Le vendeur.', 'La lampe.', 'demander un remboursement à quelqu’un 的间接宾语是 vendeur。'],
    transformation: ['用间接宾语代词替换 au vendeur：Je parle au vendeur.', 'Je lui parle.', 'parler à quelqu’un 的人称间接宾语用 lui，放在变位动词前。'],
  },
  {
    week: 16, title: '数量留下来，名词可以省去',
    sentences: ['Tu achètes des pommes ? Oui, j’en achète trois.', 'Tu vas au marché ? Oui, j’y vais le samedi.', 'Je n’y vais pas le dimanche.'],
    explanation: 'en 可以替代这里的 des pommes，但确定数量 trois 要留下。y 替代地点 au marché。两者通常放在变位动词前，否定句仍让 ne…pas 包围代词与动词组成的核心。',
    meanings: ['en 指苹果，trois 保留买几个。', 'y 指已出现的市场。'],
    mistake: '不能把 J’en achète trois 缩成 J’en achète 后还声称保留了三个的数量信息。',
    observation: ['说话者什么时候去市场？', 'Le samedi.', 'Le dimanche.', '第二句给出周六，第三句明确排除周日。'],
    transformation: ['把 Je vais au marché. 的地点用 y 代替。', 'J’y vais.', 'y 放在 vais 前，je 在元音前变成 j’。'],
  },
  {
    week: 17, title: '用关系从句认出同一个人和地方',
    sentences: ['Voici la voisine qui travaille à la bibliothèque.', 'Le livre que je lis vient de cette bibliothèque.', 'C’est un lieu où je me sens bien.'],
    explanation: 'qui 在从句里做 travaille 的主语；que 做 lis 的直接宾语，主语是 je。où 指回地点 un lieu。选择关系词要看它在从句中的作用，不能只看先行词是人还是物。',
    meanings: ['voisine 同时也是 travaille 的主语。', 'je 做主语，livre 是阅读的对象。'],
    mistake: '人也可以接 que，例如 la voisine que je connais；不要记成“人用 qui，物用 que”。',
    observation: ["根据第二句，谁在读书？", "La personne qui parle lit le livre.", "La voisine lit le livre.", "je 指当前说话者；邻居在上一句被介绍，但未被说成读书的人。"],
    transformation: ['用 qui 合并，避免重复：Voici un ami. Cet ami travaille ici.', 'Voici un ami qui travaille ici.', '从句缺主语，qui 指回 un ami 并承担主语作用。'],
  },
  {
    week: 18, title: '让比较使用同一把尺子',
    sentences: ["Le vélo bleu est moins cher que le vélo rouge.", "Il est aussi léger que le vélo rouge, mais il roule moins rapidement que celui-ci.", "Pour mon trajet, le vélo rouge est le meilleur choix."],
    explanation: '比较同一个维度时用 plus/aussi/moins + 形容词或副词 + que。aussi léger que 明确比较重量相等；celui-ci 指红车。bon 的比较级是 meilleur；bien 的比较级是 mieux，不能互换。rapidement 修饰 roule。',
    meanings: ['比较价格，不是在比较速度。', '重量相同，速度却有差别。'],
    mistake: 'le plus bon 不是这里 bon 的最高级；应写 le meilleur。Il roule mieux 中 mieux 修饰动作，不能改成 meilleur。',
    observation: ['哪辆自行车更便宜？', 'Le vélo bleu.', 'Le vélo rouge.', 'moins cher 将蓝车置于较低价格的一方。'],
    transformation: ['用比较级合并，明确蓝车比红车便宜：Le vélo bleu est cher.（moins / le vélo rouge）', 'Le vélo bleu est moins cher que le vélo rouge.', 'moins cher que 同时标明比较维度与比较对象。'],
  },
  {
    week: 19, title: '分清不再、从未和只有',
    sentences: ["Je ne consulte plus mon téléphone pendant les repas.", "Je ne regarde les réseaux sociaux que le soir.", "Ne me téléphonez pas après vingt-deux heures.", "Avant, je consultais ce compte ; maintenant, je ne le consulte plus.", "Je n’ai jamais consulté cet autre compte.", "Je ne publie rien pendant les repas.", "Personne ne m’appelle pendant les repas."],
    explanation: 'ne…plus 表示从以前会做到现在不再做；ne…que 限定“只在晚上”，不是完全否定。否定命令式的宾语代词在动词前；肯定命令式则是 Téléphonez-moi。',
    meanings: ['用餐时看手机这一习惯已经停止。', '看社交媒体仍会发生，时间被限定。'],
    mistake: 'ne…que 不等于 ne…jamais；只在晚上看与从不看是不同事实。',
    observation: ["已知以前常看这个账户，现在已停止。哪句保留这个意思？", "Je ne consulte plus ce compte.", "Je n’ai jamais consulté ce compte.", "plus 表示过去做过而现在停止；jamais 表示没有过该经历，不能保留题目给出的过去事实。"],
    transformation: ["用 ne…pas 把 Téléphonez-moi. 改为否定命令式。", "Ne me téléphonez pas.", "ne…pas 表示此处要求的否定；me 移回动词前。jamais 或 plus 会改变否定意义。"],
    additionalExplanations: [{"title": "不再与从未：过去是否做过", "sentenceIds": ["w19-s4", "w19-s5"], "explanation": "ne…plus 表示过去会做、现在停止；ne…jamais 表示从来没有。Avant…maintenant… 给出前后变化，不能用 jamais 抹掉曾经做过的事实。", "contrast": [{"french": "Je ne consulte plus ce compte.", "meaning": "以前看，现在不再看。"}, {"french": "Je n’ai jamais consulté ce compte.", "meaning": "没有看过这个账户。"}], "commonMistake": "不要把“不再看”写成“从来没看过”；它们对过去经历作了不同陈述。"}, {"title": "什么都不发，与没有人来电", "sentenceIds": ["w19-s6", "w19-s7"], "explanation": "Je ne publie rien 中 rien 是动词的直接宾语；Personne ne m’appelle 中 personne 是主语。标准书面语仍保留 ne，不再额外加 pas。", "contrast": [{"french": "Je ne publie rien.", "meaning": "我什么都不发布；rien 是宾语。"}, {"french": "Personne ne m’appelle.", "meaning": "没有人给我打电话；personne 是主语。"}], "commonMistake": "不要写 Personne ne m’appelle pas 来表达这里的“没人来电”；原句已经由 personne…ne 完成否定。"}],
  },
  {
    week: 20, title: '把建议写得礼貌且有结果',
    sentences: ['Vous pourriez ouvrir la bibliothèque plus tôt.', 'Si elle ouvre à huit heures, les étudiants pourront y travailler avant les cours.', 'La responsable dit qu’elle étudiera cette proposition.'],
    explanation: 'pourriez 用条件式降低请求的强硬程度。si + 现在时提出可能条件，结果可以用将来时 pourront。现在时 dit 引出的转述不强制把将来时改成条件式。',
    meanings: ['条件式提出礼貌建议。', 'si 后用现在时，结果用将来时。'],
    mistake: '不要把将来时放进这个 si 条件从句写 Si elle ouvrira；这里应为 Si elle ouvre。',
    observation: ['建议希望图书馆几点开放？', 'À huit heures.', 'Après les cours.', '结果是在课前学习，因此条件具体设为八点开放。'],
    transformation: ['将 Vous pouvez ouvrir plus tôt. 的 pouvoir 改为礼貌条件式，保留其余词。', 'Vous pourriez ouvrir plus tôt.', 'pouvoir 的条件式词干 pourr- 加 vous 词尾 -iez。'],
  },
  {
    week: 22, title: '先给结果，再回到更早的原因',
    sentences: ['Quand je suis arrivé, le train était déjà parti.', 'J’avais oublié de vérifier l’horaire.', 'J’ai donc attendu le suivant.'],
    explanation: 'était parti 和 avais oublié 都早于“我到达”这一过去参照点。愈过去时用助动词的未完成过去时 + 过去分词；助动词仍按主要动词的用法选择。',
    meanings: ['火车出发早于到站。', '忘记核对时刻表又解释了迟到的原因。'],
    mistake: '愈过去时不是“特别遥远的过去”；即使只早五分钟，只要需要明确早于另一过去事件，就可以使用。',
    observation: ['哪个事件先发生？', 'Le départ du train.', 'Mon arrivée à la gare.', 'déjà 与 était parti 一起标出到达之前已发生的离站。'],
    transformation: ['把 J’ai oublié l’horaire. 改为愈过去时。', 'J’avais oublié l’horaire.', 'avoir 从 ai 变 avais，oublié 保持过去分词。'],
  },
  {
    week: 23, title: '配合之前，先找直接宾语',
    sentences: ['Les lettres que Nora a écrites sont sur la table.', 'Nora et Inès se sont parlé, puis elles se sont retrouvées.', 'Elles se sont envoyé les documents.'],
    contrastFrench: ["Les lettres que Nora a écrites", "Elles se sont parlé."],
    explanation: 'que 指回阴性复数 lettres，是前置 COD，所以 écrites 配合。se parler 中 parler à quelqu’un 的 se 是 COI，parlé 不配合；se retrouver 的 se 在此是 COD，retrouvées 配合。envoyé 后另有 COD les documents。',
    meanings: ['前置 COD lettres 决定 écrites 的 es。', '同一个 elles 主语不能让 parlé 与 retrouvées 使用相同结尾。'],
    mistake: '不能只看助动词 être 就给所有代词式过去分词加主语词尾；要先检查动词支配关系。',
    observation: ['哪一个形式正确呈现“她们相互交谈”？', 'Elles se sont parlé.', 'Elles se sont parlées.', 'parler à 使 se 成为间接宾语，不产生这里的配合。'],
    transformation: ['将 J’ai lu les lettres. 的 les lettres 换成 les。', 'Je les ai lues.', 'les 前置并指阴性复数 lettres，所以 lu 变 lues。'],
  },
  {
    week: 24, title: '用时间从句交代重叠与先后',
    sentences: ['Pendant que nous préparions la salle, les invités attendaient dehors.', 'Nous avons ouvert les portes après que la pluie a cessé.', 'Nous avions commencé les préparatifs deux heures plus tôt.'],
    explanation: 'pendant que 连接重叠的两段活动。après que 把从句事件视为已经发生，用直陈式；avant que 在标准用法中接虚拟式。depuis 强调从起点延续，pendant 表持续长度，il y a 定位距今多久。',
    meanings: ['准备与等候同时持续。', '雨停先发生，开门在后。'],
    mistake: '不要因为 après que 与 avant que 外形相似就一律接虚拟式；这里 après que la pluie a cessé 使用直陈式。',
    observation: ['开门之前发生了什么？', 'La pluie a cessé.', 'Les préparatifs ont commencé après l’ouverture.', 'après que 明确把雨停放在开门前。'],
    transformation: ['选出表示重叠的连词并写出它：___ nous préparions la salle, les invités attendaient dehors.（pendant que / après que）', 'Pendant que', '两段未完成过去时活动被描述为同时进行，因此用 pendant que。'],
  },
  {
    week: 25, title: '让关系代词接住动词或介词',
    sentences: ['Voici la formation dont j’ai besoin.', 'Le centre dans lequel elle se déroule est près de chez moi.', 'La formatrice avec laquelle je travaille connaît mon projet.'],
    explanation: 'avoir besoin de 的 de 被 dont 接住。dans 与 avec 仍需保留，随后用与先行词配合的 lequel/laquelle。centre 为阳性，formatrice 为阴性；表示人时也常可用 avec qui。',
    meanings: ['dont 对应 avoir besoin de cette formation。', 'dans lequel 指回阳性 centre。'],
    mistake: '不要写 la formation dont j’en ai besoin；dont 已承担 de 的关系，再加 en 会重复。',
    observation: ['dont 接住的是哪个原有结构？', 'Avoir besoin de.', 'Se dérouler dans.', '第一句的谓语 avoir besoin de 需要 de 补语。'],
    transformation: ['用 dont 合并：Voici le cours. J’ai besoin de ce cours.', 'Voici le cours dont j’ai besoin.', 'dont 替代 de ce cours，并保留 j’ai besoin。'],
  },
  {
    week: 26, title: '没有明确名词时，指向整件事',
    sentences: ['Ce qui compte pour moi, c’est l’autonomie.', 'Ce que je refuse, c’est de travailler sans objectif clair.', 'Ce dont j’ai besoin, c’est d’un retour précis.'],
    explanation: 'ce qui 在从句中作主语；ce que 作 refuse 的直接宾语；ce dont 对应 besoin de。这些结构不需要在前面先放一个明确名词，可以把“重要的事”“拒绝的事”提到句首。',
    meanings: ['什么重要：从句缺主语，用 ce qui。', '我拒绝什么：从句已有 je，用 ce que。'],
    mistake: '不要只按中文“什么”选同一个形式；要检查从句中缺的是主语、COD 还是 de 补语。',
    observation: ['说话者需要怎样的反馈？', 'Un retour précis.', 'Une absence d’objectif.', '第三句给出需要的具体内容，第二句反而拒绝目标不明。'],
    transformation: ['补全关系结构：___ me plaît, c’est la liberté.（ce qui / ce que）', 'Ce qui', 'me 是间接宾语，plaît 还缺主语，因此用 ce qui。'],
  },
  {
    week: 27, title: '让两枚代词保持稳定顺序',
    sentences: ['J’ai envoyé les photos au propriétaire.', 'Je les lui ai envoyées hier.', 'Envoyez-les-lui, mais ne les lui envoyez pas deux fois.'],
    explanation: '普通陈述句里，les 在 lui 前，整组放在变位助动词 ai 前；les 指 photos，使 envoyées 配合。肯定命令式把代词移到动词后并用连字符；否定命令式恢复动词前的位置。',
    meanings: ['明确交代物品与接收者。', 'les=photos，lui=propriétaire；前置 photos 触发配合。'],
    mistake: '不要在普通陈述句里写 Je lui les ai envoyées。命令式的附后位置也不能照搬进否定句。',
    observation: ['第二句中的两枚代词依次指什么？', 'Les photos, puis le propriétaire.', 'Le propriétaire, puis les photos.', 'les 是复数直接宾语，lui 是单数间接宾语。'],
    transformation: ["用 ne…pas 把 Envoyez-les-lui. 改为否定命令式。", "Ne les lui envoyez pas.", "ne…pas 表示此题指定的否定；les lui 移回动词前，不再用连字符。"],
  },
  {
    week: 28, title: '摘要里先消除“她”的歧义',
    sentences: ['Maya a interrogé Nora, qui dirige un atelier de réparation.', 'Selon Nora, cet atelier accueille vingt personnes par semaine.', 'La journaliste précise que ce nombre reste une estimation.'],
    explanation: 'qui 紧接 Nora，表明负责人是 Nora。Selon Nora 标明数字来源；第三句用 la journaliste 指回 Maya，比模糊的 elle 更清楚。摘要可以压缩，但不能抹去估计的性质。此处人物与数字均为教学设定。',
    meanings: ['关系从句说明 Nora 的角色。', 'Selon Nora 标出是谁提供人数估计。'],
    mistake: '不能把“负责人估计每周二十人”改成“记者证实每周恰好二十人”；这会提高确定性并改变来源。',
    observation: ['二十人的数字是什么性质？', 'Une estimation attribuée à Nora.', 'Un comptage exact vérifié par Maya.', 'selon 标来源，estimation 限定数字的证据性质。'],
    transformation: ['用 qui 合并：Nora dirige un atelier. Nora répare des vélos. 保留第一句为主句。', 'Nora, qui répare des vélos, dirige un atelier.', '附加的关系从句以 Nora 为主语，不把修理者误接到 atelier。'],
  },
  {
    week: 29, title: '原因不是换一个连接词就相同',
    sentences: ['Comme le pont est fermé, le bus fait un détour.', 'Les riverains se plaignent à cause du bruit.', 'La déviation est si longue que certains voyageurs arrivent en retard.'],
    explanation: 'comme 在句首给出已置于背景的原因；à cause de 通常引入不利原因。si + 形容词 + que 表示程度达到某个结果。grâce à 则常把原因评价为有利；这些词带有不同的信息组织与评价。',
    meanings: ['桥封闭解释公交绕行。', 'à cause du 是 à cause de + le 的缩合。'],
    mistake: '不要把 à cause de 与 grâce à 当成无差别的因果标签；“多亏噪声”会改变原句态度。',
    observation: ['公交为什么绕行？', 'Parce que le pont est fermé.', 'Parce que tous les voyageurs sont en retard.', '封桥是原因，迟到是绕行过长带来的后果。'],
    transformation: ['用 si…que 合并，保留词序：Le détour est long. Certains voyageurs arrivent en retard.', 'Le détour est si long que certains voyageurs arrivent en retard.', 'si 修饰形容词 long，que 引出程度所导致的结果。'],
  },
  {
    week: 30, title: '同一目标，先问谁去行动',
    sentences: ['Nous organisons un atelier pour apprendre à vérifier les images.', 'Nous invitons une journaliste pour que les élèves puissent lui poser des questions.', 'Chaque groupe comparera deux légendes avant de publier son analyse.'],
    explanation: 'pour apprendre 的隐含主语与 organisons 的 nous 一致。pour que 引入另一个主语 les élèves，后面用虚拟式 puissent。项目提案要把抽象目标落实为邀请、提问、比较等行动。',
    meanings: ['同一主语的目的可用 pour + 不定式。', '目的从句改变主语，pour que 后用虚拟式。'],
    mistake: '不要写 pour que les élèves peuvent；目的尚待实现，这个结构要求虚拟式 puissent。',
    observation: ['谁将向记者提问？', 'Les élèves.', 'Les légendes des images.', 'pour que 后的主语是 les élèves，lui 指记者。'],
    transformation: ['补全虚拟式：Nous parlons lentement pour que chacun ___.（comprendre）', 'comprenne', 'pour que 触发虚拟式，comprendre 的第三人称单数是 comprenne。'],
  },
  {
    week: 31, title: '承认优点，再指出未解决的问题',
    sentences: ['Certes, les appels vidéo facilitent les échanges à distance.', 'Toutefois, ils ne remplacent pas toujours une rencontre.', 'Bien que l’outil soit pratique, certaines personnes préfèrent se voir.'],
    explanation: 'certes 承认有效优点，toutefois 限定其适用范围。bien que 接虚拟式 soit；même si 通常接直陈式，例如 Même si l’outil est pratique。让步不是假装反方没有任何理由。',
    meanings: ['先承认远距离交流的真实用途。', 'pas toujours 限定“并非总能替代”，不是“从不能”。'],
    mistake: '不要把 ne…pas toujours 改写成 ne…jamais，这会把有限保留升级为绝对否定。',
    observation: ['作者完全否认视频通话的价值吗？', 'Non, il reconnaît son utilité à distance.', 'Oui, il la juge toujours inutile.', '第一句承认用途，第二句才对替代线下见面作限制。'],
    transformation: ['改用 bien que 开头，保留两部分顺序：L’outil est pratique, mais il reste limité.', 'Bien que l’outil soit pratique, il reste limité.', 'bien que 引导让步，être 从直陈式 est 改为虚拟式 soit。'],
  },
  {
    week: 32, title: '调整信息焦点，保留责任主体',
    sentences: ['La mairie a installé des fontaines dans trois écoles.', 'Des fontaines ont été installées par la mairie dans trois écoles.', 'Cette installation vise à réduire les bouteilles jetables.'],
    explanation: '被动态把 fontaines 移为主语，时态仍是复合过去时：ont été installées。par la mairie 保留施事者。installation 用名词压缩前文动作，但不能因此失去“谁做了什么”。',
    meanings: ['主动句先突出执行者 mairie。', '被动句先突出设施，仍交代执行者。'],
    mistake: '不要把已安装的事实与减少瓶子的目标混成已经实现的结果；vise à 只说明目的。',
    observation: ['文中是否证明一次性瓶子已经减少？', 'Non, la réduction est un objectif.', 'Oui, une baisse a été mesurée.', '第三句用 vise à，没有提供测量结果。'],
    transformation: ['改为被动态，保留施事者：La mairie installe les fontaines.', 'Les fontaines sont installées par la mairie.', '现在时主动变现在时 être + 过去分词，installées 与 fontaines 配合。'],
  },
  {
    week: 33, title: '区分事实判断与愿望要求',
    sentences: ['Je sais que mon voisin dort mal.', 'Je souhaite qu’il puisse se reposer.', 'Il faut que le quartier soit plus calme le soir.'],
    explanation: 'savoir que 在这里陈述所知事实，用直陈式 dort。souhaiter que 表愿望，il faut que 表必要，分别引出虚拟式 puisse、soit。语式选择不等于简单的“真实或不真实”，还取决于主句如何呈现从句。',
    meanings: ['所知情况用直陈式呈现。', '希望实现的休息使用虚拟式 puisse。'],
    mistake: '不要因为主句是现在时就把所有从句写成直陈式；Il faut que… 的要求语义仍需虚拟式。',
    observation: ['哪一句表达必要性？', 'Il faut que le quartier soit plus calme.', 'Je sais que mon voisin dort mal.', 'il faut 明确提出要求；je sais 说明认知。'],
    transformation: ['补全：Il faut que nous ___ plus attentifs.（être）', 'soyons', 'être 的虚拟式 nous 形式为 soyons。'],
  },
  {
    week: 34, title: '把可行、理想与后悔分开',
    sentences: ['Si la ville ajoute un bus, le trajet sera plus simple.', 'Si j’étais maire, je créerais une ligne de nuit.', 'Si nous avions été consultés, nous aurions proposé un autre arrêt.'],
    explanation: 'si + 现在时 / 将来时讲开放的可能；si + 未完成过去时 / 条件式现在时讲当前假设；si + 愈过去时 / 条件式过去时讲过去未实现的条件及结果。',
    meanings: ['尚可能发生的方案。', '假设自己是市长，不是在报告现实职位。'],
    mistake: '这三类条件从句的 si 后不用条件式；不要写 Si j’aurais été consulté。',
    observation: ['哪一句说明过去没有获得咨询机会？', 'Si nous avions été consultés…', 'Si la ville ajoute un bus…', '过去反事实结构回看一个未实现的咨询条件。'],
    transformation: ['补全当前假设的结果：Si j’avais le temps, je ___ au débat.（participer）', 'participerais', 'si + imparfait 对应这里的条件式现在时 participerais。'],
  },
  {
    week: 35, title: '转述时保留声音的主人',
    sentences: ['La critique affirme que le film évite une fin facile.', 'En comparant les deux dernières scènes, elle montre le changement du personnage.', 'C’est ce contraste qui retient mon attention.'],
    explanation: 'affirme que 将观点归于评论者。en comparant 的隐含主语与 elle 一致，不是电影在比较场景。c’est…qui 把主语成分 ce contraste 突出，形成自己的评论入口。',
    meanings: ['评论者的判断通过 affirme 标来源。', '比较动作与展示动作由同一个 elle 执行。'],
    mistake: '不要让分词结构悬空，例如 En comparant les scènes, le film est intéressant 会让 film 看起来成了比较者。',
    observation: ['谁在比较最后两场戏？', 'La critique.', 'Le personnage.', '主句 elle 指评论者，也控制 en comparant 的动作主体。'],
    transformation: ['用 C’est…qui 强调主语：Ce contraste retient mon attention.', 'C’est ce contraste qui retient mon attention.', '被强调的是主语，因此后接 qui 而不是 que。'],
  },
  {
    week: 36, title: '让作品细节真正支撑论点',
    sentences: ['Dans ce récit inventé, une voisine change d’avis après avoir écouté un enfant.', 'Cette scène suggère que l’écoute peut déplacer un jugement.', 'Même si une fiction ne prouve rien à elle seule, elle peut ouvrir une question.'],
    explanation: '先交代可观察的故事细节，再用 suggère 提出解释，最后承认单一虚构作品的证据限制。même si + 直陈式引出让步；peut 表可能作用，不是普遍必然结论。',
    meanings: ['明确这是虚构教学故事中的事件。', '从具体场景推到有保留的解释。'],
    mistake: '不能从一个人物改变态度推出“艺术一定改变所有人”；论证强度必须与例证的范围相称。',
    observation: ['作者如何限定作品的证明力？', 'Une fiction ne prouve rien à elle seule.', 'Toute fiction transforme nécessairement chacun.', '让步句否认单一虚构作品足以证明普遍结论。'],
    transformation: ['用 même si 合并，保留顺序：La scène est simple. Elle pose une question importante.', 'Même si la scène est simple, elle pose une question importante.', 'même si 表让步，后面这里保留直陈式 est。'],
  },
  {
    week: 38, title: '给社区一项可以试行的倡议',
    sentences: ['Nous proposons de réserver une rue aux piétons le dimanche.', 'Certains commerçants craignent une baisse de fréquentation ; cette inquiétude mérite d’être examinée.', 'Un essai de quatre semaines permettrait de comparer la fréquentation avant toute décision durable.'],
    contrastFrench: ["réserver une rue aux piétons le dimanche", "Certains commerçants craignent une baisse de fréquentation."],
    explanation: '面向社区的倡议先明确行动范围，再公平呈现反方顾虑，最后给出回应顾虑的验证办法。permettrait 用条件式表示试行的预期用途，不把尚未开展的试验写成事实。',
    meanings: ['行动限定为一条街和周日，不是全城永久禁行。', '顾虑归于部分商户，并未当成已经测得的损失。'],
    mistake: '不要用“他们只关心生意”替代商户的具体顾虑；可反驳的论点应是客流影响，而不是对人的评价。',
    observation: ['试行想检验哪一项顾虑？', 'Une éventuelle baisse de fréquentation.', 'La difficulté à financer le transport public.', '比较客流回应第二句的担忧；文本没有证明店铺消失。'],
    transformation: ['把 Cet essai permet de comparer les effets. 改为表达预期的条件式。', 'Cet essai permettrait de comparer les effets.', 'permettrait 降低事实断言强度，表明试行仍是提案。'],
  },
  {
    week: 39, title: '劝说时分清已知与期待',
    sentences: ['Le magasin propose un service de réparation et le présente aux clients.', 'Il le leur explique avant la vente.', 'Il est souhaitable que chacun puisse comparer le coût d’une réparation et celui d’un remplacement.'],
    explanation: 'le 指 service，leur 指 clients，两枚代词在 explique 前按 le leur 排列；若是 va expliquer，它们跟随不定式：Il va le leur expliquer。propose 是陈述情境内的事实；il est souhaitable que 对期待作评价，后接虚拟式 puisse。celui 指回阳性名词 coût，避免重复“费用”。',
    meanings: ['先明确服务与客户两个指代对象。', '代词顺序先直接宾语 le，再间接宾语 leur。'],
    mistake: '不要写 Il leur le explique；也不能把 souhaiter 所期待的公平比较说成每位客户已经做到了。',
    observation: ['le leur 中的 leur 指谁？', 'Les clients.', 'Les services de réparation.', 'leur 是间接宾语人群，le 才是要解释的服务。'],
    transformation: ["将 le service / aux clients 换成两枚代词，保留将来结构：Il va expliquer le service aux clients.", "Il va le leur expliquer.", "le 与 leur 是 expliquer 的宾语，所以位于不定式 expliquer 前；直接变位时则是 Il le leur explique。"],
  },
  {
    week: 40, title: '把消费理念写成给机构的请求',
    sentences: ['Madame la Directrice, nous vous proposons une journée de réparation ouverte au quartier.', 'Nous souhaiterions que votre équipe nous prête une salle.', 'Nous la lui rendrions propre après l’événement.'],
    explanation: '称呼确定正式收件人。souhaiterions 用条件式表达礼貌意愿，que 从句用虚拟式 prête。la 指 salle，lui 指 équipe；不定式前也保持 la lui：Nous ne pouvons pas la lui rendre。ne…pas 包围变位的 pouvons。',
    meanings: ['向明确的机构负责人提出具体活动。', '请求内容是借一间房，语气保持正式礼貌。'],
    mistake: '不要让代词链失去对象：la 指房间，lui 指团队，不能调换；正式礼貌也不能替代时间、地点等必要细节。',
    observation: ['组织者希望借到什么？', 'Une salle.', 'Une équipe de réparateurs.', 'nous prête une salle 明确借用物，团队是提供方。'],
    transformation: ["把 la salle / à votre équipe 换成两枚代词，保留否定及时间：Nous ne pouvons pas rendre la salle à votre équipe avant lundi.", "Nous ne pouvons pas la lui rendre avant lundi.", "la lui 是 rendre 的宾语，放在不定式前；ne…pas 仍包围 pouvons，avant lundi 的时间限制不变。"],
  },
  {
    week: 41, title: '说明动机，也说明支持条件',
    sentences: ['Je souhaite suivre cette formation afin d’apprendre à coordonner une équipe.', 'Si les horaires étaient adaptés, je pourrais poursuivre mon activité professionnelle.', 'Je vous serais reconnaissante de m’indiquer les modalités possibles.'],
    explanation: 'afin de 后用不定式，主语仍是 je。si + 未完成过去时 / 条件式提出有待满足的安排条件。serais reconnaissante de 是这位女性写信者采用的正式礼貌请求；配合也可按实际写信者改变。',
    meanings: ['学习目标具体到协调团队。', '时间安排是能够继续工作的条件。'],
    mistake: '不要把“希望时间可调整”写成“时间已经适合我”；也不要在 si 条件从句中写 seraient。',
    observation: ['继续工作依赖哪一项条件？', 'Des horaires adaptés.', 'L’absence de formation.', '第二句将 horaires adaptés 设为继续工作的条件。'],
    transformation: ['补全：Si les horaires étaient adaptés, nous ___ participer.（pouvoir）', 'pourrions', 'si + imparfait 对应条件式结果，nous 使用 pourrions。'],
  },
  {
    week: 42, title: '让给雇主的建议兼顾组织收益',
    sentences: ['Nous sollicitons un essai de télétravail un jour par semaine.', 'Afin que le service reste accessible, une permanence serait maintenue sur place.', 'Si cet essai améliorait l’organisation, nous pourrions envisager sa prolongation.'],
    explanation: 'sollicitons 与明确的频率使正式请求可执行。afin que 引入不同主语 le service，reste 在这里是虚拟式。permanence serait maintenue 用条件式被动说明方案安排；续行以试行结果为条件。',
    meanings: ['申请范围仅每周一天的试行。', '保留现场值班回应服务可达性的顾虑。'],
    mistake: '不要把试行提议写成既成权利；prolongation 是条件成立后的考虑，不是已经批准。',
    observation: ['建议怎样保证服务可达？', 'En maintenant une permanence sur place.', 'En fermant le service toute la semaine.', '第二句明确保留现场值班。'],
    transformation: ['把 Le service est accessible. 放入 Afin que 引导的目的从句，只写该从句。', 'Afin que le service soit accessible.', 'afin que 后用 être 的虚拟式 soit。'],
  },
  {
    week: 43, title: '转述过去言论时重设时间坐标',
    sentences: ['Lundi, Anna a déclaré : « J’ai quitté le réseau hier. »', 'Elle a expliqué qu’elle avait quitté le réseau la veille parce qu’elle recevait trop de messages.', 'Paul, lui, affirme qu’il y reste pour son travail.'],
    explanation: '过去的 a expliqué 引出过去已完成的退出，复合过去时后移为愈过去时 avait quitté。hier 按 Anna 周一的说话日改为 la veille。Paul 的现在时 affirme 则保留当前立场，不要混到 Anna 名下。',
    meanings: ['原话的 hier 相对周一而言是前一天。', '转述保留退出的先后关系与原因。'],
    mistake: '如果今天已经不是周一，转述仍写 hier 会移动事件日期；应按说话时点确定 la veille。',
    observation: ['Anna 哪一天退出平台？', 'Le dimanche précédent sa déclaration.', 'Le mardi suivant sa déclaration.', '她在周一说 hier，指此前的周日。'],
    transformation: ['按过去时呼应转述，保留其他词：Elle a dit : « Je suis fatiguée. »', 'Elle a dit qu’elle était fatiguée.', 'je 改指被转述的 elle；现在时 suis 后移为 était。'],
  },
  {
    week: 44, title: '把见证与教育建议分开',
    sentences: ['Lors de la réunion, un parent a expliqué que sa fille avait partagé une image sans en vérifier l’origine.', 'Ce témoignage ne permet pas de mesurer la fréquence du problème.', 'Nous proposons donc un atelier où les élèves apprendront à retrouver une source.'],
    contrastFrench: ["Un parent a expliqué que…", "Ce témoignage ne permet pas de mesurer la fréquence du problème."],
    explanation: 'a expliqué 标明见证来源，avait partagé 标明分享早于会议。第二句主动限定单个例子的证明范围，第三句再提出与问题直接相关的查源活动。où 指回 atelier 的学习情境。',
    meanings: ['这是家长转述的经历，不是总体统计。', '不能由一个案例推出问题发生率。'],
    mistake: '不要把“有一位家长说”改成“所有学生都会”；倡议也应回应查源能力，而不只写抽象的“加强教育”。',
    observation: ['哪项结论得到材料支持？', 'Un parent a rapporté un partage sans vérification.', 'Tous les élèves partagent toujours sans vérifier.', '材料只提供一名家长的见证，不能支持全称判断。'],
    transformation: ['补全先于会议的动作：Le parent a expliqué que sa fille ___ cette image auparavant.（partager，愈过去时）', 'avait partagé', '过去参照点前已发生的动作使用 avait + partagé。'],
  },
  {
    week: 45, title: '迁移片段里交错记忆与眼前',
    sentences: ['À l’arrivée, la gare sentait le café froid.', 'Nora avait quitté sa ville trois jours plus tôt ; pourtant, elle entendait encore la voix de sa sœur.', 'Elle a serré sa valise et a rejoint la sortie.'],
    contrastFrench: ["La gare sentait le café froid.", "Nora avait quitté sa ville trois jours plus tôt."],
    explanation: 'sentait、entendait 保持抵达时的感官背景；avait quitté 回到更早的离开；a serré、a rejoint 将镜头推进到动作。pourtant 表示离开与记忆仍鲜明之间的对照。这是原创虚构片段。',
    meanings: ['嗅觉细节把读者放进抵达现场。', '愈过去时回溯离开，未完成过去时维持当下记忆感。'],
    mistake: '不要把所有句子改成同一种过去时以求“统一”；它们承担的是不同时间层与叙事功能。',
    observation: ['哪件事早于抵达车站三天？', 'Le départ de sa ville.', 'Le geste de serrer sa valise.', 'avait quitté 与 trois jours plus tôt 一起定位更早的离开。'],
    transformation: ["离开早于抵达三天；声音作持续背景；握紧行李作新事件。按顺序用 / 分隔：Nora ___ sa ville trois jours plus tôt ; elle ___ encore la voix de sa sœur. Puis, elle ___ sa valise.（quitter / entendre / serrer）", "avait quitté / entendait / a serré", "avait quitté 回溯更早的离开；entendait 维持当时的听觉记忆；a serré 将叙事推进到新的动作。"],
  },
  {
    week: 46, title: '个人经历不代表所有迁移者',
    sentences: ['Dans ce récit fictif, Sami a trouvé un logement après plusieurs semaines d’attente.', 'Bien qu’il ait reçu de l’aide, il n’avait pas encore retrouvé un emploi.', 'Son expérience montre un obstacle précis ; elle ne résume pas tous les parcours migratoires.'],
    explanation: 'après 明确找住房前有等候；bien que + 虚拟式过去时 ait reçu 表示已获得帮助这一让步。n’avait pas encore retrouvé 以当时为参照说明工作仍未找到。结尾限定个案代表性。',
    meanings: ['住房结果来自数周等待之后。', '得到帮助与尚未就业并存，并非互相否定。'],
    mistake: '不要用一个虚构人物的结果概括所有迁移经历；历史背景若无来源，应保持为明确的虚构设定。',
    observation: ['找到住房时，Sami 是否已经重新就业？', 'Non, pas encore.', 'Oui, nécessairement.', 'n’avait pas encore retrouvé 明确表示当时尚未重新找到工作。'],
    transformation: ['用 bien que 合并，保留两句顺序：Il a reçu de l’aide. Il cherche encore un emploi.', 'Bien qu’il ait reçu de l’aide, il cherche encore un emploi.', '已发生的让步动作使用虚拟式过去时 ait reçu。'],
  },
  {
    week: 47, title: '比较地点时同时保留优点与代价',
    sentences: ['Dans ce scénario, le quartier A se situe au nord de la gare, tandis que le quartier B longe le fleuve.', 'A est mieux desservi, mais ses logements sont plus chers que ceux de B.', 'B offre davantage d’espaces verts, au prix de trajets plus longs.'],
    contrastFrench: ["A se situe au nord de la gare ; B longe le fleuve.", "A est mieux desservi, mais ses logements sont plus chers."],
    explanation: 'au nord de 与 longer 提供可理解的空间关系。mieux 修饰过去分词 desservi；plus chers 比较住房价格，ceux 避免重复 logements。au prix de 在此引出为绿地优势付出的通勤代价。',
    meanings: ['分别用车站与河流定位两个街区；B 相对车站的位置未交代。', '公共交通与住房价格是两个独立维度。'],
    mistake: '不能把“更贵”直接当成“更好”；比较结论取决于读者重视通勤、费用还是绿地。',
    observation: ['A 的明确优势是什么？', 'Il est mieux desservi.', 'Ses logements sont moins chers.', '第二句同时给出交通优势与价格劣势。'],
    transformation: ['用 ceux 避免重复：Les logements de A sont plus chers que les logements de B.', 'Les logements de A sont plus chers que ceux de B.', 'ceux 是阳性复数，指回 logements。'],
  },
  {
    week: 48, title: '宣传文字也要给出使用限制',
    sentences: ['Depuis la place centrale, un sentier mène au lac en vingt minutes à pied.', 'Le parcours est accessible sans voiture ; en revanche, la dernière pente ne convient pas à tous les visiteurs.', 'Nous recommandons de consulter le plan avant le départ.'],
    contrastFrench: ["Un sentier mène au lac en vingt minutes à pied.", "La dernière pente ne convient pas à tous les visiteurs."],
    explanation: 'depuis 给出起点，mène au lac 给出终点，en vingt minutes 标完成步行所需时间。en revanche 补充适用限制，使宣传不只剩吸引人的形容词。ne…pas à tous 不等于“谁都不适合”。',
    meanings: ['路线具备起终点、方式与时间。', '无须汽车是优点，最后坡段构成限制。'],
    mistake: '不要把 accessible sans voiture 误译成“无障碍通行”；它只说明交通方式，第三方安全或无障碍条件尚未证明。',
    observation: ['文中能确认哪一点？', 'On peut rejoindre le lac à pied depuis la place.', 'La pente convient à tous les visiteurs.', '文本提供步行路线，却明确限制最后坡段的适用性。'],
    transformation: ["从 en revanche / jusqu’à / depuis 中选词组织路线；必要时缩合，按空格顺序用 / 分隔：___ la place centrale, on va à pied ___ lac ; ___, la dernière pente ne convient pas à tous.", "Depuis / jusqu’au / en revanche", "depuis 标起点；jusqu’à + le lac 缩合为 jusqu’au lac；en revanche 引出最后坡段的适用限制。"],
  },
  {
    week: 49, title: '压缩新闻时别把“部分”写成“全部”',
    sentences: ['Dans cet exemple fictif, plusieurs habitants demandent la rénovation du marché.', 'Selon leur association, certains stands restent fermés le lundi.', 'La fermeture de ces stands ne signifie pas celle de tout le marché.'],
    explanation: 'plusieurs 和 certains 表示不定的一部分，不能扩为 tous。rénovation、fermeture 将动作名词化；celle 指回阴性 fermeture。selon 标明消息来自协会，而不是作者独立调查。',
    meanings: ['多人提出诉求，但没有说全体居民。', '关闭范围仅部分摊位且限定周一。'],
    mistake: '“部分摊位周一关闭”不能压缩成“市场关闭”；摘要必须保留范围与时间限定。',
    observation: ['协会的说法涉及哪个范围？', 'Certains stands le lundi.', 'Tout le marché chaque jour.', 'certains 与 le lundi 同时限定范围，二者都不能省成绝对结论。'],
    transformation: ['把 Les stands ferment. 名词化为以 La 开头的名词组，不写完整句。', 'La fermeture des stands', 'fermer 对应 fermeture；de + les 缩合为 des。'],
  },
  {
    week: 50, title: '并排比较标题如何改变读者判断',
    sentences: ['Un titre fictif annonce : « Le marché déserté ».', 'Un autre précise : « Trois stands fermés lundi ».', 'Le premier généralise une impression, tandis que le second précise le nombre de stands concernés et le moment de leur fermeture.'],
    explanation: '比较报道框架时先指出具体措辞差别。déserté 营造整体印象；trois stands 与 lundi 给出可检查的限制。分析标题不等于已经验证新闻事实，两篇完整报道仍需另行核实。',
    meanings: ['第一标题给出强烈但笼统的整体印象。', '第二标题有数量与时间边界。'],
    mistake: '更精确的标题不自动证明报道真实；语言分析与事实核验是两个不同判断。',
    observation: ['哪个标题更明确限定数量和时间？', 'Trois stands fermés lundi.', 'Le marché déserté.', 'trois 与 lundi 提供第一标题缺少的数量、时间边界。'],
    transformation: ['用 tandis que 合并，保留顺序：Le premier titre généralise. Le second précise.', 'Le premier titre généralise tandis que le second précise.', 'tandis que 在这里连接对照观点，不是只表示同时发生。'],
  },
  {
    week: 51, title: '科普叙述先排清研究步骤',
    sentences: ['Dans une étude fictive, les chercheurs ont décrit leur méthode avant que les essais ne commencent.', 'Après que les essais ont pris fin, ils ont comparé les observations.', 'C’est cette comparaison qui a révélé une différence, dont la portée reste à établir.'],
    contrastFrench: ["avant que les essais ne commencent", "après que les essais ont pris fin"],
    explanation: 'avant que 接虚拟式 commencent，这里的 ne 是赘词，不是否定。après que 接直陈式 ont pris fin。c’est…qui 强调 comparaison；差异被观察到并不等于意义已确定。这是语言教学设定，不提供医疗结论。',
    meanings: ['方法说明在试验开始前。', '试验结束后才比较观察记录。'],
    mistake: '不要把 avant que…ne commencent 中的 ne 理解成“试验不开始”，也不要把差异夸大成疗效。',
    observation: ['观察到差异后，什么还没确定？', 'La portée de cette différence.', 'L’existence de toute comparaison.', 'dont la portée reste à établir 明确保留解释范围。'],
    transformation: ["第一空用虚拟式现在时，第二空用直陈式复合过去时；按顺序用 / 分隔：La méthode a été décrite avant que les essais ne ___. Les résultats ont été comparés après que les essais ___.（commencer / prendre fin）", "commencent / ont pris fin", "avant que 要求虚拟式，ne 是赘词；après que 用直陈式。这里比较发生在试验结束之后。"],
  },
  {
    week: 52, title: '正式回复里说明已知与未知',
    sentences: ['Madame, Monsieur, vous nous interrogez sur les résultats de cette étude fictive.', 'Une différence a été observée dans le groupe étudié ; elle ne suffit pas à établir une efficacité générale.', 'Nous publierons une explication détaillée dès que l’analyse aura été vérifiée.'],
    contrastFrench: ["vous nous interrogez sur les résultats", "elle ne suffit pas à établir une efficacité générale"],
    explanation: '正式回复先复述公众问题，再限定观察结果的适用范围。dès que 后的先将来时 aura été vérifiée 表示核查完成先于发布说明；这是未来条件下的次序，不是声称核查已经完成。',
    meanings: ['明确回复对象和问题。', '组内观察与一般有效性之间保留证据距离。'],
    mistake: '避免把“尚不足以证明”改成“已经证明无效”；证据不足不等于相反命题成立。',
    observation: ['说明会在什么条件满足后发布？', 'Après vérification de l’analyse.', 'Avant toute vérification.', 'dès que…aura été vérifiée 表示先核查完成，再发布。'],
    transformation: ['补全先将来时被动态：L’explication sera publiée quand l’analyse ___.（vérifier）', 'aura été vérifiée', '将来时 avoir + été + vérifiée 构成先将来时被动态，与 analyse 配合。'],
  },
  {
    week: 53, title: '读懂比例，也看清分母',
    sentences: ["Dans cet exemple fictif, trente des cinquante habitants invités ont répondu au questionnaire.", "Vingt réponses ont été recueillies en ligne et dix sur papier.", "Ces résultats décrivent les répondants, pas nécessairement tous les habitants."],
    explanation: 'trente sur cinquante 是 30/50，即 60%；二十与十说明回应方式，不改变分母五十。被动态 ont été recueillies 突出收集到的 réponses，过去分词随阴性复数配合。',
    meanings: ['回复率的分母是受邀五十人。', '两种形式的回复加起来等于三十份。'],
    mistake: '不能把回复者的意见直接当成全体居民的意见；未回复者与抽样范围都可能影响推断。',
    observation: ['五十人中三十人回复，回复率是多少？', 'Soixante pour cent.', 'Trente pour cent.', '30 ÷ 50 = 0.6，故为百分之六十。'],
    transformation: ["把范围纠正为“50名受邀者中30人”，只填数字（可用法语词），按顺序用 / 分隔：___ des ___ habitants invités ont répondu, soit ___ % de ce groupe.", "30 / 50 / 60", "分母是50名受邀者，30÷50=60%；不能据此写成全体居民的回复率。"],
    alternateAnswers: ["30 / 50 / 60", "30 / 50 / soixante", "30 / cinquante / 60", "30 / cinquante / soixante", "trente / 50 / 60", "trente / 50 / soixante", "trente / cinquante / 60", "trente / cinquante / soixante"],
  },
  {
    week: 54, title: '让项目申请的数字服务于具体需求',
    sentences: ['Dans ce dossier fictif, vingt personnes ont participé à notre atelier pilote.', 'Douze d’entre elles souhaitent une nouvelle séance ; ce résultat concerne uniquement les participants interrogés.', 'Nous sollicitons une salle pour accueillir ce groupe et évaluer la demande sur trois mois.'],
    contrastFrench: ["vingt personnes ont participé à notre atelier pilote", "ce résultat concerne uniquement les participants interrogés"],
    explanation: 'douze d’entre elles 指二十名参与者中的十二名，不能写成社区人口的比例。ce résultat 立刻附加范围限制；请求房间与后续评估直接回应实际项目需求。',
    meanings: ['二十人是试点参与者的规模。', '十二人表达意愿，范围不是全体居民。'],
    mistake: '申请书里的预期影响要与测得结果分开；一轮试点不能保证三个月后的参与人数。',
    observation: ['十二人的意愿来自哪一组？', 'Les participants interrogés.', 'Tous les habitants de la ville.', 'd’entre elles 指回参与者，限定句再次排除全体人口推断。'],
    transformation: ["纠正“60 % des habitants souhaitent revenir”的过度推论。按顺序填数字（可用法语词），用 / 分隔：___ des ___ participants interrogés souhaitent revenir, soit ___ % de ce groupe.", "12 / 20 / 60", "12÷20=60%，范围是受访参与者，不是所有居民；这也不保证下一次实际出席人数。"],
    alternateAnswers: ["12 / 20 / 60", "12 / 20 / soixante", "12 / vingt / 60", "12 / vingt / soixante", "douze / 20 / 60", "douze / 20 / soixante", "douze / vingt / 60", "douze / vingt / soixante"],
  },
  {
    week: 55, title: '让分词结构保留清楚的主语',
    sentences: ['En relisant son texte, Lina repère les accords oubliés.', 'Ayant noté ses erreurs, elle prépare une nouvelle version.', 'Les exemples convaincants restent près du brouillon.'],
    explanation: 'en relisant 表示 Lina 一边重读一边发现错误，主语与主句一致。ayant noté 是复合分词，标明记录先于准备新稿。convaincants 在这里是形容词，与 exemples 作复数配合。',
    meanings: ['副动词交代发现问题的方法或伴随动作。', '复合分词压缩一个更早完成的动作。'],
    mistake: '动形容词需要性数配合，作为动词的现在分词通常不变；不要把所有 -ant 形式都按同一种规则处理。',
    observation: ['哪项动作先于准备新版本？', 'Noter les erreurs.', 'Préparer une nouvelle version.', 'ayant noté 明确将记录错误置于准备新版本之前。'],
    transformation: ['用 en + 副动词表达方式：Elle relit son texte et repère ses erreurs. 写成以 En 开头、主句保留 elle repère ses erreurs。', 'En relisant son texte, elle repère ses erreurs.', 'relire 的副动词为 en relisant，两个动作的主体都是 elle。'],
  },
  {
    week: 56, title: '谈拼写改革时区分习惯与学习负担',
    sentences: ['Les défenseurs d’une réforme souhaitent simplifier certaines graphies, sans effacer toute l’histoire de la langue.', 'Ayant appris les formes actuelles, d’autres lecteurs redoutent une perte de repères.', 'En comparant ces deux coûts, on peut discuter des changements au lieu de caricaturer les personnes.'],
    contrastFrench: ["simplifier certaines graphies, sans effacer toute l’histoire", "Ayant appris les formes actuelles…"],
    explanation: 'ayant appris 交代反对者担忧的先前经验；en comparant 提供讨论方法。sans effacer 限定改革支持者的主张，certaines 也不是 toutes。论证应比较学习成本与适应成本，而非把人简化成阵营标签。',
    meanings: ['主张只涉及部分拼写，同时保留历史限制。', '担忧源自已经习得的书写习惯。'],
    mistake: '不要把“希望简化部分拼写”转述成“要抹掉全部历史”；这会制造原文没有主张的反方。',
    observation: ['第二组读者担忧的是什么？', 'Une perte de repères.', 'Le coût d’une formation obligatoire.', 'redoutent 后明确是 perte de repères，没有删除全部词语的提议。'],
    transformation: ['把 Après avoir appris les formes actuelles, ils hésitent. 的首段改为 ayant 引导的复合分词。', 'Ayant appris les formes actuelles, ils hésitent.', 'ayant appris 保留学习发生在犹豫之前的关系，主语仍为 ils。'],
  },
  {
    week: 57, title: '把未来节点与后续动作分开',
    sentences: ['Quand le prototype aura passé les essais, l’équipe le présentera au public.', 'Les visiteurs pourront le tester en suivant un parcours guidé.', 'D’ici là, personne ne peut garantir son succès.'],
    explanation: 'aura passé 是先将来时，表示在展示前将已经历测试环节；passer 本身不保证测试结果合格。présentera、pourront 是随后的未来动作；en suivant 说明测试方式。未来时态只定位计划，不保证成功。',
    meanings: ['先完成测试环节，再公开展示。', '副动词交代访客测试产品的方式。'],
    mistake: '不要把通过测试之前的计划读成已经完成的验证；d’ici là 还明确保留成功的不确定性。',
    observation: ['公开展示前必须完成什么？', 'Les essais du prototype.', 'Le succès garanti auprès du public.', 'quand 从句设定测试环节完成节点，成功则没有保证。'],
    transformation: ['把 L’équipe termine les essais. 改为先将来时。', 'L’équipe aura terminé les essais.', 'avoir 的简单将来时 aura + 过去分词 terminé。'],
  },
  {
    week: 58, title: '技术建议要给收益，也给退出条件',
    sentences: ['Nous proposons de tester un éclairage réglable dans deux rues.', 'Quand les habitants auront évalué le dispositif, la mairie décidera de le prolonger ou de l’arrêter.', 'La consommation serait suivie chaque semaine, sans présumer d’une économie automatique.'],
    explanation: '两条街明确试行规模；auront évalué 确保居民评价先于 prolonger/arrêter 的决定。serait suivie 是提案中的条件式被动。sans présumer 避免把预期节能当成必然结果。',
    meanings: ['具体而有限的试行范围。', '评估完成之后才决定延续或停止。'],
    mistake: '不能只列收益不写判定方式；也不能把“监测用电”偷换成“用电一定下降”。',
    observation: ['方案是否允许停止试行？', 'Oui, après évaluation.', 'Non, la prolongation est automatique.', 'le prolonger ou l’arrêter 保留两个可能的决定。'],
    transformation: ['补全未来完成节点：Quand nous ___ le dispositif, nous déciderons.（évaluer）', 'aurons évalué', '评价先于未来决定完成，故用先将来时 aurons évalué。'],
  },
  {
    week: 59, title: '从感受走向判断时改变语式',
    sentences: ['La lumière traverse une toile derrière laquelle le visiteur distingue une silhouette.', 'Je suis surprise que cette forme paraisse si proche.', 'Je préfère observer ses contours avant de lui attribuer un sens.'],
    explanation: 'derrière laquelle 保留空间介词，laquelle 与 toile 配合。être surprise que 表情感，后接虚拟式 paraisse。同一主体的感受可用 Je suis heureuse de participer；换成她则是 Je suis heureuse qu’elle puisse participer。先感官观察再解释，可避免抽象判断抢走细节。',
    meanings: ['空间关系让轮廓出现的位置明确。', '情感评价使 paraître 使用虚拟式 paraisse。'],
    mistake: '不要把观察到的轮廓直接写成作者已经证明的象征意义；attribuer un sens 表示观看者的解释行为。',
    observation: ["说话者表达“我为自己参加工作坊感到高兴”，哪句保持同一主体？", "Je suis heureuse de participer à l’atelier.", "Je suis heureuse qu’elle participe à l’atelier.", "de + 不定式的主体仍是 je；que 从句里的 elle 换成了另一个参与者。"],
    transformation: ["表达“我很高兴她能够参加”；用 heureuse 引导情感，保留主语，pouvoir按所需语式变位：Je suis heureuse qu’elle ___ participer à l’atelier.", "puisse", "对她的参与表达情感，heureuse que 后用虚拟式 puisse；不能因为主句是现在时就写 peut。"],
  },
  {
    week: 60, title: '艺术体验与治疗结论之间留出距离',
    sentences: ['Dans ce témoignage fictif, une participante dit que l’atelier l’aide à exprimer ses émotions.', 'Je suis heureuse qu’elle y trouve un espace utile, sans en déduire un effet thérapeutique universel.', 'Il faudrait des observations supplémentaires pour que cette hypothèse puisse être évaluée.'],
    explanation: 'dit que 标明个人自述的来源。être heureuse que 表达情感评价，后用虚拟式 trouve；这个形式在此恰与直陈式同形。肯定的事实观察 Je constate qu’elle peut participer 则用直陈式 peut；两者呈现同一内容的立场不同。',
    meanings: ['一个参与者报告表达情绪的帮助。', '作者承认体验，但不推出普遍治疗效果。'],
    mistake: '不要把“帮助某人表达情绪”改成“可治疗所有人”；此短段不构成医疗建议或疗效证据。',
    observation: ["只陈述观察到的能力事实，哪句使用相应的直陈式？", "Je constate qu’elle peut participer.", "Je constate qu’elle puisse participer.", "肯定的 constater que 在这里陈述观察事实，用 peut；情感句 Je suis heureuse qu’elle puisse participer 用虚拟式。"],
    transformation: ["将情感改为肯定的事实观察，以 Je constate 开头；只调整主句与所需语式：Je suis heureuse qu’elle puisse participer à l’atelier.", "Je constate qu’elle peut participer à l’atelier.", "主句从情感变为事实观察，puisse 相应改为直陈式 peut；对观察的陈述仍不能证明普遍疗效。"],
  },
  {
    week: 61, title: '正式信件的每段各完成一件事',
    sentences: ['Madame, Monsieur, je vous écris au sujet de la fermeture annoncée de notre salle commune.', 'Je souhaiterais que vous précisiez les solutions prévues pour les activités déjà inscrites.', 'Je vous remercie de l’attention portée à cette demande et reste disponible pour en discuter.'],
    explanation: '第一句交代写信缘由，第二句提出明确请求，第三句礼貌结束并开放后续联系。souhaiterais 降低强硬程度，que 从句的 précisiez 是虚拟式；正式语域并不要求堆砌空泛套语。',
    meanings: ['对象与议题在开头明确。', '请求是说明替代方案，不是泛泛表达不满。'],
    mistake: '不要写很长的礼貌开场却不说希望收件人做什么；段落功能比套语数量更关键。',
    observation: ['信中明确请求什么？', 'Préciser les solutions pour les activités inscrites.', 'Fermer immédiatement toutes les activités.', 'précisiez 的宾语是已有活动的预定解决方案。'],
    transformation: ['将 Je souhaite que vous précisez la date. 改正为礼貌条件式主句和正确虚拟式从句。', 'Je souhaiterais que vous précisiez la date.', 'souhaiterais 表礼貌意愿；souhaiter que 后用 précisiez。'],
  },
  {
    week: 62, title: '回应最强反方，而不是最弱版本',
    sentences: ["La gratuité du musée élargirait l’accès, mais elle supprimerait une partie des recettes.", "Cette objection est sérieuse : l’accueil et la conservation ont un coût.", "On pourrait limiter la gratuité à un dimanche par mois ; une subvention municipale compenserait alors le manque à gagner.", "Ce financement resterait à évaluer : le coût serait transféré au budget municipal, et non supprimé."],
    explanation: "先承认门票收入减少与接待、保存成本，再提出每月一个周日免费、由市政补助弥补损失的具体方案。条件式表明这不是已批准措施；成本转到市政预算，不是凭空消失，还需评估可行性。",
    meanings: ['开放机会与减少收入是两项需要同时处理的后果。', '反方的服务和保存成本得到正面承认。'],
    mistake: '“反对者不喜欢文化”并不是文本里的反方理由；真正需要回应的是资金从哪里来。',
    observation: ["按照提案，哪项判断同时保留资金来源与不确定性？", "Le budget municipal financerait la compensation, sous réserve d’évaluation.", "Le coût disparaîtrait sans toucher aucun budget.", "拟议的市政补助承担收入损失，钱仍来自公共预算；条件式和 resterait à évaluer 保留可行性审查。"],
    transformation: ["补上方案的资金承担者与限制。从 un dimanche par mois / tous les budgets / budget municipal 中选词，按空格顺序用 / 分隔：La compensation pèserait sur le ___ ; la gratuité serait limitée à ___.", "budget municipal / un dimanche par mois", "这一方案明确了谁承担成本及免费频率；并未证明补助可获得或方案已经获批。"],
  },
  {
    week: 63, title: '限时检查先找会改变意思的错误',
    sentences: ['Si le service était plus fréquent, davantage d’habitants prendraient le bus.', 'Les propositions que nous avons reçues seront examinées demain.', 'Nous demandons que la décision soit expliquée publiquement.'],
    explanation: '检查可按三轮做：第一句核对 si 时态组合；第二句找前置 COD propositions，确认 reçues；第三句按 demander que 检查虚拟式 soit。先改影响逻辑与句子结构的错误，再看标点与重复。',
    meanings: ['当前假设对应未完成过去时与条件式。', 'reçues 与前置的阴性复数 propositions 配合。'],
    mistake: '不要为了“句式丰富”在限时稿里临时换成自己不能控制的长句；清楚且准确的已有结构更利于检查。',
    observation: ['第二句的 reçues 为什么加 es？', 'Le COD propositions est placé avant avoir.', 'Le sujet nous est nécessairement féminin.', 'que 指前置 propositions；配合依据是 COD，不是 nous 的性别。'],
    transformation: ['改正这一处 si 结构错误，保留其余词：Si le service serait fréquent, je prendrais le bus.', 'Si le service était fréquent, je prendrais le bus.', '当前假设的 si 从句用 imparfait était，结果保留 prendrais。'],
  },
  {
    week: 64, title: '作品集导言要展示可追溯的改变',
    sentences: ['Dans ma première version, je confondais la cause et la conséquence.', 'J’ai réorganisé le paragraphe afin que chaque exemple soutienne une idée précise.', 'Cette révision montre un progrès local ; un nouveau texte sans aide permettra d’en vérifier la stabilité.'],
    explanation: 'confondais 描述旧稿中的持续问题；ai réorganisé 记录实际修订行为。afin que 后用虚拟式 soutienne。导言把修改效果限定为局部进步，再用未来独立写作检验稳定性，不能把一篇润色稿当成全部能力证明。',
    meanings: ['指出旧版本具体可定位的问题。', '说明改了什么，以及每个例子应承担的作用。'],
    mistake: '不要只写“我的法语进步很大”；应提供旧句、修订句、修改理由，并区分辅助修改与独立写作。',
    observation: ['作者计划如何检验进步是否稳定？', 'Par un nouveau texte sans aide.', 'En recopiant uniquement la version corrigée.', '第三句明确提出新的无辅助文本，而非重复已改好的版本。'],
    transformation: ['补全目的从句：Je révise le paragraphe afin que chaque exemple ___ une idée.（soutenir）', 'soutienne', 'afin que 后用 soutenir 的虚拟式 soutienne。'],
  },
]

/** Accept separators as formatting only; word order and forms remain exact. */
function answerForms(answers: string[]): string[] {
  return [...new Set(answers.flatMap((answer) => answer.includes(' / ')
    ? [' / ', '; ', ', ', '；', '，', '、', '\n', '／'].map((separator) => answer.replaceAll(' / ', separator))
    : [answer]))]
}

function buildAuthoredLesson(core: AuthoredCore): LessonContent {
  const week = curriculumWeeks.find((candidate) => candidate.id === core.week)
  if (!week) throw new Error(`Unknown lesson week ${core.week}`)
  const sentences = core.sentences.map((french, index) => ({ id: `w${core.week}-s${index + 1}`, french }))
  const sentenceIds = sentences.map((sentence) => sentence.id)
  return {
    unitId: `grammar-week-${core.week}`, weekId: core.week, title: core.title,
    attribution: 'Parcours 原创教学短段 · 人物、机构与数据均为教学情境',
    observation: core.observation[0], sentences,
    explanations: [{
      title: core.title, sentenceIds, explanation: core.explanation,
      contrast: [0, 1].map((index) => ({ french: (core.contrastFrench ?? core.sentences)[index], meaning: core.meanings[index] })),
      commonMistake: core.mistake,
    }, ...(core.additionalExplanations ?? [])],
    activities: [
      { id: `w${core.week}-observe-core`, kind: 'observe', prompt: core.observation[0], sentenceIds,
        options: core.week % 2 === 0 ? [core.observation[1], core.observation[2]] : [core.observation[2], core.observation[1]], answers: [core.observation[1]], explanation: core.observation[3] },
      { id: `w${core.week}-transform-core`, kind: 'transform', prompt: core.transformation[0].includes('___') ? `只填空格中的词或词组，不抄整句。${core.transformation[0]}` : core.transformation[0], sentenceIds,
        answers: answerForms([core.transformation[1], ...(core.alternateAnswers ?? [])]), explanation: core.transformation[2] },
    ],
    transfer: {
      prompt: `把本课结构用于“${week.writing.title}”：${week.writing.prompt} 完整作品目标为 ${week.writing.targetMin}–${week.writing.targetMax} 词；请在写作页完成。`,
      checks: ['用自己的内容，明确事实与虚构的边界。', '回看本课的常见混淆，再说明你的修改。'],
    },
  }
}

export const LESSON_CONTENT: LessonContent[] = [
  ...FOUNDATION_LESSONS,
  ...AUTHORED_CORES.map(buildAuthoredLesson),
].sort((left, right) => left.weekId - right.weekId)
