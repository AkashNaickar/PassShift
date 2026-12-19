const TIMES = ["05:30–08:30", "08:30–11:30", "11:30–14:30", "14:30–17:30"];
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const dateValid = date => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const slotValid = slot => Number.isInteger(slot) && slot >= 0 && slot < TIMES.length;

export function savedCard(storage, now = Date.now()) {
  try {
    const data = JSON.parse(storage.getItem("passshift.guest.profile.v1") || "null");
    if (!Array.isArray(data?.trips)) return null;
    const eligible = data.trips.filter(item => {
      const s = item?.selection;
      const age = now - Date.parse(item?.savedAt);
      return item?.status !== "completed" && age >= 0 && age <= MAX_AGE && s &&
        ["LIVE", "REPLAY", "WHIPSAW"].includes(s.mode) && dateValid(s.date) && slotValid(s.slot) &&
        ["2WD", "4X4"].includes(s.vehicle) && ["MANALI_TO_SISSU", "SISSU_TO_MANALI"].includes(s.direction) &&
        ((s.returnDate === undefined && s.returnSlot === undefined) ||
          (dateValid(s.returnDate) && slotValid(s.returnSlot) && (s.returnDate > s.date ||
            (s.returnDate === s.date && s.returnSlot > s.slot))));
    }).sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
    const item = eligible[0];
    if (!item) return null;
    const s = item.selection;
    const forward = s.direction === "MANALI_TO_SISSU";
    const out = forward ? "Manali → Sissu" : "Sissu → Manali";
    const back = forward ? "Sissu → Manali" : "Manali → Sissu";
    const rows = [["Outbound", `${out} · ${s.date} · ${TIMES[s.slot]} IST`],
      ["Vehicle", s.vehicle], ["Saved at", ist(item.savedAt)],
      ["Source", s.mode === "LIVE" ? "Saved live forecast inputs" : "Historical replay inputs"]];
    if (s.returnDate !== undefined) rows.splice(1, 0, ["Return", `${back} · ${s.returnDate} · ${TIMES[s.returnSlot]} IST`]);
    if (typeof item.assessment?.publishedAtUtc === "string" && Number.isFinite(Date.parse(item.assessment.publishedAtUtc))) {
      rows.push(["Forecast published", ist(item.assessment.publishedAtUtc)]);
      const recorded = signal => signal === "HOLD" ? "Hold recorded" : signal === "CAUTION" ? "Caution recorded" : "Recheck required";
      rows.push(["Recorded outbound assessment", recorded(item.assessment.outbound)]);
      if (s.returnDate !== undefined) rows.push(["Recorded return assessment", recorded(item.assessment.inbound)]);
    }
    rows.push(["Current verdict", "Unknown · fresh forecast required"]);
    const query = new URLSearchParams({ v: "1" });
    for (const key of ["mode", "date", "slot", "vehicle", "direction", "returnDate", "returnSlot"]) {
      if (s[key] !== undefined) query.set(key, String(s[key]));
    }
    return { rows, url: "/?" + query.toString() };
  } catch { return null; }
}

function ist(value) {
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
}

if (typeof document !== "undefined") {
  let card = null;
  try { card = savedCard(localStorage); } catch { /* storage may be blocked */ }
  const target = document.getElementById("saved-trip");
  if (target) {
    if (card) {
      const list = document.createElement("dl");
      for (const [label, value] of card.rows) {
        const term = document.createElement("dt"), description = document.createElement("dd");
        term.textContent = label;
        description.textContent = value;
        list.append(term, description);
      }
      target.replaceChildren(list);
    } else target.textContent = "No recent guest trip is saved on this device. Save a trip while connected to see its windows here for up to seven days.";
  }
  document.getElementById("retry-online")?.addEventListener("click", () => location.assign(card?.url ?? "/"));
  window.addEventListener("online", () => {
    const message = document.getElementById("connection");
    if (message) message.textContent = "Connection may be available. Check forecast again to revalidate your plan.";
  });
}
