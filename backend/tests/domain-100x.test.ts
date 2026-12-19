import { describe, expect, it } from "vitest";
import {
  ATAL_TUNNEL_LENGTH_KM, CORRIDOR_CHECKPOINTS, CORRIDOR_SEGMENTS, EMERGENCY_CONTACTS,
  FUEL_WARNINGS, ONE_WAY_TRAVEL_HOURS, SCENARIOS, SCENARIO_IDS, VEHICLE_PROFILES, VEHICLE_PROFILE_IDS,
  blackIceRiskFor, classifyRoadSurface, computeBestCrossingWindow, evaluateCheckpointRisk, evaluateCorridorHour,
  findHourPoint, freezingLevelAtHour, getScenario, providerSpreadScore, simulateRoundTrip
} from "@passshift/shared";
import type { VehicleClassId } from "@passshift/shared";

const scenarioIds = ["BLUEBIRD_CLEAR", "FORECAST_WHIPSAW", "ATAL_TUNNEL_BLIZZARD", "BLACK_ICE_MORNING", "NORTH_SOUTH_SPLIT"] as const;
const vehicles = ["2WD_HATCHBACK", "2WD_SUV", "LOCAL_TAXI_4X4", "AWD_4X4_CHAINS"] as const;

describe("100X corridor constants", () => {
  it("pins the six verified corridor checkpoints in order", () => {
    expect(CORRIDOR_CHECKPOINTS.map(point => point.id)).toEqual([
      "manali", "solang", "dhundi", "south_portal", "north_portal", "sissu"
    ]);
    expect(CORRIDOR_CHECKPOINTS.map(point => point.elevationM)).toEqual([2050, 2560, 2840, 3060, 3071, 3120]);
    expect(CORRIDOR_CHECKPOINTS.map(point => point.km)).toEqual([0, 13, 21, 25, 34, 40]);
    expect(CORRIDOR_CHECKPOINTS[0]).toMatchObject({ latitude: 32.2432, longitude: 77.1892 });
    expect(CORRIDOR_CHECKPOINTS[3]).toMatchObject({ latitude: 32.3642, longitude: 77.1331 });
    expect(CORRIDOR_CHECKPOINTS[4]).toMatchObject({ latitude: 32.4385, longitude: 77.1642 });
    expect(CORRIDOR_CHECKPOINTS[5]).toMatchObject({ latitude: 32.4774, longitude: 77.1290 });
    expect(ATAL_TUNNEL_LENGTH_KM).toBe(9.02);
    expect(CORRIDOR_SEGMENTS.find(segment => segment.tunnel)?.from).toBe("south_portal");
    expect(ONE_WAY_TRAVEL_HOURS).toBeCloseTo(100 / 60, 3);
  });

  it("defines the four vehicle clearance profiles with exact thresholds", () => {
    expect(VEHICLE_PROFILE_IDS).toEqual(["2WD_HATCHBACK", "2WD_SUV", "LOCAL_TAXI_4X4", "AWD_4X4_CHAINS"]);
    expect(VEHICLE_PROFILES["2WD_HATCHBACK"]).toMatchObject({ maxSnowCm: 4, blackIceSafe: false, maxWindKmh: 45, legacyProfile: "2WD" });
    expect(VEHICLE_PROFILES["2WD_SUV"]).toMatchObject({ maxSnowCm: 8, blackIceSafe: false, maxWindKmh: 55, legacyProfile: "2WD" });
    expect(VEHICLE_PROFILES["LOCAL_TAXI_4X4"]).toMatchObject({ maxSnowCm: 18, blackIceSafe: true, maxWindKmh: 65, legacyProfile: "4X4" });
    expect(VEHICLE_PROFILES["AWD_4X4_CHAINS"]).toMatchObject({ maxSnowCm: 25, blackIceSafe: true, maxWindKmh: 70, legacyProfile: "4X4" });
    expect(VEHICLE_PROFILES["AWD_4X4_CHAINS"].clearanceLabel).toContain(">25 cm");
  });

  it("publishes verified emergency numbers and the Tandi fuel warning", () => {
    expect(Object.fromEntries(EMERGENCY_CONTACTS.map(contact => [contact.id, contact.number]))).toEqual({
      national: "112", police: "100", ambulance: "108", hpsdma: "1077",
      "kullu-deoc": "01902-225630", "sp-kullu": "01902-224700", "sp-lahaul-spiti": "01900-222226"
    });
    expect(FUEL_WARNINGS.join(" ")).toContain("Tandi");
    expect(FUEL_WARNINGS.join(" ")).toContain("35 km");
  });
});

describe("black ice, provider spread and checkpoint risk", () => {
  const base = { snowCmPerHr: 0, tempC: -3, windKmh: 10, visibilityM: 4000, humidityPct: 80, dewPointSpreadC: 1.2, recentSnow24hCm: 0 };

  it("flags HIGH black ice between −6°C and 1°C with moisture even at zero snowfall", () => {
    expect(blackIceRiskFor(base)).toBe("HIGH");
    expect(blackIceRiskFor({ ...base, tempC: 1 })).toBe("HIGH");
    expect(blackIceRiskFor({ ...base, tempC: -6 })).toBe("HIGH");
    expect(blackIceRiskFor({ ...base, tempC: -6.1 })).not.toBe("HIGH");
    expect(blackIceRiskFor({ ...base, tempC: 0, humidityPct: 40, dewPointSpreadC: 8 })).toBe("LOW");
    expect(blackIceRiskFor({ ...base, tempC: 2, humidityPct: 75 })).toBe("MODERATE");
  });

  it("scores provider agreement deterministically", () => {
    expect(providerSpreadScore([1, 1, 1])).toBe("AGREE");
    expect(providerSpreadScore([0.2, 0.8])).toBe("AGREE");
    expect(providerSpreadScore([0.5, 2.4, 2.6])).toBe("DIVERGENT");
    expect(providerSpreadScore([0.5, 2.9, 1.1])).toBe("WHIPSAW");
    expect(providerSpreadScore([])).toBe("AGREE");
  });

  it("flags Black Ice Morning as NO_GO for the 2WD hatchback at 0 cm snow", () => {
    const point = findHourPoint(getScenario("BLACK_ICE_MORNING"), "south_portal", 0);
    expect(point.snowCmPerHr).toBe(0);
    expect(point.recentSnow24hCm).toBe(0);
    const risk = evaluateCheckpointRisk(point, "2WD_HATCHBACK");
    expect(risk).toMatchObject({ status: "NO_GO", blackIceRisk: "HIGH", effectiveSnowCm: 0 });
    expect(risk.reasons.join(" ")).toContain("black ice HIGH");
    expect(risk.humanEquivalent).toContain("black ice");
  });

  it("evaluates every vehicle × scenario combination without invalid statuses", () => {
    const statuses = new Set(["GO", "CAUTION", "NO_GO", "CLOSED_LIKELY"]);
    for (const id of scenarioIds) {
      const forecast = getScenario(id);
      for (const vehicle of vehicles) {
        for (const hour of [0, 6, 12, 20, 30]) {
          const evaluation = evaluateCorridorHour(forecast, hour, vehicle);
          expect(evaluation.checkpoints).toHaveLength(6);
          expect(statuses.has(evaluation.worstStatus)).toBe(true);
          for (const item of evaluation.checkpoints) {
            expect(item.risk.humanEquivalent.length).toBeGreaterThan(8);
          }
        }
      }
    }
  });

  it("keeps Bluebird Clear GO for every vehicle and hour", () => {
    const forecast = getScenario("BLUEBIRD_CLEAR");
    for (const vehicle of vehicles) {
      for (const hour of [0, 8, 16, 24, 35]) {
        expect(evaluateCorridorHour(forecast, hour, vehicle).worstStatus).toBe("GO");
      }
    }
  });

  it("closes the corridor in Atal Tunnel Blizzard and splits north/south risks", () => {
    const blizzard = getScenario("ATAL_TUNNEL_BLIZZARD");
    for (const vehicle of vehicles) {
      expect(evaluateCorridorHour(blizzard, 14, vehicle).worstStatus).toBe("CLOSED_LIKELY");
      expect(evaluateCorridorHour(blizzard, 0, vehicle).worstStatus).toBe("GO");
    }
    const blizzardPoint = findHourPoint(blizzard, "north_portal", 14);
    expect(blizzardPoint.recentSnow24hCm).toBeGreaterThan(28);
    expect(blizzard.advisory?.level).toBe("RED");

    const split = getScenario("NORTH_SOUTH_SPLIT");
    for (const vehicle of vehicles) {
      const hour = evaluateCorridorHour(split, 0, vehicle);
      expect(hour.checkpoints.find(item => item.checkpointId === "manali")?.risk.status).toBe("GO");
      expect(hour.checkpoints.find(item => item.checkpointId === "solang")?.risk.status).toBe("GO");
      expect(hour.checkpoints.find(item => item.checkpointId === "north_portal")?.risk.status).toBe("CLOSED_LIKELY");
      expect(hour.checkpoints.find(item => item.checkpointId === "sissu")?.risk.status).toBe("CLOSED_LIKELY");
    }
  });

  it("produces physical human equivalents and spread warnings for Whipsaw", () => {
    const whipsaw = getScenario("FORECAST_WHIPSAW");
    const south = findHourPoint(whipsaw, "south_portal", 3);
    const risk = evaluateCheckpointRisk(south, "AWD_4X4_CHAINS");
    expect(risk.providerSpreadScore).toBe("WHIPSAW");
    expect(risk.status).toBe("CAUTION");
    expect(risk.humanEquivalent).toMatch(/fresh snow|whipsaw|black ice|dry|snow/i);
    const heavy = evaluateCheckpointRisk(
      { snowCmPerHr: 2.5, tempC: -2, windKmh: 20, visibilityM: 700, recentSnow24hCm: 14, humidityPct: 85, dewPointSpreadC: 1 },
      "2WD_HATCHBACK");
    expect(heavy.humanEquivalent).toContain("14.0 cm fresh snow");
    expect(heavy.humanEquivalent).toContain("hatchbacks");
  });

  it("classifies the modeled road-surface cue for the Snow Lens", () => {
    expect(classifyRoadSurface(findHourPoint(getScenario("BLUEBIRD_CLEAR"), "south_portal", 4))).toBe("DRY_ASPHALT");
    expect(classifyRoadSurface(findHourPoint(getScenario("BLACK_ICE_MORNING"), "south_portal", 0))).toBe("GLAZED_BLACK_ICE");
    expect(classifyRoadSurface(findHourPoint(getScenario("ATAL_TUNNEL_BLIZZARD"), "south_portal", 14))).toBe("PACKED_SNOW");
    expect(classifyRoadSurface({ snowCmPerHr: 0.4, tempC: 1, humidityPct: 80, dewPointSpreadC: 1, recentSnow24hCm: 0 })).toBe("WET_SLUSH");
    expect(classifyRoadSurface(findHourPoint(getScenario("FORECAST_WHIPSAW"), "south_portal", 9))).toBe("PACKED_SNOW");
    expect(classifyRoadSurface({ snowCmPerHr: 0, tempC: -2, humidityPct: 88, dewPointSpreadC: 1, recentSnow24hCm: 0 })).toBe("GLAZED_BLACK_ICE");
  });

  it("generates 48h lookback + 36h forward scenario data per checkpoint", () => {
    expect(SCENARIOS.map(scenario => scenario.id)).toEqual([...SCENARIO_IDS]);
    for (const id of scenarioIds) {
      const forecast = getScenario(id);
      expect(forecast.date).toBe("2026-12-21");
      expect(forecast.simulated).toBe(true);
      for (const checkpoint of CORRIDOR_CHECKPOINTS) {
        const points = forecast.hours.filter(point => point.checkpointId === checkpoint.id);
        expect(points).toHaveLength(97);
        expect(Math.min(...points.map(point => point.hourOffset))).toBe(-48);
        expect(Math.max(...points.map(point => point.hourOffset))).toBe(48);
        expect(points.find(point => point.hourOffset === -48)).toBeDefined();
        expect(points.find(point => point.hourOffset === 35)).toBeDefined();
      }
    }
  });
});

describe("best crossing window", () => {
  it("finds the best GO window and deterministic confidence", () => {
    const bluebird = computeBestCrossingWindow(getScenario("BLUEBIRD_CLEAR"), "2WD_HATCHBACK");
    expect(bluebird).toMatchObject({ status: "GO", startHourOffset: 0, endHourOffset: 36, hasPlanableWindow: true, providerAgreement: "AGREE" });
    expect(bluebird.startIso).toBe("2026-12-21T00:00:00.000Z");
    expect(bluebird.endIso).toBe("2026-12-22T12:00:00.000Z");
    expect(bluebird.confidence).toBeGreaterThan(0.8);
    expect(bluebird.headline).toContain("GO");
  });

  it("falls back to CAUTION, then declares no safe window when portals are closed", () => {
    const blackIce = computeBestCrossingWindow(getScenario("BLACK_ICE_MORNING"), "2WD_HATCHBACK");
    expect(blackIce.status).toBe("CAUTION");
    expect(blackIce.hasPlanableWindow).toBe(true);
    const split = computeBestCrossingWindow(getScenario("NORTH_SOUTH_SPLIT"), "AWD_4X4_CHAINS");
    expect(split.status).toBe("CLOSED_LIKELY");
    expect(split.hasPlanableWindow).toBe(false);
    expect(["north_portal", "sissu"]).toContain(split.worstCheckpoint);
    expect(split.headline).toContain("No safe window");
    expect(split.confidence).toBe(0);
  });

  it("returns Whipsaw GO/CAUTION windows without requiring a full 36h GO run", () => {
    const whipsaw = computeBestCrossingWindow(getScenario("FORECAST_WHIPSAW"), "AWD_4X4_CHAINS");
    expect(["GO", "CAUTION"]).toContain(whipsaw.status);
    expect(whipsaw.hasPlanableWindow).toBe(true);
    expect(whipsaw.endHourOffset).toBeLessThanOrEqual(36);
    expect(whipsaw.providerAgreement).toBe("WHIPSAW");
    expect(whipsaw.confidence).toBeLessThan(0.8);
  });
});

describe("round-trip exposure & return-trap simulator", () => {
  const direction = "MANALI_TO_SISSU" as const;

  it("detects the afternoon return trap on Forecast Whipsaw and computes a valid turn-back", () => {
    const forecast = getScenario("FORECAST_WHIPSAW");
    const result = simulateRoundTrip(forecast, { departureHourOffset: 3, dwellHours: 4, vehicleProfile: "AWD_4X4_CHAINS", direction });
    expect(result.outboundWorst).toBe("CAUTION");
    expect(["NO_GO", "CLOSED_LIKELY"]).toContain(result.returnWorst);
    expect(result.returnTripTrap).toBe(true);
    expect(result.trapCheckpoint).toMatch(/south_portal|north_portal|sissu/);
    expect(result.trapTimeIso).toBeTruthy();
    expect(result.trapMessage).toContain("stranded");
    expect(result.recommendedTurnbackTimeIso).toBeTruthy();
    expect(Date.parse(result.recommendedTurnbackTimeIso!)).toBeLessThan(Date.parse(result.trapTimeIso!));
    expect(result.recommendedDwellHours).not.toBeNull();
    expect(result.recommendedDwellHours!).toBeLessThan(4);
    const safer = simulateRoundTrip(forecast, { departureHourOffset: 3, dwellHours: result.recommendedDwellHours!, vehicleProfile: "AWD_4X4_CHAINS", direction });
    expect(safer.returnTripTrap).toBe(false);
    expect(result.exposure.providerDisagreement).toBe("WHIPSAW");
    expect(result.exposure.peakSnowRateCmHr).toBeGreaterThan(0);
  });

  it("detects the blizzard trap for the hatchback with black-ice exposure minutes", () => {
    const forecast = getScenario("ATAL_TUNNEL_BLIZZARD");
    const result = simulateRoundTrip(forecast, { departureHourOffset: 3, dwellHours: 4, vehicleProfile: "2WD_HATCHBACK", direction });
    expect(result.outboundWorst).toBe("GO");
    expect(result.returnWorst).toBe("CLOSED_LIKELY");
    expect(result.returnTripTrap).toBe(true);
    expect(result.trapCheckpoint).toBeTruthy();
    expect(result.recommendedTurnbackTimeIso).toBeTruthy();
    expect(result.recommendedDwellHours).toBeLessThan(4);
    expect(result.exposure.lowestTempC).toBeLessThan(0);
    expect(result.exposure.blackIceExposureMinutes).toBeGreaterThanOrEqual(0);
    const fixed = simulateRoundTrip(forecast, { departureHourOffset: 3, dwellHours: result.recommendedDwellHours!, vehicleProfile: "2WD_HATCHBACK", direction });
    expect(fixed.returnTripTrap).toBe(false);
  });

  it("reports no trap on Bluebird Clear and handles direction asymmetry", () => {
    const bluebird = getScenario("BLUEBIRD_CLEAR");
    const clear = simulateRoundTrip(bluebird, { departureHourOffset: 4, dwellHours: 6, vehicleProfile: "2WD_HATCHBACK", direction });
    expect(clear.returnTripTrap).toBe(false);
    expect(clear.outboundWorst).toBe("GO");
    expect(clear.returnWorst).toBe("GO");
    expect(clear.trapCheckpoint).toBeNull();
    expect(clear.exposure).toMatchObject({ peakSnowRateCmHr: 0, providerDisagreement: "AGREE" });

    const whipsaw = getScenario("FORECAST_WHIPSAW");
    const out = simulateRoundTrip(whipsaw, { departureHourOffset: 3, dwellHours: 4, vehicleProfile: "AWD_4X4_CHAINS", direction: "MANALI_TO_SISSU" });
    const back = simulateRoundTrip(whipsaw, { departureHourOffset: 3, dwellHours: 4, vehicleProfile: "AWD_4X4_CHAINS", direction: "SISSU_TO_MANALI" });
    expect(out.outbound.map(sample => sample.checkpointId).at(0)).toBe("manali");
    expect(back.outbound.map(sample => sample.checkpointId).at(0)).toBe("sissu");
    expect(back.outbound.at(-1)?.checkpointId).toBe("manali");
    expect(out.inbound).toHaveLength(6);
  });

  it("is deterministic and rejects invalid inputs", () => {
    const forecast = getScenario("ATAL_TUNNEL_BLIZZARD");
    const params = { departureHourOffset: 2.5, dwellHours: 6, vehicleProfile: "LOCAL_TAXI_4X4" as VehicleClassId, direction };
    expect(simulateRoundTrip(forecast, params)).toEqual(simulateRoundTrip(forecast, params));
    expect(() => simulateRoundTrip(forecast, { ...params, departureHourOffset: -1 })).toThrow();
    expect(() => simulateRoundTrip(forecast, { ...params, dwellHours: -1 })).toThrow();
  });

  it("computes freezing level interpolation at any hour", () => {
    const bluebird = freezingLevelAtHour(getScenario("BLUEBIRD_CLEAR"), 0);
    expect(bluebird.kind).toBe("level");
    expect(bluebird.label).toContain("0°C air");
    expect(freezingLevelAtHour(getScenario("ATAL_TUNNEL_BLIZZARD"), 0).kind).toBe("below");
  });
});
