import { describe, expect, it } from "vitest";
import { trackerDays } from "./OverviewPage";

describe("OverviewPage trackerDays", () => {
  const now = Math.floor(Date.parse("2026-04-20T12:00:00Z") / 1000);

  it("无装机记录的日期输出 empty 状态，有记录日期按成败比例分类", () => {
    const days = trackerDays(
      [
        { day: "2026-04-20", ready: 3, failed: 0 },
        { day: "2026-04-19", ready: 1, failed: 1 },
        { day: "2026-04-18", ready: 0, failed: 2 },
        { day: "2026-04-17", ready: 0, failed: 0 },
      ],
      now,
    );

    expect(days).toHaveLength(30);
    expect(days[0]?.date).toBe("2026-03-22");
    expect(days[29]).toEqual({ date: "2026-04-20", ratio: 1, status: "ok" });
    expect(days[28]).toEqual({ date: "2026-04-19", ratio: 0.5, status: "degraded" });
    expect(days[27]).toEqual({ date: "2026-04-18", ratio: 0, status: "down" });
    expect(days[26]).toEqual({ date: "2026-04-17", ratio: 0, status: "empty" });
    expect(days[0]).toEqual({ date: "2026-03-22", ratio: 0, status: "empty" });
  });

  it("outcomes 为空时全部 30 天均为 empty 状态", () => {
    const days = trackerDays([], now);
    expect(days).toHaveLength(30);
    expect(days.every((day) => day.status === "empty" && day.ratio === 0)).toBe(true);
  });
});
