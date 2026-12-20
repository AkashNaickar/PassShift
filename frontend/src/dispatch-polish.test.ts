import { describe, expect, it } from "vitest";
import { historyPoint } from "./history";
import { audioErrorMessage } from "./Driver";

type HistoryInput = Parameters<typeof historyPoint>[0];

function decisionWith(checkpoints: Array<{ snowfallCm: number; tempC: number }>): HistoryInput {
  return { checkpoints } as unknown as HistoryInput;
}

describe("history ribbon portal reference", () => {
  it("follows the south portal instead of an unrelated heavier checkpoint", () => {
    const south = decisionWith([
      { snowfallCm: 9.4, tempC: -18 },
      { snowfallCm: 7.2, tempC: -12 },
      { snowfallCm: 3.2, tempC: -3.5 },
      { snowfallCm: 0.5, tempC: -2.1 },
      { snowfallCm: 4.8, tempC: -9 }
    ]);
    expect(historyPoint(south)).toBe(2);
  });
  it("references the north portal only when it outweighs the south portal", () => {
    const north = decisionWith([
      { snowfallCm: 9.4, tempC: -18 },
      { snowfallCm: 7.2, tempC: -12 },
      { snowfallCm: 0.5, tempC: -6 },
      { snowfallCm: 1.8, tempC: -1.2 },
      { snowfallCm: 4.8, tempC: -9 }
    ]);
    expect(historyPoint(north)).toBe(3);
  });
  it("breaks a portal snow tie with the colder portal temperature", () => {
    const southColder = decisionWith([
      { snowfallCm: 5, tempC: -20 },
      { snowfallCm: 5, tempC: -20 },
      { snowfallCm: 1.2, tempC: -4.5 },
      { snowfallCm: 1.2, tempC: -1.5 },
      { snowfallCm: 5, tempC: -20 }
    ]);
    const northColder = decisionWith([
      { snowfallCm: 5, tempC: -20 },
      { snowfallCm: 5, tempC: -20 },
      { snowfallCm: 1.2, tempC: -1.5 },
      { snowfallCm: 1.2, tempC: -4.5 },
      { snowfallCm: 5, tempC: -20 }
    ]);
    expect(historyPoint(southColder)).toBe(2);
    expect(historyPoint(northColder)).toBe(3);
  });
});

describe("brief audio 429 messaging", () => {
  it("tells the driver to wait 5 seconds when switching audio is rate-limited", () => {
    const busy = Object.assign(new Error("The demo is busy. Try again in a moment."), { status: 429 });
    expect(audioErrorMessage(busy, "en")).toBe("Please wait 5 seconds before switching audio.");
    expect(audioErrorMessage(busy, "hi")).toBe("ऑडियो बदलने से पहले 5 सेकंड रुकें।");
    expect(audioErrorMessage(new Error("Request failed with 429"), "en"))
      .toBe("Please wait 5 seconds before switching audio.");
  });
  it("keeps the unavailable-itinerary fallback for non-429 audio errors", () => {
    expect(audioErrorMessage(new Error("not found"), "en"))
      .toBe("Audio is unavailable for this itinerary. Read the written brief.");
    expect(audioErrorMessage(new Error("not found"), "hi"))
      .toBe("इस यात्रा के लिए ऑडियो उपलब्ध नहीं है। लिखित जानकारी देखें।");
  });
});
