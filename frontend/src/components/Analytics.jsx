import { useEffect } from "react";

// Keep GA out of the CRM, studio and admin routes. The public script
// checks the hostname, route and visitor choice before loading Google.
export function Analytics() {
  useEffect(() => {
    if (document.getElementById("fg-public-metrics")) return;
    const script = document.createElement("script");
    script.id = "fg-public-metrics";
    script.src = "/site-metrics.js";
    document.head.appendChild(script);
  }, []);
  return null;
}

// lead_assessment and lead_form are sent only after the server has accepted the request.
export function trackEvent(name) {
  // Never forward arbitrary form data or free text.
  if (typeof window !== "undefined" && /^(?:quote_start|contact_open|form_start|lead_assessment|lead_form)$/.test(name)) {
    window.dispatchEvent(new CustomEvent("fg-intent", { detail: name }));
  }
}
