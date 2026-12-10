// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyFile, examIdentity, itemId, locateSections, parseAnswerTable, validateSection } from '../../scripts/content/exams/parse.mjs'
import { answerText, candidateText, fixturePdf, fixtureId, writeFixtureSource } from '../../scripts/content/exams/fixture.mjs'
import { importExams } from '../../scripts/content/exams/import.mjs'
import { readPdf } from '../../scripts/content/exams/pdf.mjs'

const folders = []
async function temporary() { const root = await mkdtemp(join(tmpdir(), 'exam-import-test-')); folders.push(root); return root }
afterEach(async () => { await Promise.all(folders.splice(0).map((p) => rm(p, { recursive: true, force: true }))) })
const pages = (text) => [{ number: 1, text, hasText: true }]
const validate = (answer = answerText(), candidate = candidateText(), extra = {}) => validateSection({ exam: fixtureId, section: 'co', answerPages: pages(answer), candidatePages: pages(candidate), ...extra })

describe('考试导入（完全自编文字）', () => {
  it('只接 DELF / DALF，按明确名称或文档标题归类，未知不猜', () => {
    expect(examIdentity('delf-a1-1-sujet-9-prim')).toEqual({ level: 'A1.1', audience: 'prim' })
    expect(examIdentity('dalf-c2-sujet-9')).toEqual({ level: 'C2', audience: 'tp' })
    for (const id of ['tef-sujet', 'tcf-sujet', 'dilf-sujet', 'delf-c1-sujet']) expect(examIdentity(id)).toBeNull()
    for (const [file, role] of Object.entries({ 'candidat.pdf': 'candidate', 'corrigé.pdf': 'answer', 'correcteur.pdf': 'answer', 'transcriptions.pdf': 'transcript', 'examinateur.pdf': 'examiner', 'surveillant.pdf': 'supervisor', 'grille.pdf': 'rubric', 'integral.mp3': 'audio', 'ancien.wma': 'superseded-audio', 'ancien.m4a': 'superseded-audio', 'autre.pdf': 'unknown' })) expect(classifyFile(file)).toBe(role)
    expect(classifyFile('autre.pdf', 'DOCUMENT RÉSERVÉ AU CANDIDAT')).toBe('candidate')
  })
  it('按物理页定位四项，忽略多标题封面，重复标题不另开分项', () => {
    const sections = locateSections(["Compréhension de l'oral\nCompréhension des écrits", "1 1 Compréhension de l'oral", 'suite', '2 Compréhension des écrits', 'Production écrite', 'Production orale'].map((text, i) => ({ text, number: i + 1 })))
    expect(Object.fromEntries(Object.entries(sections).map(([s, p]) => [s, p.map((v) => v.number)]))).toEqual({ co: [2, 3], ce: [4], pe: [5], po: [6] })
  })
  it('解析带文字/纯字母单选、配对、占位符、是非与开放题，核对到满分', () => {
    const result = validate()
    expect(result.reasons).toEqual([])
    expect(result).toMatchObject({ autoEligible: true, scoreVerified: true, autoCount: 6, autoPoints: 20, total: 25 })
    expect(result.exercises[0].items.map((i) => [i.type, i.answer])).toEqual([['choice', 'A'], ['choice', 'B'], ['boolean', 'true'], ['open', null]])
    expect(result.exercises[1].items[2]).toMatchObject({ type: 'matching', answer: 'none', points: 0, auto: true })
  })
  it('是非加理由或整体给分时只能自评；0.5 分不取整', () => {
    const table = parseAnswerTable(fixtureId, 'ce', pages('EXERCICE 1 1,5 points\n1 Faux : justification obligatoire. 1 point\n2 Toute réponse cohérente. 0,5 point'))
    expect(table[0].items[0]).toMatchObject({ type: 'boolean', auto: false, requiresJustification: true, points: 1 })
    expect(table[0].items[1]).toMatchObject({ type: 'open', auto: false, points: 0.5 })
    const merged = validate(answerText().replace('3 Vrai 1 point', '3 Vrai : il est neuf. 1 point'))
    expect(merged.autoPoints).toBe(19)
  })
  it('题号或题分失败仅降级该练习，其余继续自动判；分项总分错误不越过 25 分预算', () => {
    for (const result of [validate(answerText().replace('5 points\n2 B', '4 points\n2 B')), validate(answerText(), candidateText().replace('2. Choisissez', '7. Choisissez')), validate(answerText().replace('2 B.', '1 B.'))]) {
      expect(result.autoPoints).toBe(10)
      expect(result.exercises[0].autoEligible).toBe(false)
      expect(result.exercises[1].autoEligible).toBe(true)
    }
    expect(validate(answerText().replace('EXERCICE 2 10', 'EXERCICE 2 9')).autoPoints).toBe(10)
    const overflow = validate('EXERCICE 1 30 points\n1 A. 30 points', 'EXERCICE 1 30 points\n1. Un choix ? 30 points')
    expect(overflow.autoPoints).toBe(0)
  })
  it('单选连续 A–C，练习出现 D 则连续 A–D；不从文字答案猜字母；ID 保持原规则', () => {
    const result = validate(answerText(), candidateText().replace('A. Bleu. B. Rouge. C. Vert.', '图片选项'))
    expect(result.autoPoints).toBe(20)
    expect(result.exercises[0].items[0].options).toEqual(['A', 'B', 'C'])
    const fourth = validate(answerText().replace('2 B.', '2 D.'), candidateText().replace('A. Bleu. B. Rouge. C. Vert.', '图片选项'))
    expect(fourth.exercises[0].items[0].options).toEqual(['A', 'B', 'C', 'D'])
    const invalid = validate(answerText().replace('2 B.', '2 E.'))
    expect(invalid.exercises[0].items[1]).toMatchObject({ type: 'open', auto: false })
    expect(itemId(fixtureId, 'co', 1, 2)).toMatch(/^[a-z0-9][a-z0-9-]{1,40}$/)
    expect(itemId(fixtureId, 'co', 1, 2)).toBe(itemId(fixtureId, 'co', '1', '2'))
    expect(itemId(fixtureId, 'co', 1, 2)).not.toBe(itemId(fixtureId, 'ce', 1, 2))
  })
  it('扫描考生册只用官方分值自检；答案扫描关闭本项，其他文件扫描不波及听读', async () => {
    const scanned = [{ number: 1, text: '', hasText: false }]
    expect(validate(undefined, undefined, { candidatePages: scanned }).autoPoints).toBe(20)
    expect(validate(answerText().replace('EXERCICE 2 10', 'EXERCICE 2 9'), undefined, { candidatePages: scanned }).autoPoints).toBe(0)
    expect(validate(undefined, undefined, { answerPages: scanned }).autoPoints).toBe(0)
    // A blank continuation must not make a readable, mismatched exercise bypass its check.
    expect(validate(undefined, candidateText().replace('2. Choisissez', '7. Choisissez'), { candidatePages: [...pages(candidateText().replace('2. Choisissez', '7. Choisissez')), ...scanned] }).exercises[0].autoEligible).toBe(false)
    const root = await temporary(), from = join(root, 'source')
    const dir = await writeFixtureSource(from)
    await writeFile(join(dir, 'grille-inconnue.pdf'), fixturePdf(['']))
    const { manifests } = await importExams({ from, to: join(root, 'content'), report: join(root, 'report.md'), dryRun: true })
    expect(manifests[0].sections.co.autoPoints).toBe(20)
    expect(manifests[0].sections.ce.autoPoints).toBe(20)
  })
  it('只采用和该级官方时长相差不超过一倍的时长，其余记警告不采用', async () => {
    const root = await temporary(), from = join(root, 'source')
    const dir = await writeFixtureSource(from)
    // A cover read as « 1 » minute for listening is dropped; 45 minutes of reading stays (A1 table: 20 / 30).
    await writeFile(join(dir, 'candidat.pdf'), fixturePdf([candidateText().replace('Durée : 30 minutes', 'Durée : 1 minute'), candidateText('ce').replace('Durée : 30 minutes', 'Durée : 45 minutes'),
      'Production écrite\nDurée : 20 minutes\nÉcrivez une carte pour inviter un ami.', 'Production orale\nPrésentez votre objet préféré.']))
    const { manifests } = await importExams({ from, to: join(root, 'content'), report: join(root, 'report.md'), dryRun: true })
    expect(manifests[0].sections.co.durationMinutes).toBeNull()
    expect(manifests[0].sections.ce.durationMinutes).toBe(45)
    expect(manifests[0].sections.pe.durationMinutes).toBe(20)
    expect(manifests[0].warnings.some((w) => /co：读出的时长 1 分钟/u.test(w))).toBe(true)
  })
  it('保留文字答案和打钩行原文自评；固定分、逗号小数和乘法分值', () => {
    for (const rule of ['2 points par réponse', 'Chaque réponse : 2 points', '每个答案 2 分']) {
      const table = parseAnswerTable(fixtureId, 'co', pages(`EXERCICE 1 4 points\n${rule}\n1 Le vélo.\n2 Le bus.`))
      expect(table[0].items.map((i) => i.points)).toEqual([2, 2])
      expect(table[0].items.every((i) => i.type === 'open' && !i.auto)).toBe(true)
    }
    const table = parseAnswerTable(fixtureId, 'co', pages('EXERCICE 1 3 points\n1 Horaire () (X) () 1 point\n2 Deux objets : 4 x 0,5 point'))
    expect(table[0].items[0]).toMatchObject({ reference: 'Horaire () (X) () 1 point', type: 'open', auto: false, points: 1 })
    expect(table[0].items[1].points).toBe(2)
    const legacy = parseAnswerTable(fixtureId, 'co', pages('EXERCICE 1 2 points\n➊ Un lieu ? 1 point\nX La forêt.\n❷ Un jour ? 1 point\nX Mardi.'))
    expect(legacy[0].items.map((i) => i.number)).toEqual(['1', '2'])
    expect(legacy[0].items.every((i) => !i.auto)).toBe(true)
    // A per-sub-answer note must not replace the printed row total or bleed into other questions.
    const multi = parseAnswerTable(fixtureId, 'ce', pages('EXERCICE 1 3 points\n1 Deux noms. 2 points\n(1 point par réponse)\n2 A. 1 point'))
    expect(multi[0].items.map((i) => i.points)).toEqual([2, 1])
  })
  it('文件名变体、Partie/(CO) 标题、同页跨分项与合订 PDF 按页眉归类', async () => {
    for (const name of ['corriges.pdf', 'candidat-corrige.pdf', 'document-correcteur-corrige.pdf']) expect(classifyFile(name)).toBe('answer')
    const sections = locateSections(pages("Partie 1 - COMPRÉHENSION DE L'ORAL\nEXERCICE 1 25 points\n1 A. 25 points\n2 (CE) Compréhension des écrits\nEXERCICE 1 25 points\n1 B. 25 points"))
    expect(sections.co).toHaveLength(1); expect(sections.ce).toHaveLength(1)
    expect(sections.co[0].text).not.toContain('1 B.')
    const root = await temporary(), from = join(root, 'source'), dir = join(from, fixtureId)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'tout.pdf'), fixturePdf([
      'DOCUMENT RESERVE AU CANDIDAT\n' + candidateText(),
      'DOCUMENT RESERVE AUX CORRECTEURS\n' + answerText(),
      'Transcription des documents\nUne phrase inventée et originale pour les tests.',
    ]))
    const { manifests } = await importExams({ from, to: join(root, 'content'), report: join(root, 'report.md'), dryRun: true })
    expect(manifests[0].files[0].pages.map((p) => p.role)).toEqual(['candidate', 'answer', 'transcript'])
    expect(manifests[0].sections.co.autoPoints).toBe(20)
  })
  it('合成 PDF 读文字、渲染图片；导入只写独立输出，保留源文件字节', async () => {
    const root = await temporary(), source = join(root, 'source')
    await writeFixtureSource(source)
    const original = await readFile(join(source, fixtureId, 'candidat.pdf'))
    const result = await importExams({ from: source, to: join(root, 'content'), report: join(root, 'report.md') })
    expect(result.failures).toEqual([])
    const manifest = result.manifests[0]
    expect(manifest.sections.co.autoPoints).toBe(20)
    expect(manifest.sections.ce.autoPoints).toBe(20)
    expect(manifest.files.every((f) => /^[a-f0-9]{64}$/.test(f.sha256))).toBe(true)
    const image = await readFile(join(root, 'content', 'exams', fixtureId, manifest.sections.co.pages[0].image))
    expect(image.subarray(1, 4).toString()).toBe('PNG')
    expect(await readFile(join(source, fixtureId, 'candidat.pdf'))).toEqual(original)
    expect((await readFile(join(root, 'report.md'), 'utf8'))).toContain('1 / 6 / 20')
    const second = await importExams({ from: source, to: join(root, 'content'), report: join(root, 'report2.md') })
    expect(second.failures[0].error).toContain('输出已存在')
  })
  it('空白合成 PDF 保留页面但标为无文字层；拒绝输入覆盖及符号链接输出', async () => {
    const root = await temporary(), source = join(root, 'source'); await mkdir(source)
    const pdf = join(root, 'blank.pdf'); await writeFile(pdf, fixturePdf(['']))
    expect((await readPdf(pdf))[0].hasText).toBe(false)
    await expect(importExams({ from: source, to: source, report: join(root, 'report.md') })).rejects.toThrow('不能相互包含')
    const target = join(root, 'target'); await mkdir(target); await symlink(source, join(target, 'exams'))
    await expect(importExams({ from: source, to: target, report: join(root, 'report.md') })).rejects.toThrow('符号链接')
    await expect(importExams({ from: source, to: join(root, 'other'), report: join(root, 'other', 'report.md') })).rejects.toThrow('报告必须')
  })
})


describe('6b-2 原文仅导入本机内容库', () => {
  it('导入双文字、借同级评分表，--only 仍导入所需材料；报告不含原文', async () => {
    const root = await temporary(), from = join(root, 'source')
    const dir = await writeFixtureSource(from)
    await rm(join(dir, 'grille-pe.pdf')); await rm(join(dir, 'grille-po.pdf'))
    const materialId = 'delf-a1-grilles-authored-tp', material = join(from, materialId)
    await mkdir(material)
    const rubric = 'Production écrite\nClarté de fiction : 25 points.'
    await writeFile(join(material, 'grille-pe.pdf'), fixturePdf([rubric]))
    await writeFile(join(material, 'grille-po.pdf'), fixturePdf(['Production orale\nÉchange de fiction : 25 points.']))
    const result = await importExams({ from, to: join(root, 'content'), report: join(root, 'report.md'), only: fixtureId, dryRun: true })
    expect(result.failures).toEqual([])
    expect(result.manifests).toHaveLength(2)
    const paper = result.manifests.find((m) => m.id === fixtureId)
    expect(paper.sections.pe).toMatchObject({ practice: true, rubricSource: materialId })
    expect(paper.sections.pe.promptText).toContain('Ecrivez une carte')
    expect(paper.sections.pe.rubricText).toContain('Clarte de fiction')
    expect(paper.sections.po.rubricSource).toBe(materialId)
    const report = await readFile(join(root, 'report.md'), 'utf8')
    expect(report).not.toContain('Clarte de fiction'); expect(report).not.toContain('Ecrivez une carte')
  })
  it('有自己扫描评分表时存 null，部分扫描题目不发送残文', async () => {
    const root = await temporary(), from = join(root, 'source'), dir = await writeFixtureSource(from)
    await writeFile(join(dir, 'grille-pe.pdf'), fixturePdf(['']))
    await writeFile(join(dir, 'candidat.pdf'), fixturePdf(['Production écrite\nUne consigne inventée.', '', 'Production orale\nUne parole inventée.']))
    const result = await importExams({ from, to: join(root, 'content'), report: join(root, 'report.md'), dryRun: true })
    const section = result.manifests[0].sections.pe
    expect(section.promptText).toBeNull(); expect(section.rubricText).toBeNull()
    expect(section.rubricSource).toBe(fixtureId)
  })
})
