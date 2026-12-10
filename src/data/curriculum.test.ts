import { describe, expect, it } from "vitest";

import { CURRICULUM_WEEKS, WEEKLY_PLANNED_MINUTES } from "./curriculum";

describe("64 周课程种子", () => {
  it("恰好包含连续且唯一的 1—64 周", () => {
    const ids = CURRICULUM_WEEKS.map((week) => week.id);

    expect(CURRICULUM_WEEKS).toHaveLength(64);
    expect(ids).toEqual(Array.from({ length: 64 }, (_, index) => index + 1));
    expect(new Set(ids).size).toBe(64);
  });

  it("严格遵守六个阶段的范围与数量", () => {
    const stageCases = [
      { stage: "START", start: 1, end: 2, count: 2 },
      { stage: "A1", start: 3, end: 10, count: 8 },
      { stage: "A2", start: 11, end: 20, count: 10 },
      { stage: "B1", start: 21, end: 36, count: 16 },
      { stage: "B2", start: 37, end: 60, count: 24 },
      { stage: "INTEGRATION", start: 61, end: 64, count: 4 },
    ] as const;

    for (const stageCase of stageCases) {
      const weeks = CURRICULUM_WEEKS.filter(
        (week) => week.stage === stageCase.stage,
      );

      expect(weeks).toHaveLength(stageCase.count);
      expect(weeks.map((week) => week.id)).toEqual(
        Array.from(
          { length: stageCase.end - stageCase.start + 1 },
          (_, index) => stageCase.start + index,
        ),
      );
    }
  });

  it("把 B2 实现为 12 单元乘两周，并固定 input → production 节奏", () => {
    const b2Weeks = CURRICULUM_WEEKS.filter((week) => week.stage === "B2");

    expect(b2Weeks).toHaveLength(24);

    for (let unit = 1; unit <= 12; unit += 1) {
      const expectedFirstWeek = 37 + (unit - 1) * 2;
      const unitWeeks = b2Weeks.filter((week) => week.editUnit === unit);

      expect(unitWeeks.map((week) => week.id)).toEqual([
        expectedFirstWeek,
        expectedFirstWeek + 1,
      ]);
      expect(unitWeeks.map((week) => week.editWeek)).toEqual([
        "input",
        "production",
      ]);
      expect(unitWeeks[0]?.writing.targetMax).toBeLessThanOrEqual(150);
      expect(unitWeeks[1]?.writing.targetMin).toBe(250);
      expect(unitWeeks[1]?.writing.targetMax).toBe(350);
    }
  });

  it("每周都有完整字段与固定十小时分配", () => {
    const expectedMinutes = {
      vocabulary: 120,
      grammar: 120,
      input: 120,
      writing: 180,
      review: 60,
    };

    expect(WEEKLY_PLANNED_MINUTES).toEqual(expectedMinutes);

    for (const week of CURRICULUM_WEEKS) {
      expect(week.title.trim()).not.toBe("");
      expect(week.focus.trim()).not.toBe("");
      expect(week.vocabulary.length).toBeGreaterThan(0);
      expect(week.vocabulary.every((item) => item.trim() !== "")).toBe(true);
      expect(week.vocabularyTarget.trim()).not.toBe("");
      expect(week.grammar.length).toBeGreaterThan(0);
      expect(week.grammar.every((item) => item.trim() !== "")).toBe(true);
      expect(week.input.trim()).not.toBe("");
      expect(week.writing.title.trim()).not.toBe("");
      expect(week.writing.prompt.trim()).not.toBe("");
      expect(week.writing.genre.trim()).not.toBe("");
      expect(week.writing.targetMin).toBeGreaterThan(0);
      expect(week.writing.targetMax).toBeGreaterThanOrEqual(
        week.writing.targetMin,
      );
      expect(typeof week.writing.rewriteRequired).toBe("boolean");
      expect(week.assessment.trim()).not.toBe("");
      expect(week.resourceIds.length).toBeGreaterThan(0);
      expect(week.plannedMinutes).toEqual(expectedMinutes);
      expect(
        Object.values(week.plannedMinutes).reduce(
          (sum, minutes) => sum + minutes,
          0,
        ),
      ).toBe(600);
    }
  });

  it("只在关键出口周提供可核验的阶段标准", () => {
    const exitWeeks = CURRICULUM_WEEKS.filter(
      (week) => week.exitStandard !== undefined,
    );

    expect(exitWeeks.map((week) => week.id)).toEqual([10, 20, 36, 60, 64]);
    for (const week of exitWeeks) {
      expect(week.exitStandard?.length).toBeGreaterThanOrEqual(4);
      expect(
        week.exitStandard?.every((standard) => standard.trim() !== ""),
      ).toBe(true);
    }
  });
});
