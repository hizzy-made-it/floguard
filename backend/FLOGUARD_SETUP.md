# FloGuard preliminary estimates

Use the Railway **floguard-api → production → api → Variables** screen for the values below. Save each secret there. Keep credentials out of support tickets, messages and source control.

## Connections

| Connection | Production variables | Activation |
|---|---|---|
| OpenAI | Existing Vercel OPENAI_API_KEY | The CRM proxies model work using the existing LEAD_FORWARD_SECRET. Check the worker log for FIELD_FLOW and the requested model. |
| Email | Existing Railway RESEND_API_KEY and SENDER_EMAIL | Replies default to heath@hdconnex.com. Set FLOGUARD_REPLY_TO only if the monitored mailbox also changes. |
| Google Voice alerts | GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN | Enable Gmail API. Authorize the Google account receiving Voice alerts with gmail.readonly and offline access. Enable forwarding of missed calls, voicemails and texts to Gmail. |
| Outlook | MS_CLIENT_ID, MS_CLIENT_SECRET, MS_REFRESH_TOKEN, MS_TENANT_ID | Register a confidential Microsoft application. Grant delegated Mail.Read and offline_access for the replying mailbox. The connect link asks for Calendars.ReadWrite only while FG_VISIT_TIMES_ET is set. Tenant defaults to common. |
| Delivery receipts | RESEND_WEBHOOK_SECRET, or RESEND_TRACKING_API_KEY | A send-only RESEND_API_KEY cannot read receipts, so follow-ups never start without one of these. Add a Resend webhook to /api/flow/resend for delivered, bounced, complained, failed and suppressed events, then save its signing secret. |
| Twilio | TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER | Set the SMS-enabled US sender in E.164 format. Use the POST webhook below on the receiving number. Complete applicable sender registration. |
| Higgsfield | HF_CREDENTIALS | One server credential in KEY_ID:KEY_SECRET format. A usable customer photograph is required. Missing access skips only the conceptual image. |
| Calendar | FG_VISIT_TIMES_ET, FG_VISIT_MINUTES | Enter comma-separated weekday start times in 24-hour Eastern time. Default duration is 90 minutes including travel. After setting them, open /api/flow/oauth/microsoft/start once more so Outlook grants calendar access. Leave start times empty for requests only. FLOGUARD_BOOKING_URL optionally links to a separate scheduler. |

Twilio inbound message webhook

https://api-production-7170c0a5.up.railway.app/api/flow/twilio

Configure SMS on the number that receives inbound texts. Google Voice alerts identify callers but do not authorize another number to text them. The workflow uses a known email for callers when possible and otherwise requests a callback. Only direct Twilio inbound SMS receives the automatic text response. It does not send an automatic text after a missed call alone. The form link goes only to leads still in the New stage. Anyone already contacted or quoted goes to the owner for a callback.

For OAuth, register the exact redirect URI of your chosen OAuth client, complete an authorization code exchange for the intended mailbox and store the offline refresh token in Railway. A ChatGPT connector login does not grant the server ongoing mailbox access. The worker starts from activation time. It polls every minute and records message IDs. Do not point the Outlook monitor at an unrelated or general marketing inbox. Revoke both mailbox grants and remove the variables when decommissioning.

## Operation

New website assessments enter a MongoDB queue after CRM acknowledgment. Earlier customers are not automatically emailed. The API uses the live CRM parcel lookup, aerial and elevation services. It sends scope, usable site photos and map evidence to GPT-6.3 Astra at xhigh reasoning. A background response is stored by the provider. A Higgsfield concept uses the first suitable photo via an expiring link. Quantities remain preliminary and require field verification.

The 30 approved rates are a frozen import of Rates H5 through H34 in the December 1, 2026 Volusia workbook. The import includes workbook SHA-256 and a computed sump system price. Later workbook edits require a reviewed import. The manual proposal editor remains separate for firm quotes.

Open a lead and look under **Preliminary estimates**. Download the PDF, inspect the quantities and exceptions, then use **Approve and email** for reviewed drafts with a positive total. An administrator can mark a visit booked. A missing PDF means generation needs attention. Customer delivery uses the supplied email after checking the current CRM contact. Preliminary PDFs remain private in MongoDB under the CRM lead ID. Signed customer access lasts 30 days or until superseded. Acknowledgment is not a construction contract.

`estimate_pdf.py` draws the FloGuard estimate: three pages with the same header and footer on each, plus more when a scope is long and one more for an AI picture. `estimate_map.py` draws its two maps. The fonts and mark are in `assets/`. The model writes the customer wording and the server supplies every price. When the design changes, raise `LAYOUT` in `field_flow.py` and the matching value in the CRM's `preliminary.js`. Unsent drafts from the last 30 days are then redrawn once with the same items and total, and wait for review again. Sent estimates keep the PDF the customer received.

The worker uses FG_DAILY_LIMIT (default 50 analyses per rolling day). Set FG_REVIEW_ALL=1 to hold every new PDF for review. Redeploy after changing Railway variables. Provider errors retry with backoff. For unresolved failures inspect FLOW_RETRY and FLOW_INBOX logs. Investigate reserved form requests before manually resending. Do not replay an uncertain send.

The CRM advances on email provider delivery confirmation. PDF link access records an open, not proof of reading an email attachment. Follow-ups at 2, 5 and 14 days require a healthy Outlook monitor. The 24-hour form reminder is email only. A reply after the estimate is sent, an opt-out, booking, decline or budget acknowledgment stops follow-ups. External appointments must be marked booked in the CRM.

## Validation

Run from backend with the service dependencies and httpx installed.

    python -m unittest discover -s tests -p test_field_flow.py

Before enabling customer volume, use an owner-controlled email and phone to check each connected channel and a known property. Confirm one lead, one PDF, correct quantities, receipt, no duplicate on retry, and suppression after reply. Confirm the connected calendar is the calendar used for field visits before setting start times.
