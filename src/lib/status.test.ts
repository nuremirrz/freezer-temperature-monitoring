import { describe, it, expect } from "vitest";
import { deriveUnitStatus, deriveLocationStatus, countStatuses } from "./status";

describe("deriveUnitStatus", () => {
  it("calls a fault an alert, whatever else is open", () => {
    expect(deriveUnitStatus([{ type: "temp_out_of_range" }], true)).toBe("alert");
    expect(deriveUnitStatus([{ type: "not_cooling" }], true)).toBe("alert");
    expect(deriveUnitStatus([{ type: "offline" }, { type: "not_cooling" }], false)).toBe("alert");
  });

  it("is offline on an open offline alert, and on a unit that has never reported", () => {
    expect(deriveUnitStatus([{ type: "offline" }], true)).toBe("offline");
    expect(deriveUnitStatus([], false)).toBe("offline");
  });

  it("is normal only when it is reporting and nothing is open", () => {
    expect(deriveUnitStatus([], true)).toBe("normal");
  });
});

describe("deriveLocationStatus", () => {
  /**
   * The one this exists for. The rest of the function asks "is any unit bad?", and for a
   * restaurant with nothing installed the answer is no — so it used to come out green and sat
   * on the map looking exactly like one we are watching. Green must mean we are looking.
   */
  it("calls a restaurant with no equipment offline, not normal", () => {
    expect(deriveLocationStatus([])).toBe("offline");
  });

  it("takes the worst unit otherwise", () => {
    expect(deriveLocationStatus(["normal", "offline", "alert"])).toBe("alert");
    expect(deriveLocationStatus(["normal", "offline"])).toBe("offline");
    expect(deriveLocationStatus(["normal", "normal"])).toBe("normal");
  });
});

describe("countStatuses", () => {
  it("counts every bucket, including the empty ones", () => {
    expect(countStatuses(["normal", "alert", "normal"])).toEqual({ normal: 2, alert: 1, offline: 0 });
    expect(countStatuses([])).toEqual({ normal: 0, alert: 0, offline: 0 });
  });
});
