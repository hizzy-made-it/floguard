import { useState } from "react";

const notes = {
  wall: "Ask how roof runoff and the slope beside your home affect the wet area. Note where downspouts discharge.",
  low: "Mark the edges of the low spot on a photo. Ask how surface collection and an outlet could work with your yard’s elevation.",
  path: "Note where water crosses the path and where it flows afterward. Ask about collection points and grading.",
  other: "Sketch where water first appears and which way it travels. Ask for a site review to identify possible sources."
};

export default function DrainageCheck() {
  const [spot, setSpot] = useState("");
  const [duration, setDuration] = useState("");
  return (
    <section aria-labelledby="DrainageCheck-title" id="drainage-check"
      style={{ maxWidth: 940, width: "94%", margin: "3rem auto", borderRadius: 18, background: "#092c43", color: "#fff", padding: "clamp(20px,4vw,48px)", lineHeight: 1.6 }}>
      <h2 id="DrainageCheck-title" className="font-bold" style={{ color: "#fff", fontSize: "clamp(25px,4vw,38px)", lineHeight: 1.15 }}>Where does the water collect?</h2>
      <p style={{ margin: "1rem 0" }}>Build a checklist for a drainage consultation. Choose the closest match for your yard. This planning tool cannot diagnose site conditions or select a system.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,230px),1fr))", gap: 18 }}>
        <label>Wettest area
          <select style={{ display: "block", marginTop: 6, width: "100%", padding: 12, fontSize: 16, background: "white", color: "#111827", borderRadius: 6 }} value={spot} onChange={e => setSpot(e.target.value)}>
            <option value="">Choose one</option>
            <option value="wall">Near the house</option>
            <option value="low">Low spot in the yard</option>
            <option value="path">Walkway or driveway</option>
            <option value="other">Other or uncertain</option>
          </select>
        </label>
        <label>After the rain stops
          <select style={{ display: "block", marginTop: 6, width: "100%", padding: 12, fontSize: 16, background: "white", color: "#111827", borderRadius: 6 }} value={duration} onChange={e => setDuration(e.target.value)}>
            <option value="">Choose one</option>
            <option value="brief">Clears the same day</option>
            <option value="long">Still wet the next day</option>
            <option value="unknown">Unsure</option>
          </select>
        </label>
      </div>
      <output aria-live="polite" aria-atomic="true" style={{ display: "block", padding: 18, margin: "20px 0", background: "#e0f7fc", color: "#101f36", borderRadius: 10, fontWeight: 600 }}>
        {spot && duration ? notes[spot] + " " + (duration === "long" ? "Bring photos from both days and ask how soil saturation and outlet elevation affect drainage." : duration === "brief" ? "Record the approximate time the water takes to clear and ask about short bursts of runoff." : "Note when rainfall ends and when the area clears during the next storm.") : "Choose both answers to see what to discuss during your site visit."}
      </output>
      <p>Include your city, where the water collects and how long it stays when requesting a consultation.</p>
      <button type="button" onClick={() => { setSpot(""); setDuration(""); }} style={{ minHeight: 44, marginTop: 12, textDecoration: "underline", color: "#fff" }}>Reset</button>

    </section>
  );
}
