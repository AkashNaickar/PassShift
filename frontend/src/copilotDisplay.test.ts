import { describe, expect, it } from "vitest";
import { buildDeterministicCopilotResponse, getScenario } from "@passshift/shared";
import { displayCopilotText } from "./CopilotDrawer";

describe("Hindi copilot display localization", () => {
  it("removes raw status and risk enums from legacy Hindi replies", () => {
    const response = buildDeterministicCopilotResponse(
      getScenario("ATAL_TUNNEL_BLIZZARD"),
      { query: "क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?", language: "hi",
        vehicleProfile: "AWD_4X4_CHAINS", checkpointId: "south_portal", hourOffset: 14 },
      "DETERMINISTIC_FALLBACK"
    );
    const legacyReply = `Atal Tunnel South Portal पर 4×4 + Chains के लिए स्थिति CLOSED LIKELY है (19:30 IST)। बर्फबारी 4.20 सेमी/घंटा, तापमान −4.1°C, हवा 57 किमी/घंटा और दृश्यता 35 मीटर है। ब्लैक आइस जोखिम HIGH है। ${response.groundTruth.humanEquivalent}`;
    const text = displayCopilotText(legacyReply, { ...response, reply: legacyReply });
    expect(text).toContain("Atal Tunnel South Portal");
    expect(text).toContain("4×4 + Chains");
    expect(text).toContain("बंद होने की संभावना");
    expect(text).toContain("उच्च");
    expect(text).not.toMatch(/\b(?:CLOSED[_ ]LIKELY|NO[_ -]GO|HIGH|MODERATE|LOW|WHIPSAW|HEAVY_SLUSH)\b/);
    expect(text).not.toMatch(/whiteout|portal closure/i);
  });

  it("keeps English replies unchanged", () => {
    const response = buildDeterministicCopilotResponse(
      getScenario("FORECAST_WHIPSAW"),
      { query: "Is 4x4 chains safe at South Portal?", language: "en" },
      "DETERMINISTIC_FALLBACK"
    );
    expect(displayCopilotText(response.reply, response)).toBe(response.reply);
  });
});
