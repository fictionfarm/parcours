// Parcours v2 path (docs/curriculum-v2.md was removed on 2026-11-06; see git history). All French texts here are
// original; Édito B2 audio is referenced by track number and read locally.

export type Scenario = 'recit' | 'film' | 'avis'

export interface Chunk {
  id: string
  fr: string
  zh: string
}

export type LessonInput =
  | { kind: 'text'; title: string; paragraphs: string[]; source: string }
  | { kind: 'edito'; track: number; hintZh: string }

export interface PathLesson {
  id: string
  stage: 1 | 2
  /** Stage I: week 1–3. Stage II: Édito unit 1–12. */
  block: number
  order: number
  scenario: Scenario
  title: string
  titleZh: string
  input: LessonInput
  chunks: Chunk[]
  prompt: { fr: string; zh: string; seconds: number }
  /** Used when Codex is unavailable; Codex follow-ups react to her answer. */
  followUps: string[]
  focus: string[]
  shift: { fr: string; zh: string }
  /** Short items written for this lesson's situation; drawn before generic rule items. */
  practice?: PracticeItem[]
}

export interface PracticeItem {
  ruleId: string
  prompt: string
  answer: string
  accept?: string[]
  why: string
}

export const SCENARIO_LABELS: Record<Scenario, string> = {
  recit: '讲述经历',
  film: '讲一部片子',
  avis: '为观点辩护',
}

const chunk = (id: string, fr: string, zh: string): Chunk => ({ id, fr, zh })

const stageOne: PathLesson[] = [
  {
    id: 'p1-01', stage: 1, block: 1, order: 1, scenario: 'recit',
    title: 'Un contretemps', titleZh: '一次意外',
    input: { kind: 'text', title: 'Le train de 8 h 12', source: 'Parcours 原创短段', paragraphs: [
      'Ce matin-là, il pleuvait et le quai était plein. J’attendais le train de 8 h 12 pour aller à un tournage.',
      'Au bout de vingt minutes, une voix a annoncé que le train était supprimé. J’ai dû appeler l’équipe pour prévenir que j’allais arriver en retard.',
      'Finalement, une collègue est venue me chercher en voiture. On a perdu une heure, mais on a pu filmer la scène avant la pluie.',
    ] },
    chunks: [
      chunk('p1-01-a', 'au bout de vingt minutes', '过了二十分钟'),
      chunk('p1-01-b', 'j’ai dû prévenir l’équipe', '我不得不通知团队'),
      chunk('p1-01-c', 'on a pu filmer la scène', '我们还是拍成了那场戏'),
    ],
    prompt: { fr: 'Racontez un contretemps récent : où vous étiez, ce qui s’est passé, et comment vous vous en êtes sorti·e.', zh: '讲一次最近的意外：当时在哪、发生了什么、怎么解决的。先交代背景，再按顺序讲事件。', seconds: 90 },
    followUps: ['Qu’est-ce que vous auriez pu faire autrement ?', 'Comment avez-vous réagi sur le moment ?'],
    focus: ['inf-after-verb', 'pc-imp'],
    shift: { fr: 'Racontez la même histoire à votre collègue, qui était fâché·e du retard.', zh: '把同一件事讲给因为你迟到而生气的同事听。' },
    practice: [
      { ruleId: "pc-imp", prompt: "Ce matin-là, il ___ et le quai était plein.（pleuvoir）", answer: "pleuvait", why: "天气是当时的背景，用未完成过去时 pleuvait。" },
      { ruleId: "inf-after-verb", prompt: "J’ai dû ___ l’équipe pour prévenir.（提示：j’appelle）", answer: "appeler", why: "devoir（j’ai dû）后面接不定式 appeler。" },
    ],
  },
  {
    id: 'p1-02', stage: 1, block: 1, order: 2, scenario: 'recit',
    title: 'Un départ', titleZh: '一次出发',
    input: { kind: 'text', title: 'Partir pour Lyon', source: 'Parcours 原创短段', paragraphs: [
      'Quand j’ai décidé de partir à Lyon, je ne connaissais personne là-bas. J’avais un petit sac et beaucoup de questions.',
      'Le premier soir, je suis allée au cinéma du quartier. La salle était presque vide, mais le film m’a donné envie de rester.',
      'Je me suis dit que je devais apprendre à vivre seule, sans tout prévoir à l’avance.',
    ] },
    chunks: [
      chunk('p1-02-a', 'j’ai décidé de partir', '我决定出发'),
      chunk('p1-02-b', 'ça m’a donné envie de rester', '这让我想留下来'),
      chunk('p1-02-c', 'sans tout prévoir à l’avance', '不把一切都提前计划好'),
    ],
    prompt: { fr: 'Parlez d’un départ important dans votre vie : pourquoi vous êtes parti·e, ce que vous avez ressenti, ce que ça a changé.', zh: '讲一次重要的出发：为什么走、当时的感受、它改变了什么。', seconds: 90 },
    followUps: ['Est-ce que vous referiez le même choix aujourd’hui ?', 'Qu’est-ce qui vous a le plus manqué au début ?'],
    focus: ['aux-etre', 'inf-after-verb'],
    shift: { fr: 'Racontez ce départ à quelqu’un qui hésite à partir à son tour.', zh: '讲给一个正在犹豫要不要出发的人听。' },
    practice: [
      { ruleId: "aux-etre", prompt: "Le premier soir, je ___ au cinéma du quartier.（aller，复合过去时，说话人是女性）", answer: "suis allée", accept: ["suis allé"], why: "aller 用 être；说话人是女性时分词加 e：je suis allée。" },
      { ruleId: "inf-after-verb", prompt: "J’ai décidé de ___ à Lyon.（提示：je pars）", answer: "partir", why: "décider de 后面接不定式 partir。" },
    ],
  },
  {
    id: 'p1-03', stage: 1, block: 1, order: 3, scenario: 'recit',
    title: 'Un malentendu', titleZh: '一次误会',
    input: { kind: 'text', title: 'Le mauvais rendez-vous', source: 'Parcours 原创短段', paragraphs: [
      'Mon client m’avait dit « jeudi », et j’avais compris « jeudi prochain ». Le mercredi soir, il m’a envoyé un message pour confirmer l’heure.',
      'J’ai paniqué : le matériel n’était pas prêt. J’ai passé la nuit à préparer les objectifs et à charger les batteries.',
      'Le lendemain, tout s’est bien passé, mais depuis, je répète toujours la date à voix haute.',
    ] },
    chunks: [
      chunk('p1-03-a', 'j’avais compris autre chose', '我理解成了别的'),
      chunk('p1-03-b', 'j’ai passé la nuit à préparer', '我花了一整夜准备'),
      chunk('p1-03-c', 'depuis, je…', '从那以后，我……'),
    ],
    prompt: { fr: 'Racontez un malentendu qui vous est arrivé. Qu’est-ce que chacun avait compris ?', zh: '讲一次误会：双方分别理解成了什么，后来怎么发现、怎么收场。', seconds: 90 },
    followUps: ['À votre avis, qui était responsable de ce malentendu ?', 'Qu’avez-vous appris de cette situation ?'],
    focus: ['pc-imp', 'tense-concord'],
    shift: { fr: 'Racontez la même scène du point de vue de l’autre personne.', zh: '换成对方的视角把这件事再讲一遍。' },
    practice: [
      { ruleId: "pc-imp", prompt: "J’___ « jeudi prochain », et le client parlait de ce jeudi.（comprendre）", answer: "avais compris", accept: ["ai compris"], why: "误会发生之前就已经理解错了，用愈过去时 j’avais compris 最准确；口语里 j’ai compris 也能接受。" },
      { ruleId: "tense-concord", prompt: "Il m’a dit qu’il ___ la confirmation le soir même.（envoyer，将来）", answer: "enverrait", why: "主句 il m’a dit 是过去时，从句里的「将来」变成条件式 enverrait。" },
    ],
  },
  {
    id: 'p1-04', stage: 1, block: 1, order: 4, scenario: 'recit',
    title: 'Un projet en cours', titleZh: '手头的一个项目',
    input: { kind: 'text', title: 'Une série de portraits', source: 'Parcours 原创短段', paragraphs: [
      'En ce moment, je travaille sur une série de portraits de commerçants de mon quartier. Je veux montrer les gens qui ouvrent avant tout le monde.',
      'Pour ne pas les déranger, je passe d’abord prendre un café avec eux. Je commence à photographier seulement quand ils oublient l’appareil.',
      'Si tout va bien, j’aimerais exposer la série au printemps.',
    ] },
    chunks: [
      chunk('p1-04-a', 'en ce moment, je travaille sur…', '我现在在做……'),
      chunk('p1-04-b', 'pour ne pas les déranger', '为了不打扰他们'),
      chunk('p1-04-c', 'si tout va bien, j’aimerais…', '如果顺利，我想……'),
    ],
    prompt: { fr: 'Présentez un projet sur lequel vous travaillez : le sujet, votre méthode, et ce que vous espérez.', zh: '介绍你手头的一个项目：主题、你的做法、你希望达到什么。', seconds: 120 },
    followUps: ['Quelle est la plus grande difficulté de ce projet ?', 'Pourquoi ce sujet vous intéresse-t-il ?'],
    focus: ['inf-after-verb', 'relative-pronoun'],
    shift: { fr: 'Présentez ce projet à quelqu’un qui pourrait le financer.', zh: '把这个项目介绍给可能出资的人。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Je commence à ___ seulement quand ils oublient l’appareil.（提示：je photographie）", answer: "photographier", why: "commencer à 后面接不定式 photographier。" },
      { ruleId: "relative-pronoun", prompt: "Ce sont des gens ___ j’admire le courage.", answer: "dont", why: "admirer le courage de ces gens：de + 关系代词合成 dont。" },
    ],
  },
  {
    id: 'p1-05', stage: 1, block: 1, order: 5, scenario: 'recit',
    title: 'Bilan de la semaine', titleZh: '一周小结',
    input: { kind: 'text', title: 'Une semaine chargée', source: 'Parcours 原创短段', paragraphs: [
      'Cette semaine a été chargée : deux tournages, un montage à finir et un rendez-vous chez le médecin que j’avais repoussé.',
      'Le plus difficile, ce n’était pas le travail, c’était de trouver du temps pour moi. Je n’ai pas réussi à aller nager une seule fois.',
      'La semaine prochaine, je vais essayer de bloquer deux soirs sans écran.',
    ] },
    chunks: [
      chunk('p1-05-a', 'le plus difficile, c’était de…', '最难的是……'),
      chunk('p1-05-b', 'je n’ai pas réussi à…', '我没能……'),
      chunk('p1-05-c', 'je vais essayer de…', '我打算试着……'),
    ],
    prompt: { fr: 'Faites le bilan de votre semaine : ce qui s’est bien passé, ce qui a été difficile, ce que vous allez changer.', zh: '给这一周做个小结：顺利的、困难的、下周要改变的。', seconds: 120 },
    followUps: ['Qu’est-ce qui vous empêche de changer cette habitude ?', 'Comment allez-vous vérifier que ça marche ?'],
    focus: ['inf-after-verb', 'pc-imp'],
    shift: { fr: 'Racontez cette semaine comme si vous l’expliquiez à votre mère.', zh: '像讲给妈妈听一样再讲一遍。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Je n’ai pas réussi à ___ une seule fois.（提示：je nage）", answer: "nager", why: "réussir à 后面接不定式 nager。" },
      { ruleId: "inf-after-verb", prompt: "La semaine prochaine, je vais ___ deux soirs sans écran.（提示：je bloque）", answer: "bloquer", why: "aller 表示近将来，后面接不定式 bloquer。" },
    ],
  },
  {
    id: 'p1-06', stage: 1, block: 2, order: 1, scenario: 'film',
    title: 'Une scène', titleZh: '复述一场戏',
    input: { kind: 'text', title: 'La fenêtre', source: 'Parcours 原创短段', paragraphs: [
      'Dans cette scène, une mère reste longtemps à la fenêtre. On ne voit pas ce qu’elle regarde ; on entend seulement la pluie et une radio lointaine.',
      'La caméra ne bouge pas. Au bout de cinq minutes, elle se retourne, et l’on comprend qu’elle attendait quelqu’un qui ne viendra pas.',
      'Il n’y a presque pas de dialogue, et pourtant c’est la scène dont tout le monde se souvient.',
    ] },
    chunks: [
      chunk('p1-06-a', 'la caméra ne bouge pas', '镜头一动不动'),
      chunk('p1-06-b', 'on comprend que…', '我们明白了……'),
      chunk('p1-06-c', 'la scène dont tout le monde se souvient', '大家都记得的那场戏'),
    ],
    prompt: { fr: 'Racontez une scène de film qui vous a marqué·e : ce qu’on voit, ce qu’on entend, ce qu’on comprend.', zh: '复述一场让你印象深刻的戏：画面里有什么、听到什么、观众明白了什么。', seconds: 90 },
    followUps: ['Pourquoi cette scène fonctionne-t-elle sans dialogue ?', 'Qu’est-ce que le réalisateur a choisi de ne pas montrer ?'],
    focus: ['relative-pronoun', 'pc-imp'],
    shift: { fr: 'Racontez cette scène à quelqu’un qui n’a pas vu le film et qui n’aime pas les films lents.', zh: '讲给一个没看过、也不喜欢慢节奏电影的人听。' },
    practice: [
      { ruleId: "relative-pronoun", prompt: "C’est la scène ___ tout le monde se souvient.", answer: "dont", why: "se souvenir de qqch：de + 关系代词合成 dont。" },
      { ruleId: "pc-imp", prompt: "La mère ___ à la fenêtre depuis cinq minutes quand elle s’est retournée.（rester）", answer: "restait", why: "她「一直站在窗边」是背景，被「转过身」这个事件打断，用未完成过去时 restait。" },
    ],
  },
  {
    id: 'p1-07', stage: 1, block: 2, order: 2, scenario: 'film',
    title: 'Décrire une image', titleZh: '描述一帧画面',
    input: { kind: 'text', title: 'Au premier plan', source: 'Parcours 原创短段', paragraphs: [
      'Au premier plan, un homme est assis sur un banc, de dos. À l’arrière-plan, la ville est floue, comme effacée par la brume.',
      'La lumière vient de la gauche et découpe son épaule. Tout le reste est dans l’ombre.',
      'C’est une image qui parle de solitude, mais sans tristesse : on a l’impression qu’il a choisi d’être là.',
    ] },
    chunks: [
      chunk('p1-07-a', 'au premier plan / à l’arrière-plan', '前景 / 背景'),
      chunk('p1-07-b', 'la lumière vient de…', '光从……来'),
      chunk('p1-07-c', 'on a l’impression que…', '给人的感觉是……'),
    ],
    prompt: { fr: 'Décrivez une photo ou un plan que vous aimez : la composition, la lumière, et l’impression que ça donne.', zh: '描述一张你喜欢的照片或一个镜头：构图、光线、它给人的感觉。', seconds: 90 },
    followUps: ['Qu’est-ce qui changerait si la lumière venait d’ailleurs ?', 'Pourquoi avoir mis le personnage de dos ?'],
    focus: ['relative-pronoun', 'elision'],
    shift: { fr: 'Décrivez cette image à quelqu’un qui ne peut pas la voir, au téléphone.', zh: '在电话里把这张图描述给看不到它的人。' },
    practice: [
      { ruleId: "relative-pronoun", prompt: "C’est une image ___ je regarde souvent.", answer: "que", why: "image 是 regarder 的直接宾语，用 que。" },
      { ruleId: "elision", prompt: "On a l’impression ___ il a choisi d’être là.", answer: "qu’", accept: ["qu'"], why: "que 在元音开头的 il 前省音：qu’il。" },
    ],
  },
  {
    id: 'p1-08', stage: 1, block: 2, order: 3, scenario: 'film',
    title: 'Pourquoi j’aime ce film', titleZh: '我为什么喜欢这部片',
    input: { kind: 'text', title: 'Un film lent', source: 'Parcours 原创短段', paragraphs: [
      'Beaucoup de gens trouvent ce film ennuyeux. Je les comprends : il ne se passe presque rien pendant la première heure.',
      'Mais c’est justement ce rythme qui m’a touchée. Le film prend le temps de regarder les gens travailler, attendre, se taire.',
      'Je pense qu’un film peut nous apprendre à regarder autrement, à condition qu’on accepte de ralentir.',
    ] },
    chunks: [
      chunk('p1-08-a', 'je les comprends, mais…', '我理解他们，但是……'),
      chunk('p1-08-b', 'c’est justement… qui m’a touchée', '恰恰是……打动了我'),
      chunk('p1-08-c', 'à condition qu’on accepte de…', '前提是我们愿意……'),
    ],
    prompt: { fr: 'Un ami trouve votre film préféré ennuyeux. Défendez-le : reconnaissez d’abord son point de vue, puis donnez deux raisons précises.', zh: '朋友觉得你最喜欢的片子很无聊。先承认他的感受，再给两个具体理由为它辩护。', seconds: 90 },
    followUps: ['Est-ce qu’un film doit forcément divertir ?', 'Quel moment précis lui montreriez-vous pour le convaincre ?'],
    focus: ['inf-after-verb', 'tense-concord'],
    shift: { fr: 'Défendez le même film devant un public d’étudiants en cinéma.', zh: '在电影专业学生面前为同一部片辩护。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Un film peut nous apprendre à ___ autrement.（提示：nous regardons）", answer: "regarder", why: "apprendre à 后面接不定式 regarder。" },
      { ruleId: "tense-concord", prompt: "J’ai trouvé que ce rythme ___ juste.（être）", answer: "était", why: "主句 j’ai trouvé 是过去时，从句退到未完成过去时 était。" },
    ],
  },
  {
    id: 'p1-09', stage: 1, block: 2, order: 4, scenario: 'film',
    title: 'Le métier d’image', titleZh: '讲自己的影像工作',
    input: { kind: 'text', title: 'Ce que je fais', source: 'Parcours 原创短段', paragraphs: [
      'Mon travail, c’est de raconter avec des images. Parfois je filme, parfois je photographie, et souvent je monte.',
      'Ce que je préfère, c’est le moment où l’on trouve le bon cadre : tout devient évident, comme si l’image existait déjà.',
      'Le plus dur, c’est de convaincre un client qu’une image simple peut être plus forte qu’un effet spectaculaire.',
    ] },
    chunks: [
      chunk('p1-09-a', 'mon travail, c’est de…', '我的工作是……'),
      chunk('p1-09-b', 'ce que je préfère, c’est…', '我最喜欢的是……'),
      chunk('p1-09-c', 'convaincre quelqu’un que…', '说服某人……'),
    ],
    prompt: { fr: 'Expliquez votre métier à quelqu’un qui ne connaît rien à l’image : ce que vous faites, ce que vous aimez, ce qui est difficile.', zh: '向一个完全不懂影像的人解释你的工作：做什么、喜欢什么、难在哪。', seconds: 120 },
    followUps: ['Comment savez-vous qu’une image est réussie ?', 'Qu’est-ce que l’intelligence artificielle change dans votre travail ?'],
    focus: ['relative-pronoun', 'inf-after-verb'],
    shift: { fr: 'Expliquez votre métier à un enfant de dix ans.', zh: '向一个十岁的孩子解释你的工作。' },
    practice: [
      { ruleId: "relative-pronoun", prompt: "Ce que je préfère, c’est le moment ___ on trouve le bon cadre.", answer: "où", why: "moment 表示时间，关系代词用 où：le moment où…" },
      { ruleId: "inf-after-verb", prompt: "Le plus dur, c’est de ___ un client.（提示：je convaincs）", answer: "convaincre", why: "c’est de 后面接不定式 convaincre。" },
    ],
  },
  {
    id: 'p1-10', stage: 1, block: 2, order: 5, scenario: 'film',
    title: 'Conseiller un film', titleZh: '推荐一部片',
    input: { kind: 'text', title: 'À voir en salle', source: 'Parcours 原创短段', paragraphs: [
      'Si vous ne devez voir qu’un film ce mois-ci, allez voir celui-là, et allez-y en salle.',
      'L’histoire est simple : deux sœurs qui ne se parlent plus doivent vider la maison de leur père. Ce n’est pas triste, c’est souvent drôle.',
      'Ceux qui aiment les dialogues précis vont l’adorer ; ceux qui attendent de l’action risquent de s’ennuyer.',
    ] },
    chunks: [
      chunk('p1-10-a', 'si vous ne devez voir qu’un film', '如果你只看一部'),
      chunk('p1-10-b', 'ceux qui aiment… vont l’adorer', '喜欢……的人会爱上它'),
      chunk('p1-10-c', 'risquent de s’ennuyer', '可能会觉得无聊'),
    ],
    prompt: { fr: 'Conseillez un film à un groupe d’amis : l’histoire en deux phrases, pour qui il est fait, et pour qui il ne l’est pas.', zh: '向一群朋友推荐一部片：两句话讲故事，适合谁、不适合谁。', seconds: 90 },
    followUps: ['Pourquoi faut-il le voir en salle plutôt qu’en streaming ?', 'Quel film lui ressemble ?'],
    focus: ['ceux-celui', 'inf-after-verb'],
    shift: { fr: 'Déconseillez ce même film à quelqu’un qui a des goûts très différents des vôtres.', zh: '向口味和你很不一样的人「劝退」这部片。' },
    practice: [
      { ruleId: "ceux-celui", prompt: "___ qui aiment les dialogues précis vont l’adorer.", answer: "Ceux", why: "后面的 aiment 是复数，指一群人，用 ceux。" },
      { ruleId: "inf-after-verb", prompt: "Ceux qui attendent de l’action risquent de s’___.（提示：ils s’ennuient）", answer: "ennuyer", why: "risquer de 后面接不定式；代词式动词保留 se：risquer de s’ennuyer。" },
    ],
  },
  {
    id: 'p1-11', stage: 1, block: 3, order: 1, scenario: 'avis',
    title: 'Donner son avis', titleZh: '说出看法',
    input: { kind: 'text', title: 'Les écrans au dîner', source: 'Parcours 原创短段', paragraphs: [
      'Dans certaines familles, les téléphones sont interdits pendant le dîner. Pour les uns, c’est une règle de bon sens ; pour les autres, c’est une contrainte inutile.',
      'Ceux qui défendent la règle disent qu’on ne se parle plus. Ceux qui la critiquent répondent qu’on peut très bien discuter d’une vidéo ensemble.',
      'Au fond, la question n’est peut-être pas l’écran, mais ce qu’on en fait.',
    ] },
    chunks: [
      chunk('p1-11-a', 'pour les uns… pour les autres…', '有些人认为……另一些人认为……'),
      chunk('p1-11-b', 'au fond, la question n’est pas… mais…', '说到底，问题不在于……而在于……'),
      chunk('p1-11-c', 'je suis plutôt d’accord avec…', '我比较同意……'),
    ],
    prompt: { fr: 'Faut-il interdire les téléphones pendant les repas ? Donnez votre avis avec deux arguments et un exemple personnel.', zh: '吃饭时该不该禁止手机？给出看法、两个论据和一个自己的例子。', seconds: 120 },
    followUps: ['Et pour les enfants, est-ce différent ?', 'Que répondriez-vous à quelqu’un qui dit que c’est une question de liberté ?'],
    focus: ['inf-after-verb', 'ceux-celui'],
    shift: { fr: 'Défendez maintenant la position contraire, aussi sérieusement que possible.', zh: '现在尽量认真地为相反的立场辩护。' },
    practice: [
      { ruleId: "verb-preposition", prompt: "On peut très bien discuter ___ une vidéo ensemble.", answer: "d’", accept: ["d'", "de"], why: "discuter de qqch，de 在元音前省音成 d’。" },
      { ruleId: "ceux-celui", prompt: "___ qui défendent la règle disent qu’on ne se parle plus.", answer: "Ceux", why: "défendent 是复数，用 ceux。" },
    ],
  },
  {
    id: 'p1-12', stage: 1, block: 3, order: 2, scenario: 'avis',
    title: 'Nuancer', titleZh: '把话说得有分寸',
    input: { kind: 'text', title: 'Le télétravail', source: 'Parcours 原创短段', paragraphs: [
      'Le télétravail a d’abord semblé une libération. On gagnait du temps, on travaillait au calme, on voyait davantage ses proches.',
      'Certes, ces avantages sont réels. Toutefois, beaucoup de salariés disent aujourd’hui qu’ils se sentent isolés et qu’ils ont du mal à séparer travail et vie privée.',
      'Il me semble que la solution n’est ni tout au bureau, ni tout à la maison.',
    ] },
    chunks: [
      chunk('p1-12-a', 'certes… toutefois…', '诚然……然而……'),
      chunk('p1-12-b', 'ils ont du mal à…', '他们很难……'),
      chunk('p1-12-c', 'il me semble que…', '在我看来……'),
    ],
    prompt: { fr: 'Le télétravail : progrès ou piège ? Prenez position, mais reconnaissez au moins une limite de votre propre point de vue.', zh: '远程办公：进步还是陷阱？表明立场，同时承认你自己观点的至少一个局限。', seconds: 120 },
    followUps: ['Dans votre métier, est-ce possible de travailler à distance ?', 'Qui profite le plus de cette situation ?'],
    focus: ['tense-concord', 'inf-after-verb'],
    shift: { fr: 'Expliquez votre position à un patron qui veut supprimer le télétravail.', zh: '向一个想取消远程办公的老板解释你的立场。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Ils ont du mal à ___ travail et vie privée.（提示：ils séparent）", answer: "séparer", why: "avoir du mal à 后面接不定式 séparer。" },
      { ruleId: "tense-concord", prompt: "Beaucoup de salariés ont dit qu’ils se ___ isolés.（sentir）", answer: "sentaient", why: "主句 ont dit 是过去时，从句的现在时退成未完成过去时 se sentaient。" },
    ],
  },
  {
    id: 'p1-13', stage: 1, block: 3, order: 3, scenario: 'avis',
    title: 'Réagir à un fait', titleZh: '对一条新闻作出反应',
    input: { kind: 'text', title: 'Une salle qui ferme', source: 'Parcours 原创短段', paragraphs: [
      'Le dernier cinéma indépendant de la ville va fermer en janvier. Le propriétaire veut transformer le bâtiment en bureaux.',
      'Une pétition a déjà réuni trois mille signatures. Les habitants proposent que la mairie rachète le lieu pour en faire un centre culturel.',
      'La mairie répond qu’elle n’a pas les moyens de financer le projet seule.',
    ] },
    chunks: [
      chunk('p1-13-a', 'une pétition a réuni… signatures', '一份请愿书征集到……个签名'),
      chunk('p1-13-b', 'en faire un centre culturel', '把它改成文化中心'),
      chunk('p1-13-c', 'avoir les moyens de…', '有能力（财力）做……'),
    ],
    prompt: { fr: 'Le cinéma de votre quartier va fermer. Réagissez : que faudrait-il faire, et qui devrait payer ?', zh: '你家附近的电影院要关了。表达你的反应：该怎么办，谁来出钱？', seconds: 120 },
    followUps: ['Pourquoi la mairie devrait-elle s’en occuper plutôt que des entreprises privées ?', 'Est-ce que ce cinéma est vraiment utile si peu de gens y vont ?'],
    focus: ['inf-after-verb', 'verb-preposition'],
    shift: { fr: 'Présentez votre proposition au maire en trois phrases.', zh: '用三句话向市长提出你的方案。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "La mairie n’a pas les moyens de ___ le projet seule.（提示：elle finance）", answer: "financer", why: "avoir les moyens de 后面接不定式 financer。" },
      { ruleId: "verb-preposition", prompt: "Les habitants tiennent beaucoup ___ cette salle.", answer: "à", why: "tenir à qqch（珍视、在乎）：tenir à cette salle。" },
    ],
  },
  {
    id: 'p1-14', stage: 1, block: 3, order: 4, scenario: 'avis',
    title: 'Proposer une solution', titleZh: '提出解决方案',
    input: { kind: 'text', title: 'La rue encombrée', source: 'Parcours 原创短段', paragraphs: [
      'Dans ma rue, les embouteillages ne viennent pas seulement du nombre de voitures. Une des deux voies est souvent occupée par des véhicules stationnés.',
      'Élargir la rue coûterait cher et prendrait des années. Il serait plus simple de mieux contrôler le stationnement.',
      'Je propose donc de tester cette solution pendant six mois avant de lancer des travaux.',
    ] },
    chunks: [
      chunk('p1-14-a', 'ne viennent pas seulement de…', '不仅仅来自……'),
      chunk('p1-14-b', 'il serait plus simple de…', '……会更简单'),
      chunk('p1-14-c', 'je propose de tester… avant de…', '我建议先试……再……'),
    ],
    prompt: { fr: 'Choisissez un problème concret de votre ville et proposez une solution réaliste, en expliquant pourquoi elle vaut mieux que l’alternative.', zh: '选一个你所在城市的具体问题，提出一个现实的方案，并说明它为什么比另一种方案好。', seconds: 150 },
    followUps: ['Combien de temps faudrait-il pour voir des résultats ?', 'Qui risque de s’opposer à votre proposition ?'],
    focus: ['inf-after-verb', 'relative-pronoun'],
    shift: { fr: 'Répondez à un voisin qui pense que votre solution ne servira à rien.', zh: '回应一位认为你的方案没用的邻居。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Il serait plus simple de mieux ___ le stationnement.（提示：on contrôle）", answer: "contrôler", why: "il serait plus simple de 后面接不定式 contrôler。" },
      { ruleId: "inf-after-verb", prompt: "Je propose de tester cette solution avant de ___ des travaux.（提示：on lance）", answer: "lancer", why: "avant de 后面接不定式 lancer。" },
    ],
  },
  {
    id: 'p1-15', stage: 1, block: 3, order: 5, scenario: 'avis',
    title: 'Premier monologue', titleZh: '第一次完整独白',
    input: { kind: 'text', title: 'Les robots au travail', source: 'Parcours 原创短段', paragraphs: [
      'Dans les usines, puis dans les bureaux, les machines remplacent peu à peu certaines tâches humaines.',
      'Pour les uns, c’est la fin de nombreux métiers ; pour les autres, c’est l’occasion de se former et de faire un travail plus intéressant.',
      'Une chose est sûre : ceux qui ne peuvent pas se former risquent de rester sur le bord de la route.',
    ] },
    chunks: [
      chunk('p1-15-a', 'peu à peu', '逐渐'),
      chunk('p1-15-b', 'c’est l’occasion de se former', '这是一个进修的机会'),
      chunk('p1-15-c', 'rester sur le bord de la route', '被落下'),
    ],
    prompt: { fr: 'La robotisation menace-t-elle l’emploi ? Faites un exposé de trois minutes : introduction, deux parties, conclusion.', zh: '机器人化会威胁就业吗？做一个三分钟的独白：引言、两个部分、结论。上次这个题你讲了 3′27，这次先求结构完整。', seconds: 180 },
    followUps: ['Quels métiers ne pourront jamais être remplacés, selon vous ?', 'Qui doit payer la formation des travailleurs ?'],
    focus: ['inf-after-verb', 'ceux-celui'],
    shift: { fr: 'Résumez votre position en trente secondes pour un journaliste pressé.', zh: '给一个赶时间的记者用三十秒概括你的立场。' },
    practice: [
      { ruleId: "inf-after-verb", prompt: "Ceux qui ne peuvent pas se ___ risquent de rester sur le bord de la route.（提示：ils se forment）", answer: "former", why: "pouvoir 后面接不定式；代词式动词保留 se：ne peuvent pas se former。这正是你 2025 年口语报告里最集中的错误类型。" },
      { ruleId: "ceux-celui", prompt: "___ qui ne peuvent pas se former risquent de rester sur le bord de la route.", answer: "Ceux", why: "peuvent 是复数，用 ceux。" },
    ],
  },
]

interface UnitSeed {
  unit: number
  title: string
  titleZh: string
  tracks: number[]
  focus: string[]
  prompts: string[]
}

const units: UnitSeed[] = [
  { unit: 1, title: 'Se mettre au vert', titleZh: '生态', tracks: [1, 2, 3], focus: ['inf-after-verb', 'tense-concord'], prompts: [
    'Les petits gestes écologiques servent-ils vraiment à quelque chose ?',
    'Faut-il interdire les vols courts quand le train existe ?',
    'L’écologie doit-elle passer par des obligations ou par l’éducation ?',
    'Racontez un changement écologique que vous avez fait, ou que vous avez abandonné.',
    'Un voisin ne trie pas ses déchets. Que lui dites-vous ?',
  ] },
  { unit: 2, title: 'Être ou avoir ?', titleZh: '消费', tracks: [6, 8, 9, 10], focus: ['verb-preposition', 'inf-after-verb'], prompts: [
    'Peut-on vraiment consommer moins dans une ville comme la vôtre ?',
    'La mode rapide devrait-elle être taxée ?',
    'Racontez un achat que vous avez regretté.',
    'Faut-il se méfier des marques qui se disent responsables ?',
    'Un mois sans supermarché : défi utile ou privilège ?',
  ] },
  { unit: 3, title: 'Chercher sa voie', titleZh: '教育与工作', tracks: [14, 15, 16], focus: ['inf-after-verb', 'relative-pronoun'], prompts: [
    'Les diplômes protègent-ils encore du chômage ?',
    'Faut-il choisir un métier par passion ou par sécurité ?',
    'Racontez le moment où vous avez choisi votre voie.',
    'Les grandes écoles devraient-elles imposer la mixité sociale ?',
    'Si vous pouviez recommencer vos études, que changeriez-vous ?',
  ] },
  { unit: 4, title: 'Être connecté ou ne pas être', titleZh: '数字生活', tracks: [19, 21, 22], focus: ['tense-concord', 'inf-after-verb'], prompts: [
    'Le téléphone nous rend-il plus seuls ?',
    'Faut-il interdire les écrans aux enfants de moins de six ans ?',
    'Racontez une journée où vous n’avez pas eu accès à Internet.',
    'Les réseaux sociaux sont-ils utiles pour un artiste ?',
    'Qui est responsable de l’addiction aux écrans : l’utilisateur ou les plateformes ?',
  ] },
  { unit: 5, title: 'Histoire au passé et au présent', titleZh: '历史与迁移', tracks: [25, 26, 27, 28], focus: ['pc-imp', 'tense-concord'], prompts: [
    'Faut-il reconstruire les monuments à l’identique ?',
    'Racontez l’histoire d’une personne de votre famille qui a quitté sa ville.',
    'Que gagne une société quand elle accueille des immigrés ?',
    'Un lieu historique de votre ville a-t-il changé ? Racontez.',
    'Faut-il enseigner l’histoire des migrations à l’école ?',
  ] },
  { unit: 6, title: 'Lever l’ancre', titleZh: '旅行', tracks: [30, 31, 32, 33], focus: ['pc-imp', 'relative-pronoun'], prompts: [
    'Le tourisme de masse détruit-il les lieux qu’il aime ?',
    'Racontez un voyage qui ne s’est pas passé comme prévu.',
    'Peut-on voyager sans partir loin ?',
    'Faut-il limiter l’accès aux sites naturels trop visités ?',
    'Décrivez un lieu où vous aimeriez retourner, et pourquoi.',
  ] },
  { unit: 7, title: 'Le sens de l’actu', titleZh: '媒体', tracks: [36, 37], focus: ['relative-pronoun', 'tense-concord'], prompts: [
    'Comment vous informez-vous, et pourquoi faites-vous confiance à ces sources ?',
    'La radio a-t-elle encore un avenir ?',
    'Faut-il suivre l’actualité tous les jours ?',
    'Racontez une information qui s’est révélée fausse.',
    'Les dessins de presse ont-ils le droit de tout montrer ?',
  ] },
  { unit: 8, title: 'Prenez soin de vous !', titleZh: '健康', tracks: [39, 40], focus: ['inf-after-verb', 'verb-preposition'], prompts: [
    'Le rire peut-il soigner ?',
    'Faut-il rendre le sport obligatoire au travail ?',
    'Racontez une période où vous avez dû ralentir.',
    'Le corps est-il encore un tabou dans l’image publique ?',
    'Les applications de santé nous aident-elles ou nous surveillent-elles ?',
  ] },
  { unit: 9, title: 'La richesse en partage', titleZh: '社会', tracks: [43, 44, 45, 46], focus: ['relative-pronoun', 'ceux-celui'], prompts: [
    'Vivre ensemble dans un immeuble : quelles règles faut-il ?',
    'L’architecture peut-elle changer la vie d’un quartier ?',
    'Racontez un geste de solidarité dont vous avez été témoin.',
    'Faut-il obliger les riches à partager davantage ?',
    'Un bon voisin, c’est quoi pour vous ?',
  ] },
  { unit: 10, title: 'Parlez-vous français ?', titleZh: '语言', tracks: [49, 50, 52], focus: ['elision', 'inf-after-verb'], prompts: [
    'Faut-il corriger l’accent des étrangers ?',
    'Racontez un moment où le français vous a fait défaut.',
    'L’orthographe française devrait-elle être simplifiée ?',
    'Parler plusieurs langues change-t-il la manière de penser ?',
    'Que vous a appris le français sur vous-même ?',
  ] },
  { unit: 11, title: 'Jusqu’où irons-nous ?', titleZh: '科技', tracks: [54, 56, 57], focus: ['tense-concord', 'inf-after-verb'], prompts: [
    'Faut-il avoir peur de l’intelligence artificielle dans les métiers créatifs ?',
    'Qui doit nettoyer l’espace ?',
    'Racontez une technologie qui a changé votre travail.',
    'La technique doit-elle servir les animaux ?',
    'Dans dix ans, comment travaillerez-vous ?',
  ] },
  { unit: 12, title: 'La force des arts', titleZh: '艺术', tracks: [58, 59, 60], focus: ['relative-pronoun', 'tense-concord'], prompts: [
    'L’art peut-il soigner ?',
    'Un objet recyclé peut-il devenir une œuvre d’art ?',
    'Racontez une exposition qui vous a marqué·e.',
    'Les musées doivent-ils être gratuits ?',
    'Défendez une œuvre que tout le monde déteste.',
  ] },
]

const stageTwo: PathLesson[] = units.flatMap((unit) => unit.prompts.map((prompt, index): PathLesson => ({
  id: `p2-u${String(unit.unit).padStart(2, '0')}-${index + 1}`,
  stage: 2,
  block: unit.unit,
  order: index + 1,
  scenario: /^Racontez|^Décrivez/u.test(prompt) ? 'recit' : 'avis',
  title: unit.title,
  titleZh: unit.titleZh,
  input: { kind: 'edito', track: unit.tracks[index % unit.tracks.length], hintZh: `Édito B2 第 ${unit.unit} 单元音频：先听两遍，再看转录。` },
  chunks: [],
  prompt: { fr: prompt, zh: '先说立场，再展开两个论据和一个例子；最后用一句话收尾。', seconds: 150 + index * 15 },
  followUps: ['Pouvez-vous donner un exemple concret ?', 'Que répondriez-vous à quelqu’un qui pense le contraire ?'],
  focus: unit.focus,
  shift: { fr: 'Résumez votre position pour quelqu’un qui pense exactement le contraire.', zh: '给一个持完全相反观点的人概括你的立场。' },
})))

export const PATH_LESSONS: PathLesson[] = [...stageOne, ...stageTwo]

const lessonIndex = new Map(PATH_LESSONS.map((lesson, index) => [lesson.id, index]))

export function lessonById(id: string): PathLesson | undefined {
  const index = lessonIndex.get(id)
  return index === undefined ? undefined : PATH_LESSONS[index]
}

/** The first lesson not yet completed, in path order. */
export function nextLessonId(completedLessonIds: ReadonlySet<string>): string {
  return PATH_LESSONS.find((lesson) => !completedLessonIds.has(lesson.id))?.id ?? PATH_LESSONS[PATH_LESSONS.length - 1].id
}

export function stageLabel(lesson: PathLesson): string {
  return lesson.stage === 1
    ? `阶段 I · 重新开口 · 第 ${lesson.block} 周`
    : `阶段 II · Édito B2 第 ${lesson.block} 单元`
}
