import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDeterministicCopilotResponse, getScenario } from "@passshift/shared";

vi.mock("../src/lib/systemHealth", () => ({
  ssm: {
    send: async () => ({ Parameter: { Value: "unit-test-stub" } })
  }
}));

import { buildCopilotPhrasingGroundTruth, processCopilotRequest, verifyCopilotOutput } from "../src/lib/copilot";

beforeEach(() => {
  vi.stubEnv("ENABLE_BEDROCK", "false");
  vi.stubEnv("ENABLE_GROQ", "false");
  vi.stubEnv("ENABLE_POLLY", "false");
  vi.stubEnv("TABLE_NAME", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const blockedForecast = getScenario("BLACK_ICE_MORNING");
const blockedRequest = {
  query: "Is a hatchback safe at South Portal?",
  language: "en" as const,
  scenarioId: "BLACK_ICE_MORNING" as const
};
const blockedBase = buildDeterministicCopilotResponse(blockedForecast, blockedRequest);
const blocked = buildCopilotPhrasingGroundTruth(
  blockedForecast, blockedBase.groundTruth, blockedBase.groundTruth.humanEquivalent
);

describe("Dispatch safety-invariant verifier", () => {
  it("accepts concise conversational replies without safety claims or invented metrics", () => {
    expect(blocked.status).toBe("NO_GO");
    const replies = [
      "Hello! I'm PassShift Dispatch. How can I help you today?",
      "You're welcome! Let me know if you need anything else.",
      "I'm PassShift Dispatch. I answer questions about the Manali-Sissu corridor using verified forecast data.",
      "I can help you check if the road is safe to drive - tell me your route and vehicle.",
      "Which checkpoint and vehicle are you asking about?"
    ];
    for (const reply of replies) {
      const check = verifyCopilotOutput(reply, blocked);
      expect(check.verified, JSON.stringify(check)).toBe(true);
      expect(check.reasons).toEqual([]);
    }
  });

  it("accepts partial-metric answers that omit the verdict and other metrics", () => {
    const windReply = `Wind gusts are ${blocked.windKmh} km/h.`;
    expect(verifyCopilotOutput(windReply, blocked).verified).toBe(true);
    const tempReply = `It is ${blocked.tempC}°C.`;
    expect(verifyCopilotOutput(tempReply, blocked).verified).toBe(true);
    const windowStart = blocked.crossingWindows[0]!.time.slice(0, 5);
    expect(verifyCopilotOutput(`The forecast shows a window at ${windowStart} IST.`, blocked).verified).toBe(true);
  });

  it("rejects invented weather measurements and crossing window times", () => {
    const measurements = verifyCopilotOutput("Snowfall is 14.5 cm/hr and wind is 999 km/h.", blocked);
    expect(measurements.verified).toBe(false);
    expect(measurements.disallowedNumbers).toEqual(expect.arrayContaining([14.5, 999]));
    expect(measurements.reasons.join(" ")).toContain("14.5");
    expect(verifyCopilotOutput("The temperature is 12.3°C.", blocked).verified).toBe(false);

    const badTime = verifyCopilotOutput("The best crossing window is 09:47-12:47 IST.", blocked);
    expect(badTime.verified).toBe(false);
    expect(badTime.reasons.join(" ")).toContain("09:47");
  });

  it("rejects verdict contradictions for HOLD/NO-GO and accepts explicit negation", () => {
    for (const reply of [
      "South Portal is GO for a 2WD hatchback.",
      "The crossing is clear to cross right now.",
      "It is safe to drive to South Portal."
    ]) {
      const check = verifyCopilotOutput(reply, blocked);
      expect(check.verified, reply).toBe(false);
      expect(check.polarityViolation, reply).toBe(true);
    }
    expect(verifyCopilotOutput("South Portal is not safe to drive for a 2WD hatchback.", blocked).verified).toBe(true);
    const noGoLabel = verifyCopilotOutput("The crossing is GO.", {
      ...blocked, status: "CLOSED_LIKELY", statusLabel: "NO-GO"
    });
    expect(noGoLabel.verified).toBe(false);
    expect(noGoLabel.polarityViolation).toBe(true);
  });

  it("rejects unrestricted GO claims for CAUTION unless caution is acknowledged", () => {
    const caution = { ...blocked, status: "CAUTION", statusLabel: "CAUTION" };
    const unrestricted = verifyCopilotOutput("The crossing is GO and completely safe.", caution);
    expect(unrestricted.verified).toBe(false);
    expect(unrestricted.polarityViolation).toBe(true);
    expect(verifyCopilotOutput("The crossing is GO, but drive with caution.", caution).verified).toBe(true);
    expect(verifyCopilotOutput("Status is CAUTION; drive carefully.", caution).verified).toBe(true);
  });

  it("rejects negative verdict flips for GO and accepts clear GO claims", () => {
    const clear = getScenario("BLUEBIRD_CLEAR");
    const okBase = buildDeterministicCopilotResponse(clear, {
      query: "Is a hatchback safe at South Portal in the afternoon?",
      language: "en",
      scenarioId: "BLUEBIRD_CLEAR"
    });
    const goTruth = buildCopilotPhrasingGroundTruth(clear, okBase.groundTruth, okBase.groundTruth.humanEquivalent);
    expect(goTruth.status).toBe("GO");
    expect(verifyCopilotOutput("South Portal is GO for a 2WD hatchback.", goTruth).verified).toBe(true);
    const flipped = verifyCopilotOutput("South Portal is not safe to drive - avoid driving.", goTruth);
    expect(flipped.verified).toBe(false);
    expect(flipped.polarityViolation).toBe(true);
  });

  it("passes conversational and Markdown-laden partial replies through the LLM pipeline with cleanup", async () => {
    const greetingText = "Hello! I'm PassShift Dispatch. How can I help you today?";
    const greeting = await processCopilotRequest(blockedRequest, {
      synthesize: false, bedrockPhraser: async () => greetingText
    });
    expect(greeting.ok).toBe(true);
    if (!greeting.ok) throw new Error("expected ok");
    expect(greeting.response.source).toBe("BEDROCK_VERIFIED");
    expect(greeting.response.verified).toBe(true);
    expect(greeting.response.reply).toBe(greetingText);

    const windText = `Wind gusts are ${blocked.windKmh} km/h.`;
    const partial = await processCopilotRequest(blockedRequest, {
      synthesize: false, bedrockPhraser: async () => `**${windText}**`
    });
    expect(partial.ok).toBe(true);
    if (!partial.ok) throw new Error("expected ok");
    expect(partial.response.source).toBe("BEDROCK_VERIFIED");
    expect(partial.response.reply).toBe(windText);
    expect(partial.response.reply).not.toContain("**");

    const invented = await processCopilotRequest(blockedRequest, {
      synthesize: false, bedrockPhraser: async () => "Wind gusts are 999 km/h."
    });
    expect(invented.ok).toBe(true);
    if (!invented.ok) throw new Error("expected ok");
    expect(invented.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(invented.response.reply).not.toBe("Wind gusts are 999 km/h.");
  });
});
