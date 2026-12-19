import { describe, expect, it } from "vitest";
import { isAwsExecutionArn, receiptState } from "./receipt";

const realArn = "arn:aws:states:ap-south-1:123456789012:execution:PassShiftIngest:abc";

describe("forecast receipt state",()=>{
  it("recognises only real AWS execution ARNs",()=>{
    expect(isAwsExecutionArn(realArn)).toBe(true);
    expect(isAwsExecutionArn("local-live-fixture")).toBe(false);
    expect(isAwsExecutionArn("arn:aws:states:ap-south-1:000000000000:execution:LocalFixture:1")).toBe(false);
    expect(isAwsExecutionArn(undefined)).toBe(false);
  });
  it("confirms a published head only when the AWS execution matches",()=>{
    const head = { executionArn: realArn, isStale: false };
    const confirmed = receiptState({
      mode: "LIVE", head, outcome: "PUBLISHED", busy: "", error: "",
      execution: { executionArn: realArn, status: "SUCCEEDED", output: { status: "PUBLISHED" } }
    });
    expect(confirmed).toMatchObject({ key: "PUBLISHED", label: "Published", confirmed: true, local: false });
    const mismatched = receiptState({
      mode: "LIVE", head, outcome: "PUBLISHED", busy: "", error: "",
      execution: { executionArn: realArn + "-other", status: "SUCCEEDED", output: { status: "PUBLISHED" } }
    });
    expect(mismatched).toMatchObject({ key: "UNCONFIRMED", confirmed: false });
  });
  it("never claims AWS confirmation for local fixture data",()=>{
    const state = receiptState({
      mode: "LIVE", head: { executionArn: "local-live-fixture", isStale: false }, outcome: "PUBLISHED", busy: "", error: "",
      execution: { executionArn: "local-live-fixture", status: "SUCCEEDED", output: { status: "PUBLISHED" } }
    });
    expect(state).toMatchObject({ key: "UNCONFIRMED", label: "Unconfirmed", confirmed: false, local: true });
  });
  it("surfaces stale, fence, restored and unavailable outcomes honestly",()=>{
    const stale = receiptState({
      mode: "LIVE", head: { executionArn: realArn, isStale: true }, outcome: "PUBLISHED", busy: "", error: "",
      execution: { executionArn: realArn, status: "SUCCEEDED", output: { status: "STALE_LKG" } }
    });
    expect(stale).toMatchObject({ key: "STALE", label: "Stale", confirmed: false });
    const fence = receiptState({
      mode: "REPLAY", head: { executionArn: realArn, isStale: false }, outcome: "REJECTED_OUT_OF_ORDER", busy: "", error: "",
      execution: { executionArn: realArn, status: "SUCCEEDED", output: { status: "REJECTED_OUT_OF_ORDER" } }
    });
    expect(fence).toMatchObject({ key: "FENCE", label: "Fence held" });
    const restored = receiptState({
      mode: "REPLAY", head: { executionArn: realArn, isStale: false }, outcome: "BACKFILLED", busy: "", error: "",
      execution: { executionArn: realArn, status: "SUCCEEDED", output: { status: "BACKFILLED" } }
    });
    expect(restored).toMatchObject({ key: "RESTORED", label: "Restored", confirmed: true });
    expect(receiptState({ mode: "LIVE", head: null, outcome: "RUNNING", busy: "Fetching ECMWF", error: "", execution: null }))
      .toMatchObject({ key: "LOADING" });
    expect(receiptState({ mode: "LIVE", head: null, outcome: "UNAVAILABLE", busy: "", error: "", execution: null }))
      .toMatchObject({ key: "UNAVAILABLE" });
  });
});
