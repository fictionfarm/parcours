export type VerbTenseGroupKey =
  | 'indicatif'
  | 'conditionnel'
  | 'subjonctif'
  | 'imperatif'
  | 'infinitif'
  | 'participe'
  | 'gerondif'

export type VerbTenseKey =
  | 'présent'
  | 'passé composé'
  | 'imparfait'
  | 'plus-que-parfait'
  | 'passé simple'
  | 'passé antérieur'
  | 'futur simple'
  | 'futur antérieur'
  | 'conditionnel présent'
  | 'conditionnel passé'
  | 'subjonctif présent'
  | 'subjonctif passé'
  | 'subjonctif imparfait'
  | 'subjonctif plus-que-parfait'
  | 'impératif présent'
  | 'impératif passé'
  | 'infinitif présent'
  | 'infinitif passé'
  | 'participe présent'
  | 'participe passé'
  | 'participe présent composé'
  | 'participe passé composé'
  | 'gérondif présent'
  | 'gérondif passé'

export interface VerbTenseDefinition {
  key: VerbTenseKey
  group: VerbTenseGroupKey
  label: string
  labelZh: string
  level: 'A1' | 'A2' | 'B1' | 'B2'
  kind: 'simple' | 'compound' | 'nonfinite'
  usage: string
  formation: string
  contrast: string
  register: string
  example: string
}

export interface VerbTenseGroup {
  key: VerbTenseGroupKey
  label: string
  labelZh: string
  description: string
  tenses: VerbTenseDefinition[]
}

const indicatif: VerbTenseDefinition[] = [
  {
    key: 'présent',
    group: 'indicatif',
    label: 'Présent',
    labelZh: '现在时',
    level: 'A1',
    kind: 'simple',
    usage: '表达正在发生、习惯、普遍事实，也可表达安排明确的近期未来。',
    formation: '动词现在时词干与六个人称词尾；高频不规则动词需按范式记忆。',
    contrast: '与未完成过去时区分时间锚点；与 être en train de 区分普通现在和进行强调。',
    register: '口语与书面语高频',
    example: 'Aujourd’hui, je finis à dix-huit heures.',
  },
  {
    key: 'passé composé',
    group: 'indicatif',
    label: 'Passé composé',
    labelZh: '复合过去时',
    level: 'A1',
    kind: 'compound',
    usage: '叙述已经完成、边界清楚并推动事件向前发展的过去动作。',
    formation: 'avoir / être 的现在时 + 过去分词；使用 être 时注意主语配合。',
    contrast: '与未完成过去时组成“事件 / 背景”对比，不用它描述无边界的持续背景。',
    register: '现代口语与书面语高频',
    example: 'Hier, j’ai fini ce dossier.',
  },
  {
    key: 'imparfait',
    group: 'indicatif',
    label: 'Imparfait',
    labelZh: '未完成过去时',
    level: 'A2',
    kind: 'simple',
    usage: '描写过去背景、持续状态、重复习惯，或被另一事件打断的进行动作。',
    formation: 'nous 现在时去掉 -ons，再加 -ais、-ais、-ait、-ions、-iez、-aient。',
    contrast: '与复合过去时对比：它回答“当时是什么状态”，而不是“发生了什么事件”。',
    register: '口语与书面语高频',
    example: 'À cette époque, je finissais tard.',
  },
  {
    key: 'plus-que-parfait',
    group: 'indicatif',
    label: 'Plus-que-parfait',
    labelZh: '愈过去时',
    level: 'B1',
    kind: 'compound',
    usage: '表达在另一个过去参照点之前已经完成的动作。',
    formation: 'avoir / être 的未完成过去时 + 过去分词。',
    contrast: '复合过去时只定位过去事件；愈过去时明确“过去之前”的先后关系。',
    register: '口语与书面语常用',
    example: 'Quand tu es arrivé, j’avais déjà fini.',
  },
  {
    key: 'passé simple',
    group: 'indicatif',
    label: 'Passé simple',
    labelZh: '简单过去时',
    level: 'B2',
    kind: 'simple',
    usage: '在文学、历史和正式叙事中表达完成并推进情节的过去事件。',
    formation: '按动词组使用 -a-、-i-、-u- 等词干系列；高频动词有不规则词干。',
    contrast: '现代口语通常用复合过去时；学习目标先是阅读识别，再练书面产出。',
    register: '文学与历史叙事 · 以识别为主',
    example: 'Il finit sa lettre, puis sortit.',
  },
  {
    key: 'passé antérieur',
    group: 'indicatif',
    label: 'Passé antérieur',
    labelZh: '先过去时',
    level: 'B2',
    kind: 'compound',
    usage: '在文学叙事中表达紧接另一简单过去时事件之前完成的动作。',
    formation: 'avoir / être 的简单过去时 + 过去分词。',
    contrast: '功能近似书面叙事中的愈过去时，但常与 dès que、lorsque、après que 连用。',
    register: '文学与历史叙事 · 识别优先',
    example: 'Dès qu’il eut fini, il partit.',
  },
  {
    key: 'futur simple',
    group: 'indicatif',
    label: 'Futur simple',
    labelZh: '简单将来时',
    level: 'A2',
    kind: 'simple',
    usage: '表达预测、承诺、计划或与当前时刻有距离的未来。',
    formation: '通常以不定式为词干，加 -ai、-as、-a、-ons、-ez、-ont。',
    contrast: '与 aller + infinitif 对比：简单将来时更适合预测、承诺和较远安排。',
    register: '口语与书面语高频',
    example: 'Demain, je finirai plus tôt.',
  },
  {
    key: 'futur antérieur',
    group: 'indicatif',
    label: 'Futur antérieur',
    labelZh: '先将来时',
    level: 'B1',
    kind: 'compound',
    usage: '表达在某个未来参照点之前将已完成的动作，也可推测已发生的事情。',
    formation: 'avoir / être 的简单将来时 + 过去分词。',
    contrast: '简单将来时关注未来动作本身；先将来时关注未来节点之前的完成。',
    register: '口语与书面语常用',
    example: 'D’ici vendredi, j’aurai fini.',
  },
]

const conditionnel: VerbTenseDefinition[] = [
  {
    key: 'conditionnel présent',
    group: 'conditionnel',
    label: 'Présent',
    labelZh: '条件式现在时',
    level: 'B1',
    kind: 'simple',
    usage: '表达假设结果、礼貌请求、愿望、未经证实的信息或“过去视角的未来”。',
    formation: '简单将来时词干 + 未完成过去时词尾。',
    contrast: 'si 从句不用条件式：si + imparfait，主句才用 conditionnel présent。',
    register: '口语与书面语高频',
    example: 'Avec plus de temps, je finirais aujourd’hui.',
  },
  {
    key: 'conditionnel passé',
    group: 'conditionnel',
    label: 'Passé',
    labelZh: '条件式过去时',
    level: 'B1',
    kind: 'compound',
    usage: '表达未实现的过去结果、遗憾、责备，或对过去事件的保留转述。',
    formation: 'avoir / être 的条件式现在时 + 过去分词。',
    contrast: '典型结构是 si + plus-que-parfait，主句用 conditionnel passé。',
    register: '口语与书面语常用',
    example: 'Avec plus de temps, j’aurais fini hier.',
  },
]

const subjonctif: VerbTenseDefinition[] = [
  {
    key: 'subjonctif présent',
    group: 'subjonctif',
    label: 'Présent',
    labelZh: '虚拟式现在时',
    level: 'B1',
    kind: 'simple',
    usage: '在必要、愿望、情绪、怀疑、目的等语境中表达尚未被确认为事实的动作。',
    formation: '通常取 ils 现在时词干；nous / vous 常保留未完成过去时式词干。',
    contrast: '不要只按时间选择；先判断主句是否触发虚拟式，再由语境定位现在或未来。',
    register: '口语与书面语高频',
    example: 'Il faut que je finisse avant midi.',
  },
  {
    key: 'subjonctif passé',
    group: 'subjonctif',
    label: 'Passé',
    labelZh: '虚拟式过去时',
    level: 'B1',
    kind: 'compound',
    usage: '在虚拟式触发语境中表达已经完成、先于主句的动作。',
    formation: 'avoir / être 的虚拟式现在时 + 过去分词。',
    contrast: '虚拟式现在时表达同时或随后；虚拟式过去时表达完成或先行。',
    register: '口语与书面语常用',
    example: 'Je regrette qu’il ait fini si tard.',
  },
  {
    key: 'subjonctif imparfait',
    group: 'subjonctif',
    label: 'Imparfait',
    labelZh: '虚拟式未完成过去时',
    level: 'B2',
    kind: 'simple',
    usage: '传统时态配合中用于过去主句后的虚拟式；现代法语几乎只作文学识别。',
    formation: '以简单过去时词干为基础；第三人称单数常见 -ât / -ît / -ût，其余使用 -sse、-sses、-ssions、-ssiez、-ssent。',
    contrast: '现代口语和大多数书面语通常用虚拟式现在时替代。',
    register: '文学语体 · 识别优先',
    example: 'Il fallait qu’il finît avant la nuit.',
  },
  {
    key: 'subjonctif plus-que-parfait',
    group: 'subjonctif',
    label: 'Plus-que-parfait',
    labelZh: '虚拟式愈过去时',
    level: 'B2',
    kind: 'compound',
    usage: '在文学语体中表达先于过去主句的虚拟动作。',
    formation: 'avoir / être 的虚拟式未完成过去时 + 过去分词。',
    contrast: '传统上曾称“条件式过去时第二形式”；现代语法通常仍按虚拟式分析。',
    register: '文学语体 · 识别优先',
    example: 'Il regrettait qu’elle eût fini si tard.',
  },
]

const imperatif: VerbTenseDefinition[] = [
  {
    key: 'impératif présent',
    group: 'imperatif',
    label: 'Présent',
    labelZh: '命令式现在时',
    level: 'A1',
    kind: 'simple',
    usage: '用于命令、建议、邀请或操作步骤，只使用 tu、nous、vous 三个人称且省略主语。',
    formation: '通常取相应现在时形式；第一组动词 tu 形式一般不写词尾 -s。',
    contrast: '与不定式指令相比，命令式直接面向具体听者，语气更有人际指向。',
    register: '口语、说明与指令高频',
    example: 'Finis ce chapitre avant midi.',
  },
  {
    key: 'impératif passé',
    group: 'imperatif',
    label: 'Passé',
    labelZh: '命令式过去时',
    level: 'B2',
    kind: 'compound',
    usage: '要求某动作在指定未来节点之前已经完成。',
    formation: 'avoir / être 的命令式现在时 + 过去分词。',
    contrast: '命令式现在时要求做某事；命令式过去时强调截止点前完成。',
    register: '较少见 · 正式指令',
    example: 'Aie fini ce chapitre avant midi.',
  },
]

const infinitif: VerbTenseDefinition[] = [
  {
    key: 'infinitif présent',
    group: 'infinitif',
    label: 'Présent',
    labelZh: '不定式现在时',
    level: 'A1',
    kind: 'nonfinite',
    usage: '给动作命名，置于另一动词或介词之后，也用于面向不特定读者的说明。',
    formation: '词典形式；本身不标记人称。',
    contrast: '与命令式区分：不定式指令更中性、泛化，命令式直接面向听者。',
    register: '所有语体高频',
    example: 'Je préfère finir maintenant.',
  },
  {
    key: 'infinitif passé',
    group: 'infinitif',
    label: 'Passé',
    labelZh: '不定式过去时',
    level: 'B1',
    kind: 'compound',
    usage: '表达先于主句动作、已经完成的不定式动作。',
    formation: 'avoir / être 的不定式 + 过去分词。',
    contrast: '不定式现在时表达同时或随后；不定式过去时表达先行与完成。',
    register: '口语与书面语常用',
    example: 'Après avoir fini, je suis sorti.',
  },
]

const participe: VerbTenseDefinition[] = [
  {
    key: 'participe présent',
    group: 'participe',
    label: 'Présent',
    labelZh: '现在分词',
    level: 'B1',
    kind: 'nonfinite',
    usage: '压缩表达与主句同时发生的主动动作；作动词形式时通常不变化。',
    formation: '通常由 nous 现在时去掉 -ons，再加 -ant。',
    contrast: '与动形容词区分：现在分词不配合，动形容词会随名词性数变化。',
    register: '书面语较常见',
    example: 'Finissant son travail, elle a fermé l’ordinateur.',
  },
  {
    key: 'participe passé',
    group: 'participe',
    label: 'Passé',
    labelZh: '过去分词',
    level: 'A2',
    kind: 'nonfinite',
    usage: '构成复合时态和被动态，也可作为形容词；配合规则取决于助动词和句法。',
    formation: '第一组常为 -é，第二组常为 -i；第三组需逐词掌握。',
    contrast: '不要把过去分词与不定式混淆；être 与 avoir 的配合条件不同。',
    register: '所有语体高频',
    example: 'Le travail fini, elle est partie.',
  },
  {
    key: 'participe présent composé',
    group: 'participe',
    label: 'Présent composé',
    labelZh: '现在复合分词',
    level: 'B2',
    kind: 'compound',
    usage: '表达先于主句并已完成的动作，通常与主句共享逻辑主语。',
    formation: 'ayant / étant + 过去分词。',
    contrast: '现在分词强调同时；复合分词强调先行和完成。',
    register: '正式书面语',
    example: 'Ayant fini son travail, elle est partie.',
  },
  {
    key: 'participe passé composé',
    group: 'participe',
    label: 'Passé composé',
    labelZh: '过去复合分词',
    level: 'B2',
    kind: 'compound',
    usage: '极少见地表达已经完成的复合分词；主要用于完整范式识别，而不是日常主动产出。',
    formation: '助动词的过去分词 eu / été + 主要动词过去分词。',
    contrast: '现代使用中通常改写为现在复合分词或完整从句；本模块以识别为主。',
    register: '罕见正式语体 · 识别优先',
    example: 'Forme de paradigme rare : eu fini.',
  },
]

const gerondif: VerbTenseDefinition[] = [
  {
    key: 'gérondif présent',
    group: 'gerondif',
    label: 'Présent',
    labelZh: '副动词现在式',
    level: 'B1',
    kind: 'nonfinite',
    usage: '表达与主句同主语的同时动作、方式、条件或原因。',
    formation: 'en + 现在分词。',
    contrast: '必须检查与主句的逻辑主语一致；否则会产生悬垂结构。',
    register: '口语与书面语常用',
    example: 'Elle apprend en finissant ses exercices.',
  },
  {
    key: 'gérondif passé',
    group: 'gerondif',
    label: 'Passé',
    labelZh: '副动词过去式',
    level: 'B2',
    kind: 'compound',
    usage: '表达与主句同主语、先于主句并已经完成的动作。',
    formation: 'en ayant / en étant + 过去分词。',
    contrast: '副动词现在式表达同时；过去式表达先行与完成。',
    register: '较正式书面语',
    example: 'En ayant fini tôt, elle a pu sortir.',
  },
]

export const VERB_TENSE_GROUPS: VerbTenseGroup[] = [
  { key: 'indicatif', label: 'Indicatif', labelZh: '直陈式', description: '把动作作为事实、事件或时间关系来组织。', tenses: indicatif },
  { key: 'conditionnel', label: 'Conditionnel', labelZh: '条件式', description: '表达假设、礼貌、保留信息与过去视角的未来。', tenses: conditionnel },
  { key: 'subjonctif', label: 'Subjonctif', labelZh: '虚拟式', description: '表达必要、愿望、情绪、怀疑和未确认的可能性。', tenses: subjonctif },
  { key: 'imperatif', label: 'Impératif', labelZh: '命令式', description: '直接组织命令、建议、邀请与截止要求。', tenses: imperatif },
  { key: 'infinitif', label: 'Infinitif', labelZh: '不定式', description: '不标人称地给动作命名，并建立先后关系。', tenses: infinitif },
  { key: 'participe', label: 'Participe', labelZh: '分词', description: '连接动作、性质与复合时态，并处理配合。', tenses: participe },
  { key: 'gerondif', label: 'Gérondif', labelZh: '副动词', description: '压缩表达同主语的方式、条件、同时或先行动作。', tenses: gerondif },
]

export const VERB_TENSES = VERB_TENSE_GROUPS.flatMap((group) => group.tenses)

export const VERB_TENSE_BY_KEY = new Map(VERB_TENSES.map((tense) => [tense.key, tense]))

export const TEMPORAL_PERIPHRASES = [
  {
    label: 'Futur proche',
    labelZh: '近期将来构式',
    formula: 'aller au présent + infinitif',
    example: 'Je vais finir.',
  },
  {
    label: 'Passé récent',
    labelZh: '近期过去构式',
    formula: 'venir de + infinitif',
    example: 'Je viens de finir.',
  },
  {
    label: 'Présent progressif',
    labelZh: '进行强调构式',
    formula: 'être en train de + infinitif',
    example: 'Je suis en train de finir.',
  },
] as const
