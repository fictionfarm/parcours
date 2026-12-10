import { describe, expect, it } from 'vitest'
import { extractExerciseRewriteSource, unchangedRewriteIssue } from './exerciseRewriteSource.mjs'
import { prepareExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'

describe('explicit rewrite source followed by instructions', () => {
  const prompt = '将两个独立陈述改为“正式赞同目标，但不赞同方法”的一句话。原句：« Je partage votre objectif. Je ne partage pas votre méthode. » 仅将第一处 partage 改为 souscrire à 的适当现在时形式；第二句压缩为 mais pas + 原名词组，并保留其所需介词。骨架：Je … votre objectif, mais pas … votre méthode.'

  it('extracts the third real B2 batch q18 source and retains both instruction sides', () => {
    const extracted = extractExerciseRewriteSource(prompt)
    expect(extracted.source.trim()).toBe('Je partage votre objectif. Je ne partage pas votre méthode.')
    expect(extracted.instruction).toContain('将两个独立陈述改为')
    expect(extracted.instruction).toContain('仅将第一处 partage 改为 souscrire à')
    expect(extracted.instruction).toContain('骨架：Je … votre objectif, mais pas … votre méthode.')
    expect(extracted.instruction).not.toContain(extracted.source)
    const prepared = prepareExercisePedagogyAudit([{ id: 'q18', type: 'rewrite', prompt, options: [],
      answer: 'Je souscris à votre objectif, mais pas à votre méthode.', acceptableAnswers: [],
      explanation: '保留赞同对象与对方法的保留。', conceptKey: '表达同意与反对', difficulty: 3 }],
    { kind: 'grammar', level: 'B2', concepts: ['表达同意与反对'], learnerContext: { scope: 'unit' } })
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].source).toEqual(extracted)
  })

  it.each([
    '原句：« Je lis un livre. » 改为过去时。',
    '改为过去时。原句: « Je lis un livre. » 保留主语。',
    '改为过去时。原句：« Je lis un livre. »',
  ])('accepts one explicit source at any position: %s', (value) => {
    expect(extractExerciseRewriteSource(value)?.source.trim()).toBe('Je lis un livre.')
  })

  it.each(['一个', '两个', '三个'])('separates an explicitly introduced source from a later %s-sentence skeleton', (count) => {
    const source = 'Je partage votre objectif. Je refuse cette méthode.'
    const value = `将下面法语引号内的完整原句改写为${count}完整法语句子：« ${source} » 使用 souscrire à 表达赞同。固定骨架：“Je … votre objectif, mais pas … cette méthode.” 只提交完整句子。`
    const result = extractExerciseRewriteSource(value)
    expect(result?.source.trim()).toBe(source)
    expect(result?.instruction).toContain('固定骨架：')
    expect(result?.instruction).not.toContain(source)
  })

  it('recognizes an explicit correction-and-rewrite source', () => {
    expect(extractExerciseRewriteSource('将下面法语引号内的完整原句纠正并改写为两个完整法语句子：« Je lis un livre. » 保留事实。')?.source.trim()).toBe('Je lis un livre.')
  })

  it('retains explicit source-label precedence when the task also names a text object', () => {
    const extracted = extractExerciseRewriteSource('修正错误摘要：« Je lis un livre. » 骨架：“Je … un livre.” 保留主语。')
    expect(extracted?.source.trim()).toBe('Je lis un livre.')
    expect(extracted?.instruction).toContain('骨架：“Je … un livre.”')
  })

  it('keeps the real B2 q21 operation prefix separate from its single French source', () => {
    const question = {
      id: 'q21', type: 'rewrite',
      prompt: '背景：安装共享冰箱尚未实施；缺少卫生检查人员是当前事实。改写原句：将预期收益置于前面并改用条件式现在时；用 Certes… toutefois… 代替因果连接，分句之间用分号；当前人员事实保留现在时。除连接表达、分句顺序和 réduit 的形式外，不改变其他词；句末用句号。原句：« La commune manque de personnel pour les contrôles sanitaires ; par conséquent, l’installation de réfrigérateurs partagés réduit le gaspillage alimentaire. »',
      options: [],
      answer: 'Certes, l’installation de réfrigérateurs partagés réduirait le gaspillage alimentaire ; toutefois, la commune manque de personnel pour les contrôles sanitaires.',
      acceptableAnswers: [], explanation: '保留当前事实，以指定条件式表达预期收益，并将因果关系改为让步限制。',
      conceptKey: '原因与结果深化', difficulty: 4,
    }
    const extracted = extractExerciseRewriteSource(question.prompt)
    expect(extracted?.source.trim()).toBe('La commune manque de personnel pour les contrôles sanitaires ; par conséquent, l’installation de réfrigérateurs partagés réduit le gaspillage alimentaire.')
    expect(extracted?.instruction).toContain('背景：安装共享冰箱尚未实施')
    expect(extracted?.instruction).toContain('改写原句：将预期收益置于前面并改用条件式现在时')
    expect(extracted?.instruction).not.toContain(extracted.source)
    const prepared = prepareExercisePedagogyAudit([question], {
      kind: 'grammar', level: 'B2', concepts: ['原因与结果深化'], learnerContext: { scope: 'unit' },
    })
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].source).toEqual(extracted)
  })

  // Real repair-result at 2026-09-18T03:42:06.743Z: quoted speaker context must not replace the labeled target.
  it.each([
  {
    "id": "q18",
    "prompt": "根据会议记录修正原文，并提交完整的两句话。记录：协会支持减少垃圾；共用设备尚未购置，节约费用只是预测；设备的存放费用已超过预算，因此协会不支持立即采购，但没有否定共用设备本身。原文：« Les associations rejettent l’objectif de réduire les déchets et l’achat immédiat du matériel, car le stockage dépasse le budget. Le matériel partagé a déjà réduit les dépenses ; par conséquent, son stockage dépasse le budget. » 第一句保留原文的信息顺序，用 partager 与 mais pas 重新界定立场，保留 car 及其后的理由。第二句保留两个分句的顺序，自行从 Certes、toutefois、par conséquent 中选两个不同表达组织关系；把不受记录支持的既成结果改为条件式现在时，删除 déjà，其余词保留。不得删除 son stockage 或用无明确先行词的代词代替费用名称。第一句在 mais pas、car 前加逗号；第二句分句间用分号，所选连接表达后加逗号。",
    "answer": "Les associations partagent l’objectif de réduire les déchets, mais pas l’achat immédiat du matériel, car le stockage dépasse le budget. Certes, le matériel partagé réduirait les dépenses ; toutefois, son stockage dépasse le budget.",
    "conceptKey": "表达同意与反对",
    "difficulty": 4,
    "source": "Les associations rejettent l’objectif de réduire les déchets et l’achat immédiat du matériel, car le stockage dépasse le budget. Le matériel partagé a déjà réduit les dépenses ; par conséquent, son stockage dépasse le budget."
  },
  {
    "id": "q19",
    "prompt": "依据技术记录重写原文，提交两个完整句子。记录：新的货运自行车服务尚未启动；它可能减少配送排放，但唯一充电室目前夜间关闭，立即启动可能使早班配送延误。原文：« Le nouveau service réduit les émissions des livraisons parce que l’unique local de recharge ferme la nuit. Un lancement immédiat a déjà retardé les livraisons du matin parce que le nouveau service réduit les émissions. » 第一句保留两个命题及其先后顺序，自行从 Certes、toutefois、par conséquent 中选两个表达修复逻辑。第二句保留“启动—延误”命题，以 parce que 引出第一句中真正支持该风险的完整命题，不得用收益充当延误原因，也不要用代词替换名词。按本题要求，所有预期作用用条件式现在时：保留收益动词 réduire，将已发生的延误改为 risquer de retarder，删除 déjà；当前事实的词语及时态不变。不得新增其他事实。第一句分句间用分号、连接表达后用逗号；第二句内部不用逗号。",
    "answer": "Certes, le nouveau service réduirait les émissions des livraisons ; toutefois, l’unique local de recharge ferme la nuit. Un lancement immédiat risquerait de retarder les livraisons du matin parce que l’unique local de recharge ferme la nuit.",
    "conceptKey": "原因与结果深化",
    "difficulty": 4,
    "source": "Le nouveau service réduit les émissions des livraisons parce que l’unique local de recharge ferme la nuit. Un lancement immédiat a déjà retardé les livraisons du matin parce que le nouveau service réduit les émissions."
  },
  {
    "id": "q20",
    "prompt": "根据两人的发言修正会议摘要，提交两句完整法语。Paul：« Réduisons les impressions en supprimant immédiatement tous les formulaires papier. » Nora：« Moins imprimer, oui. Mais plusieurs usagers ne peuvent pas remplir les formulaires numériques sans aide. Un accompagnement serait nécessaire avant cette suppression. » 错误摘要：« Nora rejette l’objectif de réduire les impressions et la suppression immédiate de tous les formulaires papier. Cette suppression permettrait à tous les usagers de remplir les formulaires numériques sans aide parce que plusieurs usagers ont besoin d’un accompagnement. » 第一句用 partager、mais pas 修正 Nora 的赞同范围，保留两个名词短语及其顺序。第二句保留 parce que 后的事实；删除与发言不符的前半句，改为建议，同时自行判断 accompagner les usagers 与 supprimer les formulaires papier 的先后关系。建议只用 Il serait préférable de、d’abord、puis de 及这两个动作；d’abord 紧接第一个不定式，puis de 前加逗号，理由放在全句最后。不得增加其他内容；第一句 mais pas 前加逗号。",
    "answer": "Nora partage l’objectif de réduire les impressions, mais pas la suppression immédiate de tous les formulaires papier. Il serait préférable d’accompagner d’abord les usagers, puis de supprimer les formulaires papier parce que plusieurs usagers ont besoin d’un accompagnement.",
    "conceptKey": "表达同意与反对",
    "difficulty": 4,
    "source": "Nora rejette l’objectif de réduire les impressions et la suppression immédiate de tous les formulaires papier. Cette suppression permettrait à tous les usagers de remplir les formulaires numériques sans aide parce que plusieurs usagers ont besoin d’un accompagnement."
  },
  {
    "id": "q21",
    "prompt": "根据项目记录修正原文，回答必须是完整的两句话。记录：共享冰箱尚未安装，减少食物浪费是预计收益；市镇目前缺少卫生检查人员；这一人员缺口可能推迟启用，但还没有发生延期。原文：« La commune manque de personnel pour les contrôles sanitaires ; par conséquent, l’installation de réfrigérateurs partagés a réduit le gaspillage alimentaire. La réduction du gaspillage a déjà retardé l’ouverture. » 第一句保留两个命题，但把关于安装冰箱的命题移到前面；自行从 Certes、toutefois、par conséquent、parce que 中选择两个不同表达组织关系。第二句须修复风险的原因归属：用第一句中实际支持延期风险的事实的概括语 ce manque de personnel 作主语，而非保留原主语；用 risquer de retarder 撤销既成延期的断言，删除 déjà，并从上述列表中另选一个表达放在句首。本题所有预期谓语必须用条件式现在时，当前事实用现在时；其余词不变。第一句分句间用分号，各句首及分号后的连接表达后加逗号。",
    "answer": "Certes, l’installation de réfrigérateurs partagés réduirait le gaspillage alimentaire ; toutefois, la commune manque de personnel pour les contrôles sanitaires. Par conséquent, ce manque de personnel risquerait de retarder l’ouverture.",
    "conceptKey": "原因与结果深化",
    "difficulty": 4,
    "source": "La commune manque de personnel pour les contrôles sanitaires ; par conséquent, l’installation de réfrigérateurs partagés a réduit le gaspillage alimentaire. La réduction du gaspillage a déjà retardé l’ouverture."
  }
])('extracts the explicitly labeled repair source for $id', ({ source, ...fixture }) => {
    const extracted = extractExerciseRewriteSource(fixture.prompt)
    expect(extracted?.source.trim()).toBe(source)
    expect(extracted?.instruction).not.toContain(source)
    if (fixture.id === 'q20') {
      expect(extracted?.instruction).toContain('Paul：« Réduisons les impressions')
      expect(extracted?.instruction).toContain('Nora：« Moins imprimer, oui.')
      expect(extracted?.source.trim()).toMatch(/^Nora rejette/)
    }
    const prepared = prepareExercisePedagogyAudit([{ ...fixture, type: 'rewrite', options: [], acceptableAnswers: [], explanation: '按题面指定的事实与句式改写。' }], {
      kind: 'grammar', level: 'B2', concepts: [fixture.conceptKey], learnerContext: { scope: 'unit' },
    })
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].source).toEqual(extracted)
  })

  // Real High draft input at 2026-09-18T05:41:04.088Z; these sources are explicit
  // task objects, even though the task headers do not contain the word 原句.
  it.each([
    {
      id: 'q18', conceptKey: '表达同意与反对',
      prompt: "改写错误发言：« Je rejette l'objectif de réduire les emballages, parce que la boutique ne dispose pas d'un espace de stockage. »\n事实：发言者赞成减包装，但拒绝批量采购；缺少储存空间解释的是对采购方式的拒绝。改成一句话，修正立场范围及理由的归属。必须用 je 作两个立场分句的主语，分别使用 partager、refuser 的直陈式现在时；保留 l'objectif de réduire les emballages、la boutique ne dispose pas d'un espace de stockage，采购方式只能写 l'achat en gros。使用 mais、parce que 各一次，以 Je 开头；两个立场的先后自行决定。mais 前加逗号，parce que 前不加逗号；不得添加其他内容。",
      source: "Je rejette l'objectif de réduire les emballages, parce que la boutique ne dispose pas d'un espace de stockage.",
      answer: "Je partage l'objectif de réduire les emballages, mais je refuse l'achat en gros parce que la boutique ne dispose pas d'un espace de stockage.",
      acceptableAnswers: [
        "Je partage l'objectif de réduire les emballages, mais je refuse l'achat en gros parce que la boutique ne dispose pas d'un espace de stockage.",
        "Je refuse l'achat en gros parce que la boutique ne dispose pas d'un espace de stockage, mais je partage l'objectif de réduire les emballages.",
      ],
    },
    {
      id: 'q19', conceptKey: '论证组织',
      prompt: "改写论证结构：« Je partage l'objectif de végétaliser la cour, mais je refuse sa fermeture totale parce que les enfants n'ont pas d'autre espace extérieur. »\n保留全部三个命题及各自词汇，不改变支持与反对的对象。取消 mais、parce que，把原来的原因从句改成独立分句，同时改用让步—限制与原因—结果的组织方式。只使用 Certes、toutefois、par conséquent 各一次，每个连接词都置于一个分句开头并接逗号；整句以 Certes 开头，三个分句用分号隔开。命题顺序自行判断，不添加内容。",
      source: "Je partage l'objectif de végétaliser la cour, mais je refuse sa fermeture totale parce que les enfants n'ont pas d'autre espace extérieur.",
      answer: "Certes, je partage l'objectif de végétaliser la cour ; toutefois, les enfants n'ont pas d'autre espace extérieur ; par conséquent, je refuse sa fermeture totale.",
      acceptableAnswers: ["Certes, je partage l'objectif de végétaliser la cour ; toutefois, les enfants n'ont pas d'autre espace extérieur ; par conséquent, je refuse sa fermeture totale."],
    },
    {
      id: 'q20', conceptKey: '论证组织',
      prompt: "修正并重组发言：« Les cuves ont supprimé l'usage d'eau potable ; par conséquent, il faut équiper tous les jardins immédiatement. »\n资料：雨水罐尚未安装；方案只预期替代部分自来水。夏季降雨不稳定，试用可以帮助决定是否扩展。改为三个分句的一句话，必须同时修正效果的证据限度和行动顺序。使用以下词块并作选择：① les cuves / permettre de [réduire 或 supprimer] l'usage d'eau potable ② la pluie / rester irrégulière en été ③ il / être préférable de [tester une cuve avant d'équiper tous les jardins 或 équiper tous les jardins avant de tester une cuve]。将 permettre、être 变为条件式现在时，rester 用直陈式现在时。以 Les cuves 开头，自行安排 toutefois、par conséquent，各一次，均放在分号后并接逗号；不得添加其他词语。",
      source: "Les cuves ont supprimé l'usage d'eau potable ; par conséquent, il faut équiper tous les jardins immédiatement.",
      answer: "Les cuves permettraient de réduire l'usage d'eau potable ; toutefois, la pluie reste irrégulière en été ; par conséquent, il serait préférable de tester une cuve avant d'équiper tous les jardins.",
      acceptableAnswers: ["Les cuves permettraient de réduire l'usage d'eau potable ; toutefois, la pluie reste irrégulière en été ; par conséquent, il serait préférable de tester une cuve avant d'équiper tous les jardins."],
    },
  ])('prepares the actual High draft $id with its task-introduced source', ({ source, ...fixture }) => {
    const extracted = extractExerciseRewriteSource(fixture.prompt)
    expect(extracted?.source.trim()).toBe(source)
    expect(extracted.instruction).toContain(fixture.prompt.slice(0, fixture.prompt.indexOf('：')))
    expect(extracted.instruction).toContain(fixture.prompt.split('\n')[1])
    expect(extracted.instruction).not.toContain(source)
    const prepared = prepareExercisePedagogyAudit([{ ...fixture, type: 'rewrite', options: [], difficulty: 4,
      explanation: '按题面指定的事实与句式改写。' }], {
      kind: 'grammar', level: 'B2', concepts: [fixture.conceptKey], learnerContext: { scope: 'unit' },
    })
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].source).toEqual(extracted)
  })

  it.each([
    '重写陈述', '请纠正以下错误句子', '修正并改写段落', '重组论证',
  ])('recognizes the transformation-and-object grammar beyond the three observed titles: %s', (header) => {
    const extracted = extractExerciseRewriteSource(`${header}：« Je lis un livre. » 保留主语，改为过去时。`)
    expect(extracted?.source.trim()).toBe('Je lis un livre.')
    expect(extracted?.instruction).toContain(header)
    expect(extracted?.instruction).toContain('保留主语，改为过去时。')
  })

  it.each([
    '改为过去时：Je lis un livre.',
    '原句：Je lis un livre.',
    'Réécrivez au passé : « Je lis un livre. »',
    '改为过去时：“Je lis un livre.”',
    'Rewrite in the past: "Je lis un livre."',
  ])('keeps legacy terminal-quote and single-colon extraction: %s', (value) => {
    expect(extractExerciseRewriteSource(value)?.source.trim()).toBe('Je lis un livre.')
  })

  it.each([
    '资料：« Je lis un livre. » 保留主语，改为过去时。',
    '改写要求：« Je lis un livre. » 保留主语。',
    '改写参考答案：« Je lis un livre. » 保留主语。',
    '讨论改写发言：« Je lis un livre. » 保留主语。',
    '改写错误发言：« Je lis un livre. » 或 « Je parle français. » 保留主语。',
    '改写错误发言：« Je lis un livre. » 或 « Je parle français. »',
    '修正并重组发言：« Je lis un livre. » 原句：« Je parle français. » 改为过去时。',
    '改写论证结构：« Je lis un livre. » 原句：Je parle français.',
    '改写错误发言：« Elle dit “Je lis un livre.” » 保留主语。',
    '改写错误发言：« Elle dit « Je lis un livre. » » 保留主语。',
    '改写论证结构：« Je lis un livre. 保留主语。',
    '修正并重组发言：« Je lis un livre. » » 保留主语。',
    '改写错误发言：« Bonjour » 保留主语。',
    '改写 « Je lis un livre. »，保留主语。',
    '改写：« Je lis un livre. »，保留主语。',
    '改写：示例：Je lis un livre.',
    '原句：« Je lis un livre. » 原句：« Je parle français. » 改为过去时。',
    '原句：« Je lis un livre. » 原句：Je parle français.',
    '改写原句：« Je lis un livre. » 原句：« Je parle français. »',
    '改写原句：Je lis un livre. 原句：« Je parle français. »',
    '改写原句：« Je lis un livre. » 原句：Je parle français.',
    '改写原句：将预期收益置于前面。原句：« Je lis un livre. » 原句：Je parle français.',
    '改写原句：将预期收益置于前面。« Je lis un livre. » 原句：« Je parle français. »',
    '改写原句：将预期收益置于前面。原句：« Elle dit “Je lis un livre.” »',
    '原文：« Je lis un livre. » 原句：Je parle français.',
    '原句：Je lis un livre. 错误摘要：« Je parle français. »',
    '原文：Je lis un livre. 错误摘要：« Je parle français. »',
    '错误摘要：« Je lis un livre. » 原文：« Je parle français. »',
    '错误摘要：« Elle dit “Je lis un livre.” » 修正立场。',
    '将原句改写为一个完整法语句子：« Je lis un livre. » 原句：« Je parle français. »',
    '原句：« Elle dit « Je lis un livre. » » 改为过去时。',
    '原句：« Elle dit “Je lis un livre.” » 改为过去时。',
    '“原句：« Je lis un livre. »” 改为过去时。',
    '原句：« Je lis un livre. 改为过去时。',
    '原句：« Je lis un livre. » » 改为过去时。',
    '原句：« Bonjour » 改为过去时。',
  ])('refuses uncertain, multiple or nested source boundaries: %s', (value) => {
    expect(extractExerciseRewriteSource(value)).toBeUndefined()
  })

  it('still rejects an unchanged answer when the transformation follows the source', () => {
    const question = { type: 'rewrite', prompt: '原句：« Je lis un livre. » 改为过去时，保留主语。', answer: 'Je lis un livre.' }
    expect(unchangedRewriteIssue(question)).toContain('改写没有实际变化')
    expect(unchangedRewriteIssue({ ...question, answer: 'Je lisais un livre.', acceptableAnswers: ['Je lis un livre.'] })).toContain('改写没有实际变化')
    expect(unchangedRewriteIssue({ ...question, answer: 'Je lisais un livre.' })).toBeUndefined()
  })

  it.each([
    '原句：« Je lis un livre. » 检查句子，必要时改写，否则保持原样。',
    '原句：« Je lis un livre. » Vérifiez la phrase ; réécrivez-la si nécessaire.',
    'Vérifiez la phrase ; réécrivez-la si nécessaire : « Je lis un livre. »',
  ])('preserves conditional checking instead of forcing a transformation: %s', (value) => {
    expect(unchangedRewriteIssue({ type: 'rewrite', prompt: value, answer: 'Je lis un livre.' })).toBeUndefined()
  })
})
