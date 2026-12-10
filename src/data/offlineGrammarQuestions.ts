import type { ExerciseQuestion, Level } from '@/types/domain'

export interface OfflineGrammarQuestion extends ExerciseQuestion {
  level: Exclude<Level, 'diagnostic'>
  conceptKey: string
  difficulty: 1 | 2 | 3 | 4 | 5
  qualityStatus: 'validated'
  unitIds: string[]
}

interface QuestionSeed {
  id: string
  conceptKey: string
  type: ExerciseQuestion['type']
  prompt: string
  answer: string
  explanation: string
  options?: string[]
  acceptableAnswers?: string[]
}

const q = (
  id: string,
  conceptKey: string,
  type: ExerciseQuestion['type'],
  prompt: string,
  answer: string,
  explanation: string,
  options: string[] = [],
  acceptableAnswers: string[] = [],
): QuestionSeed => ({ id, conceptKey, type, prompt, answer, explanation, options, acceptableAnswers })

const pack = (
  unitIds: string[],
  level: OfflineGrammarQuestion['level'],
  difficulty: OfflineGrammarQuestion['difficulty'],
  seeds: QuestionSeed[],
): OfflineGrammarQuestion[] => seeds.map((seed) => ({
  ...seed,
  unitIds,
  level,
  difficulty,
  options: seed.options ?? [],
  acceptableAnswers: seed.acceptableAnswers ?? [],
  qualityStatus: 'validated',
  qualityIssues: [],
}))

export const OFFLINE_GRAMMAR_QUESTIONS: OfflineGrammarQuestion[] = [
  ...pack(['grammar-week-3'], 'A1', 1, [
    q('w03-article-amie', '定冠词与不定冠词', 'multiple-choice', "C'est ___ amie de Paul.", 'une', 'amie 是阴性单数，首次提到时使用不定冠词 une。', ['un', 'une', 'des', "de l'"]),
    q('w03-etre-plural', 'être / avoir / s’appeler', 'fill-blank', "用直陈式现在时填空：Paul et Léa ___ français.（être）", 'sont', '复数主语 Paul et Léa 对应 être 的第三人称复数 sont。'),
    q('w03-sappeler', 'être / avoir / s’appeler', 'fill-blank', "用直陈式现在时填空：Je ___ Camille.（s’appeler）", "m'appelle", 's’appeler 是代词式动词，je 现在时写作 je m’appelle。'),
  ]),
  ...pack(['grammar-week-4'], 'A1', 1, [
    q('w04-er-nous', '第一组动词现在时', 'fill-blank', "用直陈式现在时填空：Nous ___ à Lyon.（habiter）", 'habitons', '第一组动词 habiter 在 nous 后使用词尾 -ons。'),
    q('w04-est-ce-que', 'est-ce que', 'rewrite', '用 est-ce que 改写：Tu travailles demain.', 'Est-ce que tu travailles demain ?', '把 est-ce que 放在陈述句前即可构成一般疑问句。', [], ['Est-ce que tu travailles demain']),
    q('w04-negation', 'ne…pas', 'fill-blank', 'Il ___ parle pas allemand.', 'ne', 'ne…pas 包围变位动词；parle 以辅音开头，所以使用 ne。'),
  ]),
  ...pack(['grammar-week-5'], 'A1', 2, [
    q('w05-possessive', '主有形容词', 'multiple-choice', 'Marie cherche ___ clés.', 'ses', 'clés 是复数，第三人称单数物主使用 ses。', ['son', 'sa', 'ses', 'leur']),
    q('w05-agreement', '形容词性数配合', 'fill-blank', 'Elles sont ___.（sportif）', 'sportives', '形容词修饰阴性复数 elles，要使用 sportives。'),
    q('w05-pronominal', '代词式动词', 'fill-blank', "用直陈式现在时填空：Je ___ à sept heures.（se lever）", 'me lève', 'se lever 在 je 后需要反身代词 me，并变位为 lève。'),
  ]),
  ...pack(['grammar-week-6'], 'A1', 2, [
    q('w06-country', '国家与城市介词', 'multiple-choice', 'Elle habite ___ France.', 'en', '阴性国家 France 前使用介词 en。', ['à', 'au', 'en', 'aux']),
    q('w06-il-y-a', 'il y a', 'fill-blank', '___ une boulangerie près d’ici.（il y a）', 'Il y a', '表示“有、存在”使用固定结构 il y a。'),
    q('w06-aller', 'aller / venir / partir / rentrer', 'fill-blank', "用直陈式现在时填空：Nous ___ à Paris demain.（aller）", 'allons', 'aller 在 nous 现在时中变为 allons。'),
  ]),
  ...pack(['grammar-week-7'], 'A1', 2, [
    q('w07-partitive', '部分冠词', 'multiple-choice', 'Nous achetons ___ pain.', 'du', 'pain 是阳性不可数名词，肯定句中使用部分冠词 du。', ['du', 'de la', 'des', 'de']),
    q('w07-negative-de', '否定句后的 de', 'multiple-choice', "表达完全不喝咖啡（非对比否定）：Je ne bois pas ___ café.", 'de', '数量为零的否定句中，部分冠词通常变为 de。', ['du', 'de la', 'de', 'des']),
    q('w07-imperative', '命令式', 'rewrite', '改为肯定命令：Tu fermes la porte.', 'Ferme la porte.', '对 tu 使用第一组动词命令式时去掉主语，fermes 去掉词尾 s。', [], ['Ferme la porte']),
  ]),
  ...pack(['grammar-week-8'], 'A1', 2, [
    q('w08-demonstrative', '指示形容词', 'multiple-choice', '___ livre est intéressant.', 'Ce', 'livre 是阳性单数且以辅音开头，使用 ce。', ['Ce', 'Cet', 'Cette', 'Ces']),
    q('w08-cest', 'c’est / il est', 'multiple-choice', '用中性指示代词引出对 Marie 的评价：Marie ? ___ une excellente médecin.', "C'est", '题目要求用中性指示代词 ce 引出评价，ce 在 est 前省音为 c’。', ["C'est", 'Elle est', 'Il est', 'Ce sont']),
    q('w08-adjective-position', '形容词位置', 'fill-blank', "C'est une ___ maison.（beau）", 'belle', 'beau 的阴性形式是 belle，常见短形容词通常放在名词前。'),
  ]),
  ...pack(['grammar-week-9'], 'A1', 2, [
    q('w09-modal', 'pouvoir / devoir / vouloir', 'fill-blank', "用直陈式现在时填空：Tu ___ finir ce travail aujourd’hui.（devoir）", 'dois', 'devoir 在 tu 现在时中变为 dois，后接动词不定式。'),
    q('w09-near-future', '最近将来时', 'rewrite', '用最近将来时改写：Nous partons demain.', 'Nous allons partir demain.', '最近将来时由 aller 的现在时加动词不定式构成。'),
    q('w09-recent-past', '最近过去时', 'rewrite', "用 venir de + 不定式表达“她刚吃完饭”：Elle finit son repas.", 'Elle vient de finir son repas.', '最近过去时使用 venir de 加动词不定式。'),
  ]),
  ...pack(['grammar-week-10'], 'A1', 2, [
    q('w10-passe-compose', '复合过去时初步', 'fill-blank', "用复合过去时填空：Hier, j'___ ce film.（regarder）", 'ai regardé', 'regarder 的复合过去时使用 avoir：j’ai regardé。'),
    q('w10-time-marker', '时间标记', 'multiple-choice', "选择表示“昨天”的时间标记：___, nous sommes allés au musée.", 'Hier', '复合过去时叙述已完成事件，hier 是明确的过去时间标记。', ['Hier', 'Demain', 'D’habitude', 'Chaque semaine']),
    q('w10-cod', '基础直接宾语代词', 'rewrite', '用代词替换 le livre：Je prends le livre.', 'Je le prends.', '直接宾语代词 le 放在变位动词 prends 前。'),
  ]),
  ...pack(['grammar-week-11'], 'A2', 2, [
    q('w11-avoir-aux', '复合过去时构成', 'fill-blank', "补全复合过去时所需的助动词，只填 avoir 的现在时形式：Nous ___ visité Bordeaux.", 'avons', '大多数动词的复合过去时使用 avoir；nous 对应 avons。'),
    q('w11-etre-aux', 'avoir / être 的选择', 'multiple-choice', "用复合过去时填空：Elle ___ arrivée à huit heures.", 'est', 'arriver 属于常用的 être 助动词动词，主语 elle 对应 est。', ['a', 'est', 'avait', 'sera']),
    q('w11-participle', '常见过去分词', 'fill-blank', 'Ils ont ___ le train.（prendre）', 'pris', 'prendre 的过去分词是不规则形式 pris。'),
  ]),
  ...pack(['grammar-week-12'], 'A2', 2, [
    q('w12-etre-agreement', 'être 作助动词', 'fill-blank', 'Elles sont ___ tôt.（partir）', 'parties', '使用 être 时过去分词与阴性复数主语配合，写作 parties。'),
    q('w12-pronominal-past', '代词式动词过去时', 'fill-blank', 'Ils se sont ___ à sept heures.（se lever）', 'levés', '代词式动词用 être 构成复合过去时，这里与阳性复数主语配合。'),
    q('w12-subject-agreement', '主语与过去分词配合', 'multiple-choice', 'Marie est ___ hier soir.', 'rentrée', 'rentrer 使用 être 时，过去分词与阴性单数 Marie 配合为 rentrée。', ['rentré', 'rentrée', 'rentrés', 'rentrer']),
  ]),
  ...pack(['grammar-week-13'], 'A2', 3, [
    q('w13-imparfait-habit', '未完成过去时', 'fill-blank', "用未完成过去时填空：Quand j’étais enfant, je ___ souvent dehors.（jouer）", 'jouais', '过去反复发生的习惯使用未完成过去时 jouais。'),
    q('w13-past-contrast', '复合过去时与未完成过去时对比', 'fill-blank', "用复合过去时填空：Je lisais quand le téléphone ___.（sonner）", 'a sonné', '背景动作使用未完成过去时，突然发生并完成的事件使用复合过去时。'),
    q('w13-time-sign', '时间标志', 'multiple-choice', "选择表示“每天”这一重复习惯的时间标记：___, elle allait à pied à l’école.", 'Tous les jours', 'tous les jours 表示过去习惯，通常与未完成过去时搭配。', ['Tous les jours', 'Soudain', 'Une fois', 'Hier à midi']),
  ]),
  ...pack(['grammar-week-14'], 'A2', 3, [
    q('w14-future', '简单将来时', 'fill-blank', "用简单将来时填空：Demain, je ___ ce dossier.（finir）", 'finirai', '简单将来时使用不定式词干 finir- 加 je 词尾 -ai。'),
    q('w14-near-vs-simple', '最近将来时与简单将来时', 'multiple-choice', "用最近将来时表达眼前即将发生的动作：Attention, le verre ___ tomber !", 'va', '眼前即将发生的动作通常用最近将来时 va tomber。', ['va', 'ira', 'vient de', 'allait']),
    q('w14-irregular-stem', '不规则将来时词干', 'fill-blank', "用简单将来时填空：Vous ___ plus de temps demain.（avoir）", 'aurez', 'avoir 的将来时词干是 aur-，vous 词尾是 -ez。'),
  ]),
  ...pack(['grammar-week-15'], 'A2', 3, [
    q('w15-cod', 'COD / COI', 'rewrite', '用代词替换 la lettre：Je lis la lettre.', 'Je la lis.', 'la lettre 是直接宾语，用 COD 代词 la 替换并放在动词前。'),
    q('w15-coi', 'COD / COI', 'rewrite', '用代词替换 à Marie：Je parle à Marie.', 'Je lui parle.', 'à 加人的间接宾语用 COI 代词 lui，放在变位动词前。'),
    q('w15-cod-agreement', '前置 COD 与过去分词配合', 'fill-blank', "Les lettres que j'ai ___ sont longues.（écrire）", 'écrites', '关系代词 que 代表前置阴性复数 COD，过去分词写作 écrites。'),
  ]),
  ...pack(['grammar-week-16'], 'A2', 3, [
    q('w16-en', '副代词 en', 'multiple-choice', "J'ai trois frères. J'___ ai trois.", 'en', 'en 替代由数量限定的名词，并保留数量 trois。', ['en', 'y', 'les', 'leur']),
    q('w16-y', '副代词 y', 'multiple-choice', 'Tu vas à Lyon ? Oui, j’___ vais demain.', 'y', '地点补语 à Lyon 用副代词 y 替代。', ['en', 'y', 'le', 'lui']),
    q('w16-pronoun-order', '代词顺序初步', 'rewrite', '用两个代词改写：Je donne le livre à Paul.', 'Je le lui donne.', '直接宾语 le 放在间接宾语 lui 前，二者都位于动词前。'),
  ]),
  ...pack(['grammar-week-17'], 'A2', 3, [
    q('w17-qui', '关系代词 qui', 'multiple-choice', 'La femme ___ parle est ma voisine.', 'qui', '关系代词在从句中作主语时使用 qui。', ['qui', 'que', 'où', 'dont']),
    q('w17-que', '关系代词 que', 'multiple-choice', 'Le livre ___ je lis est passionnant.', 'que', '关系代词在从句中作直接宾语时使用 que。', ['qui', 'que', 'où', 'dont']),
    q('w17-ou', '关系代词 où', 'multiple-choice', 'Lyon est la ville ___ je suis né.', 'où', '表示地点且在从句中作地点补语时使用 où。', ['qui', 'que', 'où', 'dont']),
  ]),
  ...pack(['grammar-week-18'], 'A2', 3, [
    q('w18-comparative', '比较级', 'multiple-choice', 'Ce trajet est ___ long que l’autre.', 'moins', '表示“没有另一段路那么长”使用 moins + 形容词 + que。', ['moins', 'le moins', 'aussi de', 'mieux']),
    q('w18-superlative', '最高级', 'multiple-choice', "用最高级表达“最快的”：C'est le train ___ rapide.", 'le plus', '阳性单数名词的最高级使用 le plus 加形容词。', ['plus', 'le plus', 'aussi', 'mieux']),
    q('w18-adverb', '副词构成', 'fill-blank', '把 rapide 变为副词：Elle répond ___.（rapide）', 'rapidement', '多数形容词以阴性形式加 -ment 构成副词，rapide 直接加 -ment。'),
  ]),
  ...pack(['grammar-week-19'], 'A2', 3, [
    q('w19-ne-plus', 'ne…plus / jamais', 'fill-blank', 'Je ne fume ___.（不再）', 'plus', 'ne…plus 表示“不再”，plus 位于变位动词之后。'),
    q('w19-personne', 'ne…rien / personne', 'rewrite', '用 personne 否定：Quelqu’un est venu.', "Personne n'est venu.", 'personne 作主语时放在句首，并与动词前的 ne 构成否定。'),
    q('w19-imperative-pronoun', '命令式中的代词', 'rewrite', '改为肯定命令：Tu me le donnes.', 'Donne-le-moi.', '肯定命令式中代词置于动词后，用连字符连接，顺序为 le-moi。'),
  ]),
  ...pack(['grammar-week-20'], 'A2', 3, [
    q('w20-conditional', '条件式现在时', 'fill-blank', "用条件式现在时填空：Je ___ réserver une table.（vouloir）", 'voudrais', '礼貌请求常用 vouloir 的条件式现在时 voudrais。'),
    q('w20-si-present', 'si＋présent', 'multiple-choice', "主句用简单将来时表达现实条件下的未来结果：Si tu viens demain, nous ___ ensemble.", 'partirons', 'si + 现在时表达真实条件，主句可使用简单将来时。', ['partirons', 'partirions', 'partions', 'sommes partis']),
    q('w20-reported', '基础间接引语', 'rewrite', '改为间接引语：Paul dit : « Je suis prêt. »', "Paul dit qu'il est prêt.", '主句为现在时，第一人称 je 按转述对象改为 il，时态保持现在时。'),
  ]),
  ...pack(['grammar-week-21'], 'B1', 3, [
    q('w21-pc-depth', '复合过去时深化', 'fill-blank', "用复合过去时填空：À huit heures, elle ___ de chez elle.（sortir）", 'est sortie', 'sortir 表示离开且无直接宾语时通常使用 être，并与 elle 配合。'),
    q('w21-pc-object', '复合过去时深化', 'fill-blank', "用复合过去时填空：Elle ___ les poubelles.（sortir）", 'a sorti', 'sortir 带直接宾语 les poubelles 时使用 avoir。'),
    q('w21-imparfait-depth', '未完成过去时深化', 'fill-blank', "用未完成过去时填空：Le soleil brillait et les enfants ___.（jouer）", 'jouaient', '叙事背景中的持续动作使用未完成过去时。'),
  ]),
  // Original W21 practice, reviewed for the stated perspective; difficulty follows the course progression.
  ...pack(['grammar-week-21'], 'B1', 3, [
    q("w21-mc-background-plan", "未完成过去时深化", "multiple-choice", "PC ou IMP ? Sami entre au milieu de l’explication. Décrivez ce qu’il découvre : Léa ___ le plan.", "expliquait", "此处从Sami进门的时点看正在进行的解释，用expliquait。a expliqué可将解释作为完整事件叙述，但不符合本题要求；不据进门事件推断解释必然停止。", ["a expliqué", "expliquaient", "expliquait", "a expliquée"], []),
    q("w21-mc-bounded-repetition", "复合过去时深化", "multiple-choice", "PC ou IMP ? Faites le bilan des douze rencontres réalisées pendant une saison terminée : le club ___ une rencontre chaque samedi.", "a organisé", "报告汇总已完成的十二次活动，重复动作也可用复合过去时a organisé。organisait可以描绘惯常安排，但题目要求对实际已完成活动作总计；不是仅凭pendant或chaque选时态。", ["organisait", "a organisé", "ont organisé", "a organisée"], []),
    q("w21-mc-finished-state", "复合过去时深化", "multiple-choice", "PC ou IMP ? Résumez toute la période de maladie, désormais terminée : mon frère ___ malade pendant trois mois, puis il a repris son travail.", "a été", "这里把已经结束的患病状态作为整个时期汇总，a été可用于持续状态，不限于短暂动作。était会从时期内部描写状态；本题已明确采用整体视角。", ["était", "est été", "a étais", "a été"], []),
    q("w21-mc-sortir-object", "复合过去时深化", "multiple-choice", "PC ou IMP ? Le passage est enfin libre. Racontez l’action accomplie avant l’entrée des visiteurs : Inès ___ les chaises dans la cour.", "a sorti", "任务要求完成事件；sortir在此带后置直接宾语les chaises，复合过去时用avoir，分词为sorti。不是所有sortir都用être，也不把后置宾语用于分词配合。", ["est sortie", "a sorties", "a sorti", "sortait"], []),
    q("w21-mc-arrival-transition", "复合过去时深化", "multiple-choice", "PC ou IMP ? Annoncez l’arrivée effective qui ouvre la réunion : les deux chercheuses ___ au laboratoire ; leurs collègues se sont levés pour les accueillir.", "sont arrivées", "到达作为推进叙事的事件，用sont arrivées。arriver使用être，les deux chercheuses为阴性复数，故arrivées。arrivaient可以描绘正在到达的过程，但本题指定事件视角。", ["sont arrivés", "arrivaient", "sont arrivées", "ont arrivé"], []),
    q("w21-mc-knowledge-background", "未完成过去时深化", "multiple-choice", "PC ou IMP ? Portrait de Noé, vu à l’intérieur de la scène du départ : Noé ___ ce quartier, ce qui expliquait son assurance.", "connaissait bien", "connaissait bien描绘Noé在出发时已有的熟悉程度。a bien connu的副词位置正确，可整体概述一段过去的熟悉经历，但本题要刻画出发时的知识状态。a bien connue中的分词配合不成立：ce quartier为后置直接宾语；connaissaient bien则与单数Noé不一致。", ["a bien connu", "connaissait bien", "a bien connue", "connaissaient bien"], []),
    q("w21-mc-background-discovery", "叙事视角", "multiple-choice", "PC ou IMP ? Un panneau surgit dans le champ de vision de Léa, déjà en route. Racontez cette découverte au milieu de sa marche : Léa ___ un panneau derrière les arbres.", "marchait quand elle a aperçu", "两处变化必须分别遵循任务：marchait展开行走背景，a aperçu标记这次新的看见。其他组合可对应不同叙事安排，但不能同时保留这两个指定视角。", ["a marché quand elle apercevait", "marchait quand elle apercevait", "marchait quand elle a aperçu", "a marché quand elle a aperçu"], []),
    q("w21-mc-duration-change", "叙事视角", "multiple-choice", "PC ou IMP ? Dans le récit de la panne, passez du moteur déjà en marche à son arrêt effectif : le moteur ___ après un claquement sec.", "tournait puis s’est arrêté", "tournait展开故障前正在运行的背景；s’est arrêté叙述实际发生的停止。这里使用代词式动词s’arrêter，阳性单数moteur对应arrêté。四项的反身形式相同，核心是两个视角的组合。", ["a tourné puis s’arrêtait", "tournait puis s’est arrêté", "a tourné puis s’est arrêté", "tournait puis s’arrêtait"], []),
  ]),
  ...pack(['grammar-week-21'], 'B1', 4, [
    q("w21-mc-summary-belief", "叙事视角", "multiple-choice", "PC ou IMP ? Bilan des entretiens du mois clos, avec l’opinion du médiateur en toile de fond : il ___ que certains problèmes restaient ouverts.", "a écouté chacun et pensait", "a écouté chacun汇总已实现的访谈系列；pensait保留当时的判断背景。不能因为访谈反复发生就必用IMP，也不能因为前半句是PC就把思想状态也改成事件。", ["écoutait chacun et a pensé", "a écouté chacun et a pensé", "a écouté chacun et pensait", "écoutait chacun et pensait"], []),
    q("w21-mc-negative-event", "叙事视角", "multiple-choice", "PC ou IMP ? Un seul appel reste sans réponse : le gardien dort à ce moment-là. Faites le bilan de cet appel manqué, avec le sommeil pour toile de fond : le gardien ___.", "n’a pas entendu l’appel parce qu’il dormait", "n’a pas entendu对这一次未听见的结果作总结，dormait描绘那时正在持续的睡眠背景。否定不消除时态视角：一次没有发生的知觉仍可用PC总结。不推断睡眠何时结束。", ["n’entendait pas l’appel parce qu’il a dormi", "n’a pas entendu l’appel parce qu’il a dormi", "n’entendait pas l’appel parce qu’il dormait", "n’a pas entendu l’appel parce qu’il dormait"], []),
    q("w21-mc-existing-and-new-knowledge", "叙事视角", "multiple-choice", "PC ou IMP ? Julie connaît le lieu, mais découvre la date grâce à un appel. Situez son savoir au début de l’appel, puis annoncez la nouvelle : Julie ___.", "savait où partir et a su quand partir", "savait où partir把通话开始时已有的去向知识作为状态；a su quand partir在揭晓新信息的语境中表示得知何时出发。两处同为savoir，不应因为它是心理动词就全部用IMP。a su也并非在每个语境都只能翻成“得知”，这里的解读由电话揭晓日期明确支持。", ["a su où partir et savait quand partir", "savait où partir et savait quand partir", "savait où partir et a su quand partir", "a su où partir et a su quand partir"], []),
    q("w21-mc-unfinished-crossing", "叙事视角", "multiple-choice", "PC ou IMP ? À mi-bassin, une crampe force Iris à revenir sans atteindre l’autre bord. Présentez le demi-tour comme l’événement qui interrompt la traversée : Iris ___.", "traversait le bassin quand elle a fait demi-tour", "traversait呈现正在进行的横渡，不宣称已经完成；Iris并未到达对岸。a fait demi-tour把实际掉头作为所叙述的转折。a traversé le bassin在本题游泳语境通常报告完成了从一边到另一边的穿越，与事实冲突；faisait demi-tour可以合法描写掉头中的情景，但这里要求叙述掉头转折。不能反推“所有IMP动作最终都未完成”。", ["a traversé le bassin quand elle faisait demi-tour", "traversait le bassin quand elle a fait demi-tour", "a traversé le bassin quand elle a fait demi-tour", "traversait le bassin quand elle faisait demi-tour"], []),
    q("w21-fill-rowing-discovery", "叙事视角", "fill-blank", "PC ou IMP ? Marc rame déjà quand une lumière apparaît soudain. Racontez cette découverte au milieu de son effort : Marc ___ une lumière. Complétez uniquement selon « ramer + quand il + apercevoir », sans ajout.", "ramait quand il a aperçu", "ramait把划船作为已在进行的背景；a aperçu标记新的视觉事件。任务固定连接骨架quand il并要求动词直接变位，因此不把其他连接词或était en train de等自由改写纳入本题输入。", [], []),
    q("w21-fill-repeated-work", "叙事视角", "fill-blank", "PC ou IMP ? Bilan des journées effectivement travaillées dans le mois clos, avec la douleur en toile de fond : Nora ___ de maux de tête. Complétez sans ajout le cadre « travailler + chaque jour, même quand elle + souffrir ».", "a travaillé chaque jour, même quand elle souffrait", "a travaillé整体总结这个月每天实际完成的工作；souffrait把相关日子的头痛感受置于内部背景。chaque不必强制IMP。连接与词序已固定，只需产出两个相应时态。", [], ["a travaillé chaque jour même quand elle souffrait"]),
    q("w21-rewrite-person-agreement", "叙事视角", "rewrite", "PC ou IMP ? Racontez la montée dans le train au milieu de la discussion. « Nous » désigne Emma et Zoé : remplacez les deux sujets par « elles ». Gardez les autres mots et leur ordre ; changez seulement sujets et verbes : Nous discutons sur le quai quand nous montons dans le train.", "Elles discutaient sur le quai quand elles sont montées dans le train.", "两个nous都改为elles。discutaient保留讨论背景；sont montées表示登车事件，monter dans le train为不及物移动用法，使用être并与Emma和Zoé作阴性复数配合。没有前置COD或PQP要求。", [], ["Elles discutaient sur le quai quand elles sont montées dans le train"]),
    q("w21-rewrite-habit-total-state", "叙事视角", "rewrite", "PC ou IMP ? Faites le bilan des appels du mois dernier, avec la solitude de Nina en toile de fond. Gardez les deux phrases, les mots et leur ordre ; changez seulement « téléphone » et « se sent » : Chaque soir, Nina téléphone à sa sœur. Elle se sent seule.", "Chaque soir, Nina a téléphoné à sa sœur. Elle se sentait seule.", "a téléphoné汇总已结束月份中每晚实际打出的电话，不因Chaque soir自动使用IMP。se sentait单独保留当时的情绪背景。题目固定两句及语序，避免把自由换位、连接方式误当本次必收的变体。", [], ["Chaque soir, Nina a téléphoné à sa sœur. Elle se sentait seule"]),
  ]),
  ...pack(['grammar-week-22'], 'B1', 3, [
    q('w22-pqp', '愈过去时', 'fill-blank', "用愈过去时填空，把 déjà 放在助动词和过去分词之间：Quand je suis arrivé, elle ___.（partir déjà）", 'était déjà partie', '先于另一个过去动作完成的事件使用愈过去时；elle 要配合为 partie。', [], []),
    q('w22-pqp-avoir', '愈过去时', 'fill-blank', "用愈过去时填空：Il a compris qu'il ___ son portefeuille.（perdre）", 'avait perdu', '丢失发生在“理解”之前，所以使用愈过去时 avait perdu。'),
    q('w22-timeline', '过去时间轴', 'multiple-choice', 'Après qu’il ___ son travail, il est sorti.', 'avait terminé', '完成工作先于“出去”，用愈过去时标明过去中的先后。', ['avait terminé', 'terminera', 'termine', 'terminerait']),
  ]),
  ...pack(['grammar-week-23'], 'B1', 3, [
    q('w23-cod-agreement', '前置 COD', 'fill-blank', "La chanson que j'ai ___ est célèbre.（entendre）", 'entendue', 'que 代表前置阴性单数 COD la chanson，过去分词配合为 entendue。'),
    q('w23-pronoun-before', '过去分词配合总复习', 'fill-blank', 'Ces pommes, je les ai ___.（acheter）', 'achetées', '直接宾语 les 位于过去分词前，并指阴性复数 pommes，所以写作 achetées。'),
    q('w23-pronominal-agreement', '代词式动词配合', 'fill-blank', 'Elles se sont ___ tôt.（réveiller）', 'réveillées', 'se 是 réveiller 的直接宾语，过去分词与阴性复数主语配合。'),
  ]),
  ...pack(['grammar-week-24'], 'B1', 3, [
    q('w24-pendant-que', 'quand / lorsque / pendant que', 'multiple-choice', "连接两个同时持续的动作：Je préparais le dîner ___ tu téléphonais.", 'pendant que', '两个同时持续的过去动作可用 pendant que 连接。', ['pendant que', 'depuis', 'après que', 'afin que']),
    q('w24-avant-que', 'avant que / après que', 'fill-blank', "用虚拟式现在时填空：Pars avant qu’il ne ___.（venir）", 'vienne', 'avant que 引导尚未实现的动作，通常使用虚拟式 vienne。'),
    q('w24-depuis', 'depuis / pendant / il y a', 'multiple-choice', "表达从三年前开始并持续到现在：J'habite ici ___ trois ans.", 'depuis', '从过去开始并持续到现在的时间段使用 depuis。', ['depuis', 'pendant', 'il y a', 'dans']),
  ]),
  ...pack(['grammar-week-25'], 'B1', 3, [
    q('w25-dont', 'dont', 'multiple-choice', "C'est un sujet ___ nous parlons souvent.", 'dont', 'parler de 要求 de，因此使用关系代词 dont。', ['dont', 'que', 'qui', 'où']),
    q('w25-lequel', 'lequel 系列', 'multiple-choice', 'Voici la raison pour ___ je refuse.', 'laquelle', '介词 pour 后指代阴性单数 la raison，使用 laquelle。', ['lequel', 'laquelle', 'lesquels', 'dont']),
    q('w25-prep-relative', '介词＋关系代词', 'multiple-choice', "C'est la collègue avec ___ je travaille.", 'qui', '介词 avec 后指人时可使用关系代词 qui。', ['qui', 'que', 'dont', 'où']),
  ]),
  ...pack(['grammar-week-26'], 'B1', 3, [
    q('w26-ce-qui', 'ce qui', 'multiple-choice', 'Je comprends ___ vous inquiète.', 'ce qui', '关系结构在从句中作主语时使用 ce qui。', ['ce qui', 'ce que', 'ce dont', 'ce où']),
    q('w26-ce-que', 'ce que', 'multiple-choice', 'Dites-moi ___ vous pensez.', 'ce que', '关系结构在从句中作 penser 的直接宾语时使用 ce que。', ['ce qui', 'ce que', 'ce dont', 'ce à qui']),
    q('w26-ce-dont', 'ce dont', 'multiple-choice', "Voilà ___ j'ai besoin.", 'ce dont', 'avoir besoin de 要求 de，因此使用 ce dont。', ['ce qui', 'ce que', 'ce dont', 'ce où']),
  ]),
  ...pack(['grammar-week-27'], 'B1', 3, [
    q('w27-double-pronoun', '双宾语代词顺序', 'rewrite', "用两个代词替换两个宾语：Je montre la photo à mes amis.", 'Je la leur montre.', '陈述句中直接宾语 la 位于间接宾语 leur 前。'),
    q('w27-compound-pronoun', '复合时态中的代词', 'rewrite', "用两个代词替换两个宾语：J'ai donné les clés à Paul.", 'Je les lui ai données.', '两个代词放在助动词前；前置阴性复数 COD les 使 données 配合。'),
    q('w27-imperative-order', '命令式肯定与否定语序', 'rewrite', '改为肯定命令：Vous me le donnez.', 'Donnez-le-moi.', '肯定命令式中宾语代词放在动词后，顺序为 le-moi。'),
  ]),
  ...pack(['grammar-week-28'], 'B1', 3, [
    q('w28-relative', '关系从句综合', 'multiple-choice', "Le projet auquel je pense est complexe. auquel = à + ___.", 'lequel', 'auquel 是介词 à 与阳性单数关系代词 lequel 的缩合形式。', ['lequel', 'laquelle', 'lesquels', 'dont']),
    q('w28-verb-prep', '动词＋介词', 'multiple-choice', 'Elle dépend ___ ses parents.', 'de', '动词 dépendre 固定搭配介词 de。', ['à', 'de', 'pour', 'avec']),
    q('w28-disambiguation', '代词链消歧', 'rewrite', "用两个代词替换两个宾语：Nous parlons de ce problème à Marie.", 'Nous lui en parlons.', 'en 替代 de ce problème，lui 替代 à Marie；顺序为 lui en。'),
  ]),
  ...pack(['grammar-week-29'], 'B1', 3, [
    q('w29-cause', 'parce que / puisque / comme', 'multiple-choice', '___ tu connais déjà le dossier, commence la présentation.', 'Puisque', 'puisque 引出双方都知道或视为已知的原因。', ['Puisque', 'Pourtant', 'Donc', 'Afin que']),
    q('w29-noun-cause', 'à cause de / grâce à', 'multiple-choice', "对帮助表示感谢，选择积极原因表达：Nous avons réussi ___ votre aide.", 'grâce à', 'grâce à 引出带来积极结果的原因。', ['à cause de', 'grâce à', 'malgré', 'faute de']),
    q('w29-result', 'donc / si bien que / tellement…que', 'multiple-choice', 'Il a beaucoup plu, ___ la route est fermée.', 'si bien que', 'si bien que 引出前述原因造成的实际结果。', ['si bien que', 'bien que', 'pour que', 'à moins que']),
  ]),
  ...pack(['grammar-week-30'], 'B1', 3, [
    q('w30-purpose-inf', 'pour / afin de', 'rewrite', '用 pour 或 afin de + 不定式表达目的，保留 Je révise 为主句：Je révise. Je veux réussir.', 'Je révise pour réussir.', '两句主语相同时，目的可用 pour 或 afin de 加动词不定式。', [], ['Je révise afin de réussir.', 'Pour réussir, je révise.', 'Afin de réussir, je révise.']),
    q('w30-purpose-subj', 'pour que / afin que', 'fill-blank', "用虚拟式现在时填空：Je parle lentement pour que vous ___.（comprendre）", 'compreniez', '主从句主语不同，pour que 后使用虚拟式 compreniez。'),
    q('w30-subj-intro', '目的从句与虚拟式初步', 'multiple-choice', 'Elle ferme la porte afin que le bébé ___ dormir.', 'puisse', 'afin que 引导目的从句并要求虚拟式；pouvoir 的虚拟式为 puisse。', ['peut', 'puisse', 'pourra', 'pourrait']),
  ]),
  ...pack(['grammar-week-31'], 'B1', 3, [
    q('w31-contrast', 'mais / en revanche / tandis que', 'multiple-choice', "表达两种偏好的对照关系：Paul aime la ville, ___ Léa préfère la campagne.", 'tandis que', 'tandis que 可并列两个形成对比的事实。', ['tandis que', 'parce que', 'afin que', 'donc']),
    q('w31-concession', 'bien que / même si', 'fill-blank', "用虚拟式现在时填空：Bien qu’il ___ fatigué, il continue.（être）", 'soit', 'bien que 引导让步从句并要求虚拟式 soit。'),
    q('w31-certes', 'certes…toutefois', 'multiple-choice', "先承认一点，再由 toutefois 提出限制：___, le projet est coûteux ; toutefois, il reste utile.", 'Certes', 'certes 先承认一点，toutefois 再引出限制或反向论点。', ['Certes', 'Donc', 'Puisque', 'Afin que']),
  ]),
  ...pack(['grammar-week-32'], 'B1', 3, [
    q('w32-passive', '被动态', 'rewrite', "改为被动态，保留施事者与时态：Le comité publie le rapport.", 'Le rapport est publié par le comité.', '被动态由 être 加过去分词构成，过去分词与主语 le rapport 配合。'),
    q('w32-impersonal', '无人称结构', 'multiple-choice', '___ important de vérifier les sources.', 'Il est', '表达一般判断时可使用无人称结构 il est + 形容词 + de。', ['Il est', 'Il y a', 'Elle est', 'Ils sont']),
    q('w32-nominalisation', '名词化初步', 'fill-blank', 'La ___ du projet prendra une semaine.（préparer）', 'préparation', '动词 préparer 可名词化为 préparation。'),
  ]),
  ...pack(['grammar-week-33'], 'B1', 3, [
    q('w33-subj-form', '虚拟式现在时构成', 'fill-blank', "用虚拟式现在时填空：Il faut que nous ___.（venir）", 'venions', 'venir 的 nous 虚拟式现在时为 venions。'),
    q('w33-trigger', '虚拟式触发语义', 'multiple-choice', "用虚拟式现在时填空：Je doute qu’il ___ raison.", 'ait', 'douter que 表达不确定性，后接虚拟式；avoir 的 il 虚拟式是 ait。', ['a', 'ait', 'aura', 'avait']),
    q('w33-mood-contrast', '直陈式与虚拟式对比', 'multiple-choice', "用直陈式现在时填空：Je sais qu’il ___ disponible.", 'est', 'savoir que 表达确定事实，使用直陈式 est。', ['est', 'soit', 'serait', 'sera']),
  ]),
  ...pack(['grammar-week-34'], 'B1', 4, [
    q('w34-cond-present', '条件式现在时', 'fill-blank', "用条件式现在时填空：À ta place, j’___ ce poste.（accepter）", 'accepterais', '表达假设情况下的建议使用条件式现在时 accepterais；元音前 je 省音为 j’。'),
    q('w34-cond-past', '条件式过去时', 'fill-blank', "用条件式过去时表达过去未实现的结果：Avec plus de temps, nous ___ le projet.（finir）", 'aurions fini', '表达过去未实现的结果使用条件式过去时 aurions fini。'),
    q('w34-si-three', '三类 si 句', 'multiple-choice', "主句用条件式过去时表达过去未实现的结果：Si j'avais su, je ___ plus tôt.", 'serais venu', 'si + 愈过去时对应主句条件式过去时，表示过去未实现条件。', ['viendrai', 'viendrais', 'serais venu', 'venais']),
  ]),
  ...pack(['grammar-week-35'], 'B1', 4, [
    q('w35-reported', '间接引语', 'rewrite', "按过去时呼应改为间接引语，保留语序，将时间状语换成以原说话日为参照的相对表达：Il a dit : « Je viendrai demain. »", "Il a dit qu'il viendrait le lendemain.", '过去转述中将来时变为条件式，demain 改为 le lendemain。'),
    q('w35-gerund', '现在分词与副动词', 'rewrite', '用副动词合并两个同时发生的动作：Elle écoute un podcast. Elle cuisine.', 'Elle cuisine en écoutant un podcast.', '两个动作主语相同且同时发生时，可用 en + 现在分词；任一动作都可以作为主句。', [], ['Elle écoute un podcast en cuisinant.', 'En écoutant un podcast, elle cuisine.', 'En cuisinant, elle écoute un podcast.', 'Elle cuisine tout en écoutant un podcast.', 'Elle écoute un podcast tout en cuisinant.', 'Tout en écoutant un podcast, elle cuisine.', 'Tout en cuisinant, elle écoute un podcast.']),
    q('w35-emphasis', '强调结构', 'rewrite', '用 c’est…qui 强调 Paul：Paul a proposé cette solution.', "C'est Paul qui a proposé cette solution.", '强调主语 Paul 时使用 c’est Paul qui。'),
  ]),
  ...pack(['grammar-week-36'], 'B1', 4, [
    q('w36-complex-link', 'B1 复句体系整合', 'multiple-choice', "选择表达让步转折的连接词：Il était fatigué ; ___, il a terminé son travail.", 'néanmoins', 'néanmoins 表示让步转折，连接两个逻辑相反的事实。', ['néanmoins', 'par conséquent', 'puisque', 'afin que']),
    q('w36-mood-integration', '语式与条件整合', 'fill-blank', "用条件式现在时填空：Si j’avais le choix, je ___ à Lyon.（vivre）", 'vivrais', 'si + 未完成过去时对应条件式现在时，表达当前假设。'),
    q('w36-cohesion', '衔接与段落', 'multiple-choice', '___, examinons les limites de cette proposition.', 'Enfin', 'enfin 可引出论证或列举中的最后一个部分。', ['Enfin', 'Parce que', 'Malgré', 'Afin de']),
  ]),
  ...pack(['grammar-week-37', 'grammar-week-38'], 'B2', 4, [
    q('w37-argument', '论证组织', 'multiple-choice', "先承认一点，再由 toutefois 提出限制：___, cette mesure réduit les coûts ; toutefois, elle accroît les délais.", 'Certes', 'certes 先承认一个论点，再由 toutefois 引出限制。', ['Certes', 'Donc', 'Puisque', 'Faute de']),
    q('w37-agreement', '表达同意与反对', 'multiple-choice', "表达“认同你的分析”：Je ___ votre analyse, mais pas votre conclusion.", 'partage', 'partager une analyse 是正式且自然的“认同某项分析”表达。', ['partage', 'donne', 'fais', 'tiens']),
    q('w37-result-depth', '原因与结果深化', 'multiple-choice', "选择表达因果结果的连接词：Les données sont incomplètes ; ___, la conclusion reste provisoire.", 'par conséquent', 'par conséquent 明确引出由前述原因产生的结果。', ['par conséquent', 'bien que', 'en revanche', 'à moins que']),
  ]),
  ...pack(['grammar-week-39', 'grammar-week-40'], 'B2', 4, [
    q('w39-double-pronoun', '双宾语代词深化', 'rewrite', "用两个代词替换两个宾语：Elle confie le dossier à ses collègues.", 'Elle le leur confie.', '直接宾语 le 位于间接宾语 leur 前。'),
    q('w39-mood', '直陈式与虚拟式', 'multiple-choice', "用虚拟式现在时填空：Il est peu probable qu’il ___ prêt.", 'soit', 'peu probable 表达低确定性，que 从句使用虚拟式 soit。', ['est', 'soit', 'sera', 'était']),
    q('w39-preposition', '动词介词搭配', 'multiple-choice', 'Cette décision dépend ___ plusieurs facteurs.', 'de', 'dépendre 固定搭配介词 de。', ['à', 'de', 'sur', 'pour']),
  ]),
  ...pack(['grammar-week-41', 'grammar-week-42'], 'B2', 4, [
    q('w41-purpose', '目的表达深化', 'fill-blank', "用虚拟式现在时填空：Le protocole est simplifié afin que chacun le ___.（comprendre）", 'comprenne', 'afin que 明确引出目的并要求虚拟式 comprenne。'),
    q('w41-hypothesis', '假设体系', 'multiple-choice', 'À supposer qu’il ___, nous reporterions la réunion.', 'pleuve', 'à supposer que 引出假设并要求虚拟式 pleuve。', ['pleut', 'pleuve', 'pleuvra', 'pleuvait']),
    q('w41-formal-request', '正式请求', 'rewrite', "以 Pourriez-vous 开头，用 transmettre 替换 envoyer，保留其他信息：Envoyez-moi le dossier.", 'Pourriez-vous me transmettre le dossier ?', '条件式疑问句搭配 transmettre，使请求更正式、更礼貌。', [], ['Pourriez-vous me transmettre le dossier?']),
  ]),
  ...pack(['grammar-week-43', 'grammar-week-44'], 'B2', 4, [
    q('w43-cause-depth', '原因表达深化', 'multiple-choice', 'Le calendrier a été revu, ___ plusieurs retards imprévus.', 'en raison de', 'en raison de 是引出中性或正式原因的书面表达。', ['en raison de', 'bien que', 'afin de', 'quant à']),
    q('w43-past-reported', '过去时中的间接引语', 'rewrite', "按过去时呼应改为间接引语，保留语序，将时间状语换成以原说话日为参照的相对表达：Elle a dit : « J’ai terminé hier. »", "Elle a dit qu'elle avait terminé la veille.", '过去转述中复合过去时后移为愈过去时，hier 改为 la veille。'),
    q('w43-reporting-verb', '陈述动词', 'multiple-choice', "L'auteur ___ que les résultats doivent être nuancés.", 'souligne', 'souligner que 是正式论述中突出观点的常用陈述动词。', ['souligne', 'fabrique', 'rentre', 'porte']),
  ]),
  ...pack(['grammar-week-45', 'grammar-week-46'], 'B2', 4, [
    q('w45-past-system', '过去时体系深化', 'fill-blank', "用被动态愈过去时填空：Il ignorait que la décision ___ la veille.（prendre）", 'avait été prise', '决定先于过去的“ignorait”发生，使用被动态愈过去时 avait été prise。'),
    q('w45-concession', '对立与让步', 'multiple-choice', '___ les critiques, le projet a été maintenu.', 'Malgré', 'malgré 后接名词短语，表达让步。', ['Malgré', 'Bien que', 'Parce que', 'Afin que']),
    q('w45-focus', '叙事焦点', 'rewrite', "用 c’est…que 突出“那一刻”：Tout a changé à ce moment-là.", "C'est à ce moment-là que tout a changé.", 'c’est…que 可把时间状语提升为叙事焦点。'),
  ]),
  ...pack(['grammar-week-47', 'grammar-week-48'], 'B2', 4, [
    q('w47-location', '地点表达深化', 'multiple-choice', "表达村庄“靠近”边境的位置：Le village se trouve ___ la frontière.", 'à proximité de', 'à proximité de 是较正式、精确的“靠近”地点表达。', ['à proximité de', 'en raison de', 'au moyen de', 'à partir de']),
    q('w47-comparison', '细化比较', 'multiple-choice', 'Cette méthode est ___ plus fiable que la précédente.', 'nettement', 'nettement plus 可精确加强比较程度，表示“明显更……”。', ['nettement', 'très', 'le', 'autant']),
    q('w47-spatial-link', '空间衔接', 'multiple-choice', "选择与前景相对应的“背景”位置标记：Au premier plan se trouve la place ; ___, on distingue la rivière.", 'à l’arrière-plan', 'à l’arrière-plan 与 au premier plan 建立清楚的空间层次。', ['à l’arrière-plan', 'en revanche', 'par conséquent', 'dès lors']),
  ]),
  ...pack(['grammar-week-49', 'grammar-week-50'], 'B2', 4, [
    q('w49-indefinite', '泛指词', 'multiple-choice', '___ ne peut ignorer cette règle.', 'Nul', 'nul 作泛指代词表示“没有任何人”，用于正式书面语。', ['Nul', 'Chacun de', 'Quelque', 'Autrui de']),
    q('w49-nominalisation', '名词化深化', 'fill-blank', 'La ___ des dépenses est indispensable.（réduire）', 'réduction', '动词 réduire 名词化为 réduction，适合正式论述。'),
    q('w49-evidence', '来源与证据标记', 'multiple-choice', "选择标示信息来源的表达：___ le rapport publié en 2025, cette tendance se confirme.", 'Selon', 'selon 明确标示信息或判断的来源。', ['Selon', 'Malgré', 'Afin que', 'Faute de']),
  ]),
  ...pack(['grammar-week-51', 'grammar-week-52'], 'B2', 4, [
    q('w51-time-clause', '时间从句深化', 'fill-blank', "用先将来时填空：Dès que nous ___ les résultats, nous publierons le rapport.（recevoir）", 'aurons reçu', '从句动作先于另一将来动作完成，使用先将来时 aurons reçu。'),
    q('w51-emphasis', '强调结构', 'rewrite', '用 ce qui…c’est 强调透明度：La transparence importe surtout.', "Ce qui importe surtout, c'est la transparence.", 'ce qui…c’est 可把核心信息放到句末形成强调。'),
    q('w51-science', '科学信息表述', 'multiple-choice', 'Les résultats ___ une corrélation, sans prouver de causalité.', 'mettent en évidence', 'mettre en évidence 是描述研究结果所显示现象的审慎表达。', ['mettent en évidence', 'racontent', 'jurent', 'ordonnent']),
  ]),
  ...pack(['grammar-week-53', 'grammar-week-54'], 'B2', 4, [
    q('w53-passive-depth', '被动态深化', 'rewrite', "改为被动态，保留施事者与时态：Les chercheurs ont analysé les données.", 'Les données ont été analysées par les chercheurs.', '被动态复合过去时为 ont été + 过去分词，analysées 与 données 配合。'),
    q('w53-proportion', '比例与数量表达', 'multiple-choice', 'Près ___ participants ont répondu.', 'des deux tiers des', 'près de 表示“接近”，de 与 les 缩合为 des；les deux tiers des participants 表示参与者的三分之二。', ['des deux tiers des', 'de deux tiers', 'les deux tiers à', 'deux tiers aux']),
    q('w53-qualification', '数据限定', 'multiple-choice', "选择表示“以进一步核实为条件”的限定表达：Ces conclusions pourront être publiées ___ procéder à des vérifications complémentaires.", 'sous réserve de', 'sous réserve de + 不定式表示“以……为条件”，此处要求先作进一步核实。', ['sous réserve de', 'grâce à', 'afin de', 'd’autant que']),
  ]),
  ...pack(['grammar-week-55', 'grammar-week-56'], 'B2', 4, [
    q('w55-present-participle', '现在分词', 'fill-blank', "用现在分词填空：Les personnes ___ un billet peuvent entrer.（posséder）", 'possédant', '现在分词 possédant 可修饰 personnes，表示同时具备的特征。'),
    q('w55-gerund-adjective', '副动词与动形容词', 'multiple-choice', 'Elle a répondu ___ calmement les faits.', 'en exposant', 'en + 现在分词构成副动词，说明回答的方式。', ['en exposant', 'exposante', 'ayant exposé de', 'exposée']),
    q('w55-compound-participle', '过去分词与复合分词', 'fill-blank', "用复合分词（participe composé）填空：___ le rapport, elle a formulé ses conclusions.（lire）", 'Ayant lu', '复合分词 ayant lu 表示先于主句动作完成。'),
  ]),
  ...pack(['grammar-week-57', 'grammar-week-58'], 'B2', 5, [
    q('w57-future-depth', '简单将来时深化', 'fill-blank', "用简单将来时填空：Dans dix ans, cette technologie ___ courante.（devenir）", 'deviendra', 'devenir 的简单将来时词干是 deviendr-，第三人称单数词尾为 -a。'),
    q('w57-future-perfect', '先将来时', 'fill-blank', "用先将来时填空：Quand vous arriverez, nous ___ la réunion.（terminer）", 'aurons terminé', '先于另一将来动作完成的事件使用先将来时 aurons terminé。'),
    q('w57-manner', '方式表达', 'multiple-choice', 'Il a présenté les résultats ___ claire et méthodique.', 'de manière', 'de manière + 形容词是正式的方式表达。', ['de manière', 'à cause', 'en dépit', 'de sorte']),
  ]),
  ...pack(['grammar-week-59', 'grammar-week-60'], 'B2', 5, [
    q('w59-mood-choice', '直陈式 / 虚拟式 / 不定式选择', 'fill-blank', 'Je souhaite ___ davantage.（participer；主语相同）', 'participer', '主句与从属动作主语相同时，souhaiter 后直接使用不定式。'),
    q('w59-advanced-relative', '高级关系代词', 'multiple-choice', 'Les principes en vertu ___ cette décision a été prise restent contestés.', 'desquels', 'en vertu de + 复数阳性先行词 principes 缩合为 en vertu desquels。', ['desquels', 'duquel', 'auxquels', 'dont']),
    q('w59-rhythm', '文体节奏', 'rewrite', "用 Utile 开头的分离形容词结构合并，把 néanmoins 放在 coûteuse 前，保留 la mesure reste coûteuse：La mesure est utile. La mesure reste coûteuse.", 'Utile, la mesure reste néanmoins coûteuse.', '前置形容词和转折副词可压缩重复，同时保留论证节奏。'),
  ]),
  ...pack(['grammar-week-61'], 'B2', 5, [
    q('w61-formal', '正式请求结构', 'rewrite', "用 Je vous serais reconnaissant(e) de bien vouloir 开头，以 me répondre rapidement 表达请求：Je veux une réponse rapide.", 'Je vous serais reconnaissant de bien vouloir me répondre rapidement.', '条件式与固定礼貌结构使请求符合正式书面语。', [], ['Je vous serais reconnaissante de bien vouloir me répondre rapidement.']),
    q('w61-polite-mood', '虚拟式与条件式礼貌用法', 'fill-blank', "用虚拟式现在时填空：Je souhaiterais que vous ___ cette proposition.（examiner）", 'examiniez', '条件式 souhaiterais 缓和请求，que 从句使用虚拟式 examiniez。'),
    q('w61-paragraph', '段落功能', 'multiple-choice', "选择标示引言段落功能的表达：___, il convient de rappeler le contexte de cette décision.", 'En guise d’introduction', 'en guise d’introduction 明确标示段落承担引入背景的功能。', ['En guise d’introduction', 'Par conséquent', 'En revanche', 'À condition que']),
  ]),
  ...pack(['grammar-week-62'], 'B2', 5, [
    q('w62-logic', '逻辑关系综合', 'multiple-choice', "选择表达让步转折的连接词：La mesure est coûteuse ; ___, elle produira des bénéfices durables.", 'néanmoins', 'néanmoins 引出与前项形成让步关系的判断。', ['néanmoins', 'donc', 'puisque', 'de sorte que']),
    q('w62-mood-argument', '论证中的语式选择', 'fill-blank', "用虚拟式现在时填空：Il est peu probable que cette solution ___.（suffire）", 'suffise', 'peu probable 表达低确定性，que 从句使用虚拟式 suffise。'),
    q('w62-nominal-style', '名词化与句式变化', 'rewrite', "用 prendre la décision de 将 décider 名词化，保留主语、时态和其余内容：Le comité a décidé de reporter le vote.", 'Le comité a pris la décision de reporter le vote.', '把 décider 名词化为 décision，同时保留原句的施事者和含义。'),
  ]),
  ...pack(['grammar-week-63'], 'B2', 5, [
    q('w63-tense-mood', '时态与语式选择', 'fill-blank', 'Je regrette qu’il ne ___ pas venu.（être）', 'soit', 'regretter que 触发虚拟式；过去动作使用虚拟式过去时 soit venu。'),
    q('w63-agreement', '配合与代词检查', 'fill-blank', 'Les analyses que nous avons ___ confirment cette hypothèse.（mener）', 'menées', '前置阴性复数 COD que 指 analyses，过去分词配合为 menées。'),
    q('w63-pronoun-check', '配合与代词检查', 'rewrite', "用两个代词替换两个宾语：Nous avons envoyé les conclusions aux experts.", 'Nous les leur avons envoyées.', 'les 位于 leur 前；前置阴性复数 COD 使 envoyées 配合。'),
  ]),
  ...pack(['grammar-week-64'], 'B2', 5, [
    q('w64-error-review', '个人高频错误总复盘', 'rewrite', "仅改正 si 从句的时态，其余不变：Si j’aurais su, je serais venu.", "Si j'avais su, je serais venu.", '过去未实现条件的 si 从句使用愈过去时，不能使用条件式。'),
    q('w64-evidence', '复杂句中的时态与语式', 'fill-blank', '用虚拟式过去时的被动态填空：Bien que ces mesures ___ avant la crise, elles n’ont pas suffi.（adopter）', 'aient été adoptées', 'bien que 后使用虚拟式；先于主句完成的被动动作使用 aient été adoptées，过去分词与阴性复数 mesures 配合。'),
    q('w64-style', 'B2 文体选择', 'rewrite', "用 Cela 开头，补全 ne…pas，保留 vraiment 和 clair：C’est pas vraiment clair.", "Cela n'est pas vraiment clair.", '按要求使用 Cela 并补全否定，保留原句的程度副词 vraiment。'),
  ]),

  // 补充题用于 25 分钟模式：每个周单元至少有六道直接对应本周概念的题，
  // 其余位置再由历史轮换和到期错题组成，避免用降低完成标准来掩盖题库不足。
  ...pack(['grammar-week-5'], 'A1', 2, [
    q('w05-irregular-verbs', 'faire / prendre / venir', 'fill-blank', "用直陈式现在时填空：Nous ___ le train à huit heures.（prendre）", 'prenons', 'prendre 在 nous 现在时中变为 prenons。'),
  ]),
  ...pack(['grammar-week-6'], 'A1', 2, [
    q('w06-place-preposition', '地点介词', 'multiple-choice', 'La pharmacie est en face ___ la banque.', 'de', '固定地点短语 en face de 表示“在……对面”。', ['de', 'à', 'sur', 'chez']),
    q('w06-country-return', '国家与城市介词', 'multiple-choice', 'Ils reviennent ___ Canada.', 'du', '从阳性国家 Canada 返回使用 de + le 的缩合形式 du。', ['du', 'de la', 'en', 'aux']),
  ]),
  ...pack(['grammar-week-8'], 'A1', 2, [
    q('w08-space-preposition', '空间介词短语', 'multiple-choice', '表达灯在桌面上：La lampe est ___ la table.', 'sur', '表示物体位于桌面上使用介词 sur。', ['sur', 'chez', 'entre de', 'à']),
    q('w08-adjective-order', '形容词位置', 'multiple-choice', 'Elle porte une ___.', 'robe rouge', '颜色形容词 rouge 通常放在名词 robe 后。', ['robe rouge', 'rouge robe', 'robe de rouge', 'rougement robe']),
  ]),
  ...pack(['grammar-week-9'], 'A1', 2, [
    q('w09-advice-command', '建议与命令', 'rewrite', '把建议改成肯定命令：Tu dois te reposer.', 'Repose-toi.', '代词式动词的肯定命令把 toi 放在动词后，并用连字符连接。', [], ['Repose-toi']),
  ]),
  ...pack(['grammar-week-10'], 'A1', 2, [
    q('w10-a1-integration', 'A1 核心规则整合', 'rewrite', "把 aller 改为复合过去时，其余不变（nous 可指男性混合组或全女性组）：Hier, nous allons au marché.", 'Hier, nous sommes allés au marché.', '按题目要求用 être 构成复合过去时；allés 用于男性或混合组，allées 用于全女性组。', [], ['Hier, nous sommes allées au marché.']),
  ]),
  ...pack(['grammar-week-13'], 'A2', 3, [
    q('w13-sudden-marker', '时间标志', 'multiple-choice', "选择表示“突然”的时间标记：___, la lumière s’est éteinte.", 'Soudain', 'soudain 标记突然发生的完成事件，适合与复合过去时搭配。', ['Soudain', 'Tous les jours', 'Autrefois', 'D’habitude']),
  ]),
  ...pack(['grammar-week-14'], 'A2', 3, [
    q('w14-faire-future', '不规则将来时词干', 'fill-blank', "用简单将来时填空：Demain, nous ___ une promenade.（faire）", 'ferons', 'faire 的简单将来时词干是 fer-，nous 词尾为 -ons。'),
  ]),
  ...pack(['grammar-week-16'], 'A2', 3, [
    q('w16-a-structure', 'de / à＋名词结构', 'rewrite', '用代词替换 à ce projet：Je pense à ce projet.', "J'y pense.", 'à 加事物的补语可由副代词 y 替代，并放在变位动词前。'),
    q('w16-order-extra', '代词顺序初步', 'rewrite', "用两个代词替换两个宾语：Nous envoyons la lettre à Paul.", 'Nous la lui envoyons.', '直接宾语 la 位于间接宾语 lui 前，两个代词都在动词前。'),
  ]),
  ...pack(['grammar-week-17'], 'A2', 3, [
    q('w17-antecedent', '先行词识别', 'multiple-choice', '在 Le film que je regarde 中，que 的先行词是 ___。', 'le film', '关系代词 que 指回前面的名词短语 le film。', ['le film', 'je', 'regarde', '整个句子']),
    q('w17-relative-choice', '先行词识别', 'multiple-choice', '在 La ville où je vis 中，où 指回 ___。', 'la ville', '关系代词 où 的先行词是地点名词 la ville。', ['la ville', 'je', 'vis', '时间']),
  ]),
  ...pack(['grammar-week-18'], 'A2', 3, [
    q('w18-adjective-meaning', '形容词位置与意义', 'multiple-choice', 'Napoléon fut ___ homme de son époque.', 'un grand', 'grand 放在 homme 前表示“伟大的”，不是单纯描述身高。', ['un grand', 'un homme grand', 'un grandement', 'un plus']),
    q('w18-adverb-bien', '副词构成', 'multiple-choice', "选择表示“唱得好”的副词：Elle chante très ___.", 'bien', '形容词 bon 对应的不规则副词是 bien。', ['bien', 'bonne', 'bonnement', 'meilleure']),
  ]),
  ...pack(['grammar-week-19'], 'A2', 3, [
    q('w19-ne-que', 'ne…que', 'rewrite', '用 ne…que 改写：Je mange seulement des légumes.', 'Je ne mange que des légumes.', 'ne…que 表示“只”，ne 位于动词前，que 位于被限定成分前。'),
    q('w19-rien', 'ne…rien / personne', 'rewrite', '用 rien 否定：Je vois quelque chose.', 'Je ne vois rien.', 'rien 作直接宾语时与 ne 构成 ne…rien，位于动词后。'),
    q('w19-negative-imperative', '命令式中的代词', 'rewrite', '改成否定命令：Donne-le-moi.', 'Ne me le donne pas.', '否定命令式中代词回到动词前，顺序为 me le，并由 ne…pas 包围动词。'),
  ]),
  ...pack(['grammar-week-21'], 'B1', 3, [
    q('w21-viewpoint', '叙事视角', 'rewrite', '改为第一人称叙述：Elle marchait quand elle a entendu un bruit.', "Je marchais quand j'ai entendu un bruit.", '切换叙事视角时，人称和两种过去时的变位都必须同步变化。'),
  ]),
  ...pack(['grammar-week-22'], 'B1', 3, [
    q('w22-backshift', '时态呼应初步', 'rewrite', "按过去时呼应改为间接引语，保留语序，将时间状语换成以原说话日为参照的相对表达：Il a dit : « J’ai fini hier. »", "Il a dit qu'il avait fini la veille.", '过去转述中复合过去时后移为愈过去时，hier 改为 la veille。'),
  ]),
  ...pack(['grammar-week-23'], 'B1', 3, [
    q('w23-agreement-review', '过去分词配合总复习', 'multiple-choice', 'Les photos qu’elle a ___ sont nettes.', 'prises', '前置阴性复数 COD que 指 photos，prendre 的过去分词配合为 prises。', ['pris', 'prise', 'prises', 'prisent']),
  ]),
  ...pack(['grammar-week-24'], 'B1', 3, [
    q('w24-overlap-extra', 'quand / lorsque / pendant que', 'multiple-choice', "连接两个同时持续的动作：Il lisait ___ je préparais le dîner.", 'pendant que', '两个持续且同时发生的过去动作使用 pendant que 连接。', ['pendant que', 'après que', 'depuis', 'il y a']),
    q('w24-before-extra', 'avant que / après que', 'fill-blank', "用虚拟式现在时填空：Téléphone-moi avant que tu ne ___.（partir）", 'partes', 'avant que 引出尚未实现的动作，使用虚拟式 partes。'),
    q('w24-ago-extra', 'depuis / pendant / il y a', 'multiple-choice', "表达在“两天前”遇见：Je l’ai rencontré ___ deux jours.", 'il y a', '表示从现在回看“……以前”的完成时间点使用 il y a。', ['il y a', 'depuis', 'pendant', 'dans']),
  ]),
  ...pack(['grammar-week-25'], 'B1', 3, [
    q('w25-dont-extra', 'dont', 'multiple-choice', 'Voici l’auteur ___ les romans sont traduits partout.', 'dont', 'dont 可表达所属关系，相当于 les romans de cet auteur。', ['dont', 'que', 'où', 'lequel']),
    q('w25-auquel-extra', 'lequel 系列', 'multiple-choice', 'Le projet ___ je participe commence demain.', 'auquel', 'participer à 要求介词 à；阳性单数 projet 对应 auquel。', ['auquel', 'duquel', 'laquelle', 'dont']),
  ]),
  ...pack(['grammar-week-26'], 'B1', 3, [
    q('w26-ce-dont-extra', 'ce dont', 'multiple-choice', 'Je sais exactement ___ il parle.', 'ce dont', 'parler de 要求 de，因此未知先行内容使用 ce dont。', ['ce dont', 'ce que', 'ce qui', 'ce où']),
    q('w26-relative-contrast', '关系从句对比', 'multiple-choice', 'Choisis ___ te convient le mieux.', 'ce qui', '关系结构在从句中作 convient 的主语，使用 ce qui。', ['ce qui', 'ce que', 'ce dont', 'ce lequel']),
  ]),
  ...pack(['grammar-week-27'], 'B1', 3, [
    q('w27-negative-order', '命令式肯定与否定语序', 'rewrite', '把肯定命令改成否定：Donnez-le-leur.', 'Ne le leur donnez pas.', '否定命令式中代词位于动词前，顺序恢复为 le leur。'),
  ]),
  ...pack(['grammar-week-28'], 'B1', 3, [
    q('w28-preposition-extra', '动词＋介词', 'multiple-choice', 'Nous renonçons ___ cette solution.', 'à', 'renoncer 固定搭配介词 à。', ['à', 'de', 'pour', 'avec']),
    q('w28-chain-extra', '代词链消歧', 'rewrite', "用两个代词替换两个宾语：Elle envoie les documents à ses collègues.", 'Elle les leur envoie.', 'les 替代 documents，leur 替代 à ses collègues；顺序为 les leur。'),
  ]),
  ...pack(['grammar-week-29'], 'B1', 3, [
    q('w29-comme-extra', 'parce que / puisque / comme', 'multiple-choice', '___ il pleuvait, nous sommes restés chez nous.', 'Comme', 'comme 引出原因时通常放在句首。', ['Comme', 'Donc', 'Pourtant', 'Afin que']),
    q('w29-cause-extra', 'à cause de / grâce à', 'multiple-choice', "表达暴风雨造成取消这一负面结果：Le match est annulé ___ la tempête.", 'à cause de', 'à cause de 引出造成负面结果的原因。', ['à cause de', 'grâce à', 'malgré', 'afin de']),
    q('w29-so-much-extra', 'donc / si bien que / tellement…que', 'fill-blank', "用复合过去时填空：Il était tellement fatigué qu’il ___ immédiatement.（s’endormir）", "s'est endormi", 'tellement…que 表达强度带来的结果，完成事件使用复合过去时。'),
  ]),
  ...pack(['grammar-week-30'], 'B1', 3, [
    q('w30-purpose-extra', 'pour / afin de', 'rewrite', '用 afin de 合并：Elle économise. Elle veut voyager.', 'Elle économise afin de voyager.', '两个动作主语相同，可用 afin de 加不定式表达目的。', [], ['Afin de voyager, elle économise.']),
  ]),
  ...pack(['grammar-week-31'], 'B1', 3, [
    q('w31-en-revanche-extra', 'mais / en revanche / tandis que', 'multiple-choice', 'Ce modèle est rapide ; ___, il consomme beaucoup.', 'en revanche', 'en revanche 引出与前项形成对照的另一方面。', ['en revanche', 'donc', 'puisque', 'afin que']),
    q('w31-even-if-extra', 'bien que / même si', 'multiple-choice', "表达“即使不同意，也应听取”的让步关系：___ tu n’es pas d’accord, écoute son argument.", 'Même si', 'même si 表示让步，后接直陈式。', ['Même si', 'Bien que', 'Afin que', 'Parce que']),
    q('w31-certes-extra', 'certes…toutefois', 'multiple-choice', 'Certes, la réforme est utile ; ___, elle reste coûteuse.', 'toutefois', 'certes…toutefois 先承认一点，再提出限制。', ['toutefois', 'donc', 'puisque', 'ainsi que']),
  ]),
  ...pack(['grammar-week-32'], 'B1', 3, [
    q('w32-agent-extra', '施事者表达', 'multiple-choice', '指出颁奖动作的施事者（由市长颁奖）：Le prix a été remis ___ le maire.', 'par', '被动态中具体动作的施事者通常由 par 引出。', ['par', 'de', 'à', 'pour']),
  ]),
  ...pack(['grammar-week-33'], 'B1', 3, [
    q('w33-emotion-trigger', '虚拟式触发语义', 'fill-blank', "用虚拟式现在时填空：Je suis heureux que vous ___.（venir）", 'veniez', '情感评价 heureux que 触发虚拟式，venir 的 vous 形式是 veniez。'),
  ]),
  ...pack(['grammar-week-34'], 'B1', 4, [
    q('w34-real-condition', '三类 si 句', 'multiple-choice', "主句用简单将来时表达现实条件下的未来结果：Si vous avez le temps, vous ___ nous rejoindre.", 'pourrez', 'si + 现在时表达现实条件，主句可使用简单将来时。', ['pourrez', 'pourriez', 'auriez pu', 'pouviez']),
  ]),
  ...pack(['grammar-week-36'], 'B1', 4, [
    q('w36-paragraph-extra', '衔接与段落', 'multiple-choice', '___, cette analyse montre que la mesure doit être ajustée.', 'En conclusion', 'en conclusion 明确标记文章最后的综合判断。', ['En conclusion', 'À cause de', 'Bien que', 'Pour que']),
  ]),

  ...pack(['grammar-week-37', 'grammar-week-38'], 'B2', 4, [
    q('w37-argument-extra', '论证组织', 'rewrite', "用 parce que 连接观点与理由，以 Cette mesure est nécessaire 开头：Cette mesure est nécessaire. Elle réduit les émissions.", 'Cette mesure est nécessaire parce qu’elle réduit les émissions.', '用 parce que 把立场与直接支撑它的理由连接起来。'),
    q('w37-opposition-extra', '表达同意与反对', 'multiple-choice', 'Je souscris ___ cette proposition, sous réserve d’un financement clair.', 'à', '正式表达 souscrire à une proposition 表示赞同某项提议。', ['à', 'de', 'pour', 'avec']),
  ]),
  ...pack(['grammar-week-39', 'grammar-week-40'], 'B2', 4, [
    q('w39-pronoun-extra', '双宾语代词深化', 'rewrite', "用两个代词替换两个宾语：Nous présenterons la solution aux clients.", 'Nous la leur présenterons.', '直接宾语 la 位于间接宾语 leur 前，并置于将来时动词前。'),
  ]),
  ...pack(['grammar-week-43', 'grammar-week-44'], 'B2', 4, [
    q('w43-cause-extra', '原因表达深化', 'multiple-choice', '选择引出客观原因的介词短语：La plateforme a été suspendue ___ défaut de sécurité.', 'du fait d’un', 'du fait de 引出客观原因；与 un 连用时 de 省音，构成 du fait d’un défaut de sécurité。', ['du fait d’un', 'bien que', 'afin que', 'quant à']),
    q('w43-report-extra', '过去时中的间接引语', 'rewrite', "按过去时呼应改为间接引语，保留语序，将时间状语换成以原说话日为参照的相对表达：Il a affirmé : « Je reviendrai demain. »", "Il a affirmé qu'il reviendrait le lendemain.", '过去转述中简单将来时后移为条件式，demain 改为 le lendemain。'),
  ]),
  ...pack(['grammar-week-47', 'grammar-week-48'], 'B2', 4, [
    q('w47-location-extra', '地点表达深化', 'multiple-choice', 'Le refuge est situé ___ 1 800 mètres d’altitude.', 'à', '表达精确海拔位置使用 à + 数值 + mètres d’altitude。', ['à', 'en', 'sur', 'chez']),
    q('w47-comparison-extra', '细化比较', 'multiple-choice', 'Ce quartier est deux fois ___ dense que le centre.', 'moins', 'deux fois moins + 形容词 + que 可表达量化后的较低程度。', ['moins', 'le moins', 'aussi de', 'mieux']),
  ]),
  ...pack(['grammar-week-49', 'grammar-week-50'], 'B2', 4, [
    q('w49-generic-extra', '泛指词', 'multiple-choice', '___ peut vérifier cette information dans le rapport public.', 'Chacun', 'chacun 表示群体中的每一个人，作单数主语。', ['Chacun', 'Aucun de', 'Quelconque de', 'Autrui les']),
    q('w49-nominal-extra', '名词化深化', 'fill-blank', 'L’___ des résultats exige de la prudence.（interpréter）', 'interprétation', '动词 interpréter 名词化为 interprétation；元音前 la 省音为 l’。'),
  ]),
  ...pack(['grammar-week-51', 'grammar-week-52'], 'B2', 4, [
    q('w51-time-extra', '时间从句深化', 'fill-blank', "用先将来时填空：Une fois que l’équipe ___ les données, elle publiera l’étude.（vérifier）", 'aura vérifié', '从句动作将在发布前完成，使用先将来时 aura vérifié。'),
    q('w51-focus-extra', '强调结构', 'rewrite', '用 c’est…que 强调原因：Nous avons reporté l’essai à cause du vent.', "C'est à cause du vent que nous avons reporté l'essai.", 'c’est…que 把原因补语置于焦点位置。'),
  ]),
  ...pack(['grammar-week-53', 'grammar-week-54'], 'B2', 4, [
    q('w53-ratio-extra', '比例与数量表达', 'multiple-choice', 'Un participant ___ cinq a abandonné l’étude.', 'sur', 'un sur cinq 表示“五人中一人”，分母清楚。', ['sur', 'de', 'par', 'entre']),
    q('w53-limit-extra', '数据限定', 'multiple-choice', "选择表示“考虑到”误差范围的限定表达：La hausse semble réelle, ___ la marge d’erreur.", 'compte tenu de', 'compte tenu de 引出解释结论时必须考虑的限制因素。', ['compte tenu de', 'afin de', 'bien que', 'grâce à']),
  ]),
  ...pack(['grammar-week-55', 'grammar-week-56'], 'B2', 4, [
    q('w55-participle-extra', '现在分词', 'fill-blank', "用现在分词填空：Les étudiants ___ à l’étranger développent d’autres stratégies.（vivre）", 'vivant', '现在分词 vivant 修饰 étudiants，表达同时具备的状态。'),
    q('w55-verbal-adjective-extra', '副动词与动形容词', 'multiple-choice', 'Cette méthode est particulièrement ___.', 'convaincante', '这里需要与阴性单数 méthode 配合的动形容词 convaincante。', ['convaincante', 'en convainquant', 'convaincu', 'convainquant de']),
  ]),
  ...pack(['grammar-week-57', 'grammar-week-58'], 'B2', 5, [
    q('w57-future-extra', '先将来时', 'fill-blank', "用先将来时填空：D’ici juin, ils ___ le nouveau système.（installer）", 'auront installé', 'd’ici juin 表示未来截止点，届时已完成的动作使用先将来时。'),
    q('w57-manner-extra', '方式表达', 'multiple-choice', 'La réforme sera mise en œuvre ___ progressive.', 'de façon', 'de façon + 形容词构成正式的方式表达。', ['de façon', 'à cause', 'en dépit', 'de peur']),
  ]),
  ...pack(['grammar-week-63'], 'B2', 5, [
    q('w63-targeted-error', '高频错误定向复盘', 'rewrite', '改正：Bien qu’il est tard, nous continuons.', 'Bien qu’il soit tard, nous continuons.', 'bien que 表达让步并触发虚拟式，因此 est 改为 soit。'),
  ]),
  ...pack(['grammar-week-64'], 'B2', 5, [
    q('w64-error-review-extra', '个人高频错误总复盘', 'rewrite', '改正：Les lettres que j’ai écrit sont longues.', 'Les lettres que j’ai écrites sont longues.', '前置阴性复数 COD que 指 lettres，过去分词必须配合为 écrites。'),
    q('w64-evidence-extra', '复杂句中的时态与语式', 'multiple-choice', '用条件式过去时的被动态表达过去未实现的结果：Si les recommandations avaient été suivies, la crise ___ évitée.', 'aurait été', 'si 从句用愈过去时，过去未实现的被动结果用 aurait été évitée；évitée 与阴性单数 crise 配合。', ['aurait été', 'serait', 'sera', 'soit']),
    q('w64-style-extra', 'B2 文体选择', 'rewrite', "以 Nous avons constaté que 开头，将 ça 改为 cela、marcher 改为 fonctionner，并补全 ne…pas：On a vu que ça marche pas.", 'Nous avons constaté que cela ne fonctionne pas.', '正式书面语用更明确的主语和 constater，并保留完整否定 ne…pas。'),
  ]),
]
