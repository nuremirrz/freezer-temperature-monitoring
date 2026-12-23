import { describe, it, expect } from "vitest";
import { sortLocations } from "./useLiveStore";
import type { LocationSummary, LocationStatus } from "@/lib/api";

const loc = (name: string, status: LocationStatus, unitsTotal: number): LocationSummary => ({
  id: name,
  name,
  address: "",
  city: "",
  state: "CA",
  zip: "",
  lat: 0,
  lng: 0,
  timezone: "America/Los_Angeles",
  status,
  unitsTotal,
  unitCounts: { normal: 0, alert: 0, offline: 0 },
});

const names = (ls: LocationSummary[]) => ls.map((l) => l.name);

describe("sortLocations", () => {
  it("puts problems first and sorts store numbers as numbers, not as text", () => {
    const rows = [
      loc("BK #2119", "normal", 2),
      loc("BK #835", "alert", 3),
      loc("BK #692", "offline", 1),
    ];
    expect(names(sortLocations(rows, "alerts"))).toEqual(["BK #835", "BK #692", "BK #2119"]);
    expect(names(sortLocations(rows, "name"))).toEqual(["BK #692", "BK #835", "BK #2119"]);
  });

  /**
   * Restaurants with nothing installed read as offline, which is honest, but there are dozens
   * of them and a handful of real ones. Sorted on status alone they would fill the top of
   * "Alerts first" and push the ones that need attention off the screen.
   */
  it("sinks restaurants with no equipment below everything, offline though they are", () => {
    const rows = [
      loc("BK #0001", "offline", 0),
      loc("BK #618", "offline", 0),
      loc("BK #835", "normal", 3),
      loc("BK #692", "alert", 2),
    ];
    expect(names(sortLocations(rows, "alerts"))).toEqual(["BK #692", "BK #835", "BK #0001", "BK #618"]);
  });

  it("leaves the plain name sort alone — there it is just the list of restaurants", () => {
    const rows = [loc("BK #835", "normal", 3), loc("BK #0001", "offline", 0)];
    expect(names(sortLocations(rows, "name"))).toEqual(["BK #0001", "BK #835"]);
  });

  it("does not mutate what it was given", () => {
    const rows = [loc("BK #2119", "normal", 2), loc("BK #835", "alert", 3)];
    sortLocations(rows, "alerts");
    expect(names(rows)).toEqual(["BK #2119", "BK #835"]);
  });
});
