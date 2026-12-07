"""Canonical permission catalog and default roles — single source of truth.

Authorization matches on ``Permission.key`` only (see ``src/auth/policy.py``); the
``action`` / ``entity`` / ``access`` columns on the row are descriptive metadata
derived from the key. Every permission string used anywhere in the code (via
``require_permission(..., permission_key=...)``) MUST appear in ``PERMISSIONS`` —
``tests/auth/test_permission_registry.py`` enforces this.

Seeders are idempotent and run from ``init_db`` / ``init_db_async`` (prestart path).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, selectinload

from src.auth.models import Permission, Role
from src.baseline.models import BaselineStep


@dataclass(frozen=True)
class PermissionDef:
    """One permission key.

    ``binding`` says where the key can be held (ADR-0044): ``global`` keys are
    granted to staff through roles; ``organisation`` keys only mean something
    inside one organisation and never appear in the staff role editor.
    Organisation keys are resolved only through OrgContext and the organisation
    resolver, never through ``has_permission`` / ``require_permission``, which
    deny them (a superuser bypass or a staff role must not grant them).
    """

    key: str
    description: str
    binding: Literal["global", "organisation"] = "global"


# --- Permission catalog (grouped by domain) -------------------------------------

PERMISSIONS: tuple[PermissionDef, ...] = (
    # Accounts — delegated administration (superuser-only actions are enforced
    # in routes: granting superuser, editing role/permission definitions)
    PermissionDef(
        "user.manage",
        "Manage staff profiles in scope and delegate bounded ordinary roles; global account security requires a superuser",
    ),
    PermissionDef(
        "user.username.change",
        "Change another person's username after their self-service window (audited, needs a fresh step-up sign-in)",
    ),
    # Admin console (ADR-0070). Held through the console-* roles; superusers pass
    # everywhere. The new admin-zone people route honours user.read.all only while
    # the admin-console-roles flag is on. The existing keys the console roles also
    # carry (feature_flags.manage, audit.entries.read, billing.manage) are honoured
    # by their legacy routes whatever the flag says.
    PermissionDef(
        "app.barrels-admin.access",
        "Open the Barrels admin console (admin.barrels.gd); each action still needs its own key",
    ),
    PermissionDef(
        "platform.health.read",
        "Read platform health in the admin console: service status and queue depth",
    ),
    PermissionDef(
        "platform.logs.read",
        "Read platform logs in the admin console",
    ),
    PermissionDef(
        "organisations.api_keys.read",
        "See the API keys of any organisation in the admin console (names, scopes and last use; never the secret)",
    ),
    PermissionDef(
        "organisations.api_keys.revoke",
        "Revoke an organisation's API key in the admin console; needs two-step sign-in",
    ),
    PermissionDef(
        "organisations.platform.manage",
        "Manage organisations across the platform in the admin console: status, apps and verification",
    ),
    PermissionDef(
        "moderation.organisers.read",
        "Read organiser moderation requests in the admin console",
    ),
    PermissionDef(
        "moderation.organisers.decide",
        "Approve, reject or unverify organisers in the admin console",
    ),
    PermissionDef(
        "user.read.all",
        "List people across every organisation in the admin console (name, email, organisations, roles and status; every read is logged)",
    ),
    PermissionDef(
        "user.support.manage",
        "Resend invitations and issue sign-in setup links in the admin console, within the existing privilege ceiling; never impersonation",
    ),
    PermissionDef(
        "billing.invoice.read",
        "Read Barrels invoices and receivables in the admin console",
    ),
    # HR — employment & profile
    PermissionDef("hr.employment.manage", "Manage employment records"),
    # HR setup (baseline routes). Held by an organisation's HR admins, and used for
    # that organisation only (issue #1080); superusers keep every organisation.
    PermissionDef(
        "hr.setup.manage",
        "Set up HR for the organisation you administer: staff onboarding, grades, approval policies, leave balances and the GMS catalogue",
    ),
    # HR — department calendar
    PermissionDef("calendar.view", "View the department calendar"),
    PermissionDef(
        "calendar.event.create",
        "Add an entry to the department calendar (author may edit their own)",
    ),
    PermissionDef(
        "calendar.manage",
        "Edit or cancel any department calendar entry, not only your own",
    ),
    # HR — roster
    PermissionDef("roster.view", "View rosters"),
    PermissionDef("roster.manage", "Create and manage rosters"),
    PermissionDef("roster.import", "Import rosters from CSV"),
    PermissionDef("roster.rules.manage", "Edit roster rules and union coverage"),
    # HR — timesheet
    PermissionDef("timesheet.submit.self", "Submit own timesheet"),
    PermissionDef("timesheet.submit.proxy", "Submit a timesheet on behalf of another"),
    PermissionDef("timesheet.approve", "Approve timesheets"),
    PermissionDef("timesheet.read.department", "Read timesheets across a department"),
    # HR — payroll inputs (quantities only; HrPlus stays the payroll of record).
    # Granted to no default role: nobody gains access until the owner assigns them.
    PermissionDef(
        "hr.payroll.read.department",
        "Read payroll input quantities for employees in assigned departments",
    ),
    PermissionDef(
        "hr.payroll.prepare",
        "Prepare pay periods: compute quantities, add manual lines, submit (organisation-wide)",
    ),
    PermissionDef(
        "hr.payroll.approve",
        "Approve or return pay periods prepared by someone else; needs two-step verification",
    ),
    PermissionDef(
        "hr.payroll.export",
        "Export approved payroll inputs as CSV; needs two-step verification",
    ),
    PermissionDef(
        "hr.payroll.rates.manage",
        "Set dated pay rates and basic pay (organisation-wide); needs two-step verification",
    ),
    PermissionDef(
        "hr.payroll.tables.confirm",
        "Confirm tax, social insurance and deduction tables someone else created; needs two-step verification",
    ),
    PermissionDef(
        "hr.payroll.read.self",
        "See and confirm your own payroll records and issued payslips",
    ),
    PermissionDef(
        "hr.payroll.read.amounts",
        "See pay amounts, rates and basic pay (organisation-wide only)",
    ),
    # HR — leave
    PermissionDef("leave.request.create.self", "Create own leave request"),
    PermissionDef("leave.request.action", "Approve/reject leave requests"),
    # HR — absentee
    PermissionDef("absentee.report.create", "Create absentee reports"),
    PermissionDef(
        "absentee.report.read.department", "Read absentee reports across a department"
    ),
    # HR — shift exchange
    PermissionDef("shift_swap.request.create.self", "Create own shift swap request"),
    PermissionDef("shift_swap.request.action", "Approve/reject shift swap requests"),
    # HR — daily status report
    PermissionDef("status.report.create", "Create daily status reports"),
    PermissionDef("status.report.read", "Read daily status reports"),
    # HR — parking permit
    PermissionDef("parking.permit.create", "Create parking permit applications"),
    PermissionDef("parking.permit.issue", "Issue parking decals"),
    PermissionDef(
        "parking.permit.read.department", "Read parking permits across a department"
    ),
    PermissionDef("hr.training.manage", "Record and archive employee training history"),
    PermissionDef(
        "hr.training.read.department",
        "Read training history within assigned departments",
    ),
    # HR — employee documents
    PermissionDef("hr.document.create", "Upload employee documents"),
    PermissionDef(
        "hr.document.read.department", "Read employee documents across a department"
    ),
    PermissionDef(
        "hr.document.read.restricted",
        "Read restricted employee documents (medical, disciplinary, appraisal)",
    ),
    PermissionDef("hr.document.manage", "Correct or archive any employee document"),
    # HR — workflow engine
    PermissionDef("workflow.template.manage", "Manage workflow templates"),
    PermissionDef("workflow.template.view", "View workflow templates"),
    PermissionDef("workflow.instance.action", "Act on workflow instances"),
    PermissionDef("workflow.instance.view", "View workflow instances"),
    # Platform — mailing lists
    PermissionDef(
        "subscriptions.read",
        "See who signed up to each mailing list and Notify me list in the admin console (email, status and times; every read is logged)",
    ),
    PermissionDef(
        "newsletter.send_test",
        "Send a test copy of the GMS climate newsletter to one confirmed address",
    ),
    # Platform — change history and notifications
    PermissionDef(
        "audit.view_sensitive",
        "See the values of sensitive fields (medical, address, contact) in change history",
    ),
    PermissionDef(
        "audit.entries.read",
        "Read the global audit log for the admin audit screen; sensitive values stay masked unless audit.view_sensitive is held",
    ),
    PermissionDef(
        "notifications.manage",
        "Configure organisation notifications: on/off, recipients, wording, timings",
    ),
    # Platform — Barrels invoicing (customers, invoices, payments, receivables)
    PermissionDef(
        "billing.manage",
        "Manage Barrels invoicing: customers, invoices, manual payments and receivables",
    ),
    PermissionDef(
        "billing.subscriptions.manage",
        "Start Barrels app subscription checkouts and see subscription status for an organisation (ADR-0065)",
    ),
    # Platform — Barrels rewards
    PermissionDef(
        "rewards.manage",
        "Manage Barrels rewards: view all programmes, audited stamp adjustments, review flags",
    ),
    # Platform products — organisation API-key scopes (ADR-0029). One list: a
    # key's scope is a permission key here; the wire format is unchanged.
    PermissionDef(
        "bookings.read", "API key: read Barrels Bookings data", binding="organisation"
    ),
    PermissionDef(
        "bookings.write",
        "API key: change Barrels Bookings data",
        binding="organisation",
    ),
    PermissionDef(
        "rewards.read", "API key: read Barrels Rewards data", binding="organisation"
    ),
    PermissionDef(
        "rewards.write", "API key: change Barrels Rewards data", binding="organisation"
    ),
    PermissionDef(
        "contacts.read", "API key: read Barrels Contacts data", binding="organisation"
    ),
    PermissionDef(
        "contacts.write",
        "API key: change Barrels Contacts data",
        binding="organisation",
    ),
    PermissionDef(
        "payments.read", "API key: read Barrels Payments data", binding="organisation"
    ),
    PermissionDef(
        "payments.write",
        "API key: change Barrels Payments data",
        binding="organisation",
    ),
    # A refund made in WiPay's dashboard, recorded against the WiPay payment (WiPay has
    # no refund API; #1671 item 9). Owners and admins hold it through the role rule.
    PermissionDef(
        "payments.refund",
        "Record a refund made in the WiPay dashboard against a WiPay payment",
        binding="organisation",
    ),
    # Stripe Connect (ADR-0027, New Zealand, test mode): the business's own card
    # setup and its disputes. Owners and admins hold it through entitlement.
    PermissionDef(
        "payments.connect.manage",
        "Set up card payments for the organisation (Stripe onboarding and status) and see its disputes",
        binding="organisation",
    ),
    # Barrels-side: the platform fee on a business's card payments (superusers).
    PermissionDef(
        "payments.connect.fees",
        "Set the Barrels platform fee on an organisation's card payments (New Zealand only)",
    ),
    # Barrels-side: switch a business's WiPay live payments on or off (the owner only;
    # approval needs a verified sandbox payment first; ADR-0027 amendment, 21 Nov 2026).
    PermissionDef(
        "payments.live.approve",
        "Approve or withdraw live online payments for an organisation (owner only)",
    ),
    PermissionDef(
        "webhooks.read", "API key: read Barrels Webhooks data", binding="organisation"
    ),
    PermissionDef(
        "webhooks.write",
        "API key: change Barrels Webhooks data",
        binding="organisation",
    ),
    # Platform — feature flags (ADR-0020)
    PermissionDef(
        "feature_flags.manage",
        "Create, change and delete feature flags and their audience rules",
    ),
    # Platform — monitoring (ingest freshness and email backlog; counts and times only).
    # No default role holds it: superusers read it, and staff gain it only by assignment.
    PermissionDef(
        "monitoring.freshness.read",
        "Read ingest freshness and the email outbox backlog for uptime monitors and the staff monitoring screen",
    ),
    # Printix ticket registry (ADR-0060). Only superusers with two-step sign-in
    # reach the routes; a role holding this key does not reach them.
    PermissionDef(
        "ticketing.manage",
        "Printix ticket registry: events, ticket import, gate pairings (superuser with two-step sign-in only)",
    ),
    # Barrels Commerce (ADR-0063, slice 0): organisation-bound, held by owners and
    # admins through the implicit bundle; no role bundle grants them yet.
    PermissionDef(
        "commerce.sell",
        "Read the organisation's products and prices and record sales at the till (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.catalogue.manage",
        "Create products and set their prices for the organisation (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.catalogue.read",
        "Read the organisation's products, prices and units without selling (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.vans.manage",
        "Salesbus office: set up van routes and read every run, visit and end-of-day summary of the organisation (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.vans.drive",
        "Salesbus driver: start and work the runs assigned to you, record stop visits and read that run's summary (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.team.manage",
        "Give organisation members Commerce roles you hold yourself",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.settings.manage",
        "Change the organisation's commerce settings, such as VAT registration and rate (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    PermissionDef(
        "commerce.sales.void",
        "Void a sale at the till by recording its reversal (organisation-bound, ADR-0063)",
        binding="organisation",
    ),
    # Printix organiser access (ADR-0060 amendment). The app key lets a person sign
    # in to the Printix app; the two organisation keys are held per organisation.
    PermissionDef("app.ticketing.access", "Sign in to Printix"),
    PermissionDef("app.shopkeeper.access", "Sign in to Shop Keeper"),
    PermissionDef("app.salesbus.access", "Sign in to Salesbus"),
    PermissionDef(
        "ticketing.events.manage",
        "Printix: set up events, import tickets, void and restore tickets, close events and read them",
        binding="organisation",
    ),
    PermissionDef(
        "ticketing.gates.manage",
        "Printix: make, list and cancel gate QR codes and read the live summary",
        binding="organisation",
    ),
    PermissionDef(
        "ticketing.team.manage",
        "Give organisation members Printix roles you hold yourself",
        binding="organisation",
    ),
    # Operations log (ADR-0067). Organisation keys; owners and admins hold them all.
    # API key scopes (ADR-0029) every product has; no opslog route takes an API key yet.
    PermissionDef(
        "opslog.read",
        "API key: read Barrels Operations Log data",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.write",
        "API key: change Barrels Operations Log data",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.entries.read",
        "Operations log: read logs, categories and entries (not private ones)",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.entries.write",
        "Operations log: write entries, edit your own under the log's rule and add comments",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.entries.private",
        "Operations log: see and write private entries",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.settings.manage",
        "Operations log: create and change logs and their categories",
        binding="organisation",
    ),
    PermissionDef(
        "opslog.team.manage",
        "Give organisation members operations log roles you hold yourself",
        binding="organisation",
    ),
    # Incidents (ADR-0067). Organisation keys; owners and admins hold them all.
    # API key scopes (ADR-0029) every product has; no incidents route takes an API key yet.
    PermissionDef(
        "incidents.read",
        "API key: read Barrels Incidents data",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.write",
        "API key: change Barrels Incidents data",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.incidents.read",
        "Incidents: read incidents, categories and checklists (not private notes)",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.incidents.write",
        "Incidents: report, edit and open incidents, record actions and notes, tick checklists",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.incidents.private",
        "Incidents: see and write private notes",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.incidents.manage",
        "Incidents: close and reopen incidents",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.settings.manage",
        "Incidents: set up categories, their managers and checklists",
        binding="organisation",
    ),
    PermissionDef(
        "incidents.team.manage",
        "Give organisation members incidents roles you hold yourself",
        binding="organisation",
    ),
    # Safety programme of the case engine (ADR-0069). Organisation keys; owners
    # and admins hold them all. API key scopes exist because every product has
    # them; no case route takes an API key.
    PermissionDef(
        "safety.read", "API key: read Barrels Safety data", binding="organisation"
    ),
    PermissionDef(
        "safety.write", "API key: change Barrels Safety data", binding="organisation"
    ),
    PermissionDef(
        "safety.cases.read",
        "Safety: read cases, risk assessments, corrective actions and the risk grid",
        binding="organisation",
    ),
    PermissionDef(
        "safety.cases.write",
        "Safety: report and work cases, assess risk, set and progress corrective actions",
        binding="organisation",
    ),
    PermissionDef(
        "safety.cases.approve",
        "Safety: accept a tolerable risk, verify corrective actions, close and reopen cases",
        binding="organisation",
    ),
    PermissionDef(
        "safety.settings.manage",
        "Safety: change the organisation's risk grid",
        binding="organisation",
    ),
    PermissionDef(
        "safety.team.manage",
        "Give organisation members safety roles you hold yourself",
        binding="organisation",
    ),
    # CMS editorial publishing
    PermissionDef("cms.article.create", "Create CMS articles"),
    PermissionDef("cms.article.edit.own", "Edit own CMS article drafts"),
    PermissionDef("cms.article.edit.all", "Edit all CMS articles"),
    PermissionDef("cms.article.submit", "Submit CMS articles for review"),
    PermissionDef("cms.publish.desk-updates", "Publish From the Desk updates"),
    PermissionDef("cms.publish.stories", "Publish Stories"),
    PermissionDef("cms.publish.questions", "Publish Questions about the weather"),
    PermissionDef(
        "cms.publish.discover", "Publish Sky, history and a little fun entries"
    ),
    PermissionDef("cms.publish.report-notes", "Publish Latest reports write-ups"),
    PermissionDef("cms.publish.live-posts", "Publish Weather now live posts"),
    PermissionDef(
        "cms.weather-now.note",
        "Post the Weather now forecaster's note (published immediately)",
    ),
    PermissionDef(
        "cms.homepage.manage", "Choose featured and hidden homepage sections"
    ),
    PermissionDef("cms.article.unpublish", "Unpublish CMS articles"),
    PermissionDef("cms.article.social.manage", "Manage CMS social publishing"),
    PermissionDef("cms.article.manage", "Manage CMS editorial settings"),
    # eRegister
    PermissionDef(
        "eregister.observe",
        "Record, approve and correct register observations and read the register; approving sends the observation to WIS2 and email (the observer)",
    ),
    PermissionDef(
        "eregister.send",
        "Email a register observation or queue it for WIS2 by hand (approval sends it automatically)",
    ),
    PermissionDef(
        "eregister.qc",
        "Accept, reject or reopen a register observation and change station settings (QC; reviewing another observer's record is optional)",
    ),
    # CAP — alert lifecycle
    PermissionDef("cap.alert.create", "Create CAP alerts"),
    PermissionDef("cap.alert.edit", "Edit CAP alerts"),
    PermissionDef("cap.alert.submit", "Submit CAP alerts for approval"),
    PermissionDef("cap.alert.approve", "Approve CAP alerts"),
    PermissionDef("cap.alert.publish", "Publish CAP alerts"),
    PermissionDef(
        "cap.alert.publish_emergency",
        "Emergency-publish CAP alerts without approval (duty supervisor; audited)",
    ),
    PermissionDef("cap.alert.read", "Read CAP alerts"),
    # CAP — administration
    PermissionDef("cap.integrations.manage", "Manage CAP integrations"),
    PermissionDef("cap.settings.manage", "Manage CAP settings"),
    PermissionDef(
        "cap.library.manage",
        "Edit the hazard library and impact-based matrix (impacts, responses, thresholds); approval needs a different reviewer holding cap.library.manage and cap.alert.approve",
    ),
    PermissionDef("cap.feed.manage", "Manage external CAP feed sources"),
    # GMS tropical systems: renaming, linking, merging, closing or reopening a
    # tracked system (owner decision 29 Nov 2026). Separate from outlook access.
    PermissionDef(
        "wxproducts.systems.manage",
        "Rename, link NHC identifiers, merge, close or reopen a tracked tropical system (outlook access alone does not allow it)",
    ),
    # Transport — staff bus service (admin portal, driver app, staff app)
    # Barrels Events — app access is a permission; module keys narrow it further
    PermissionDef("app.events.access", "Sign in to Barrels Events"),
    PermissionDef(
        "events.member.write",
        "RSVP, save, follow, join groups, connect and message on Barrels Events",
    ),
    PermissionDef(
        "events.organiser.manage", "Create and manage events as an organiser"
    ),
    PermissionDef("events.moderate", "Review reports and resident event suggestions"),
    # Barrels staff operations on any organiser's events (ADR-0050). Global keys
    # held through a role assignment only (``policy.has_role_permission``); a
    # superuser has none implicitly and there is no staff team-management key.
    PermissionDef(
        "events.ops.door",
        "Staff: admit tickets and see the door list for any organiser's event",
    ),
    PermissionDef(
        "events.ops.till",
        "Staff: take payments at the till for any organiser's event (needs two-step sign-in)",
    ),
    PermissionDef(
        "events.ops.refunds",
        "Staff: refund and cancel orders for any organiser's event (needs two-step sign-in)",
    ),
    PermissionDef(
        "events.ops.settlement",
        "Staff: read orders and settlement for any organiser's event (needs two-step sign-in)",
    ),
    PermissionDef(
        "events.ops.listings",
        "Staff: cancel any organiser's event (needs two-step sign-in)",
    ),
    # Organisation-bound keys (ADR-0044): held inside one organisation through
    # its membership, never through a staff role. Role bundles arrive in S1.
    PermissionDef(
        "events.listings.manage",
        "Create, edit, publish, cancel and postpone the organisation's events",
        binding="organisation",
    ),
    PermissionDef(
        "events.door.scan",
        "Admit tickets at the door and see the door manifest",
        binding="organisation",
    ),
    PermissionDef(
        "events.tickets.sell",
        "Sell tickets for cash at the outlet and run your own till",
        binding="organisation",
    ),
    PermissionDef(
        "events.refunds.issue",
        "Record manual refunds of outlet tickets",
        binding="organisation",
    ),
    PermissionDef(
        "events.settlement.view",
        "View event settlement and download the settlement CSV",
        binding="organisation",
    ),
    PermissionDef(
        "events.team.manage",
        "Give organisation members Events roles you hold yourself",
        binding="organisation",
    ),
    PermissionDef(
        "bookings.agenda.read",
        "Read the agenda and bookings",
        binding="organisation",
    ),
    PermissionDef(
        "bookings.bookings.manage",
        "Confirm, move, cancel and complete bookings",
        binding="organisation",
    ),
    PermissionDef(
        "bookings.deposits.manage",
        "Record a deposit paid to the business as received, and undo it",
        binding="organisation",
    ),
    PermissionDef(
        "bookings.settings.manage",
        "Change services, staff hours and booking settings",
        binding="organisation",
    ),
    PermissionDef(
        "bookings.team.manage",
        "Give organisation members Bookings roles you hold yourself",
        binding="organisation",
    ),
    # Public sites with "Sign in" (ADR-0017); joined automatically on first visit
    PermissionDef(
        "app.weather.access", "Sign in to the Grenada Meteorological Service website"
    ),
    PermissionDef(
        "app.mbia.access", "Sign in to the Grenada Airports Authority website"
    ),
    PermissionDef("app.signal.access", "Sign in to Grenada Signal"),
    PermissionDef("app.docs.access", "Sign in to GMS Documentation"),
    PermissionDef("app.elections.access", "Sign in to Elections Grenada"),
    PermissionDef("app.gmsdash.access", "Sign in to the GMS Dashboard"),
    PermissionDef("app.bookings.access", "Sign in to Barrels Bookings"),
    PermissionDef(
        "bookings.listing.approve",
        "Approve or withdraw a Barrels Bookings business on the public home page listing",
    ),
    PermissionDef("app.account.access", "Sign in to your Barrels account"),
    PermissionDef(
        "gmsdash.guidance.view",
        "Read raw model guidance meteograms without an organisation entitlement",
    ),
    PermissionDef(
        "gmsdash.access.review",
        "Review and decide GMS Dashboard organisation access requests",
    ),
    PermissionDef("transport.view", "View the bus admin portal"),
    PermissionDef("transport.ride", "Register for and ride the staff bus"),
    PermissionDef("transport.drive", "Operate runs in the bus driver app"),
    PermissionDef(
        "transport.timetable.manage",
        "Edit routes, stops and timetable drafts",
    ),
    PermissionDef(
        "transport.timetable.publish",
        "Publish a timetable draft with an effective date",
    ),
    PermissionDef("transport.fleet.manage", "Manage buses, drivers and inspections"),
    PermissionDef(
        "transport.dispatch.manage", "Assign buses and drivers to runs; cancel runs"
    ),
    PermissionDef("transport.riders.approve", "Approve or suspend rider registrations"),
    PermissionDef(
        "transport.reports.manage", "Triage and resolve bus incident reports"
    ),
    PermissionDef("transport.alerts.post", "Post and end bus service alerts"),
    PermissionDef(
        "transport.analytics.view", "View bus analytics and the contractor scorecard"
    ),
    # Janitorial — cleaning programme (admin portal, janitor app). Where a user
    # may act is further limited by building grants (src/janitorial/access.py).
    PermissionDef("janitorial.view", "View the janitorial admin portal"),
    PermissionDef(
        "janitorial.catalogue.manage",
        "Edit cleaning buildings, sections, areas and tasks",
    ),
    PermissionDef(
        "janitorial.staff.manage", "Manage the cleaning contractor and staff list"
    ),
    PermissionDef(
        "janitorial.shifts.manage", "Manage shift patterns, zones and staff rosters"
    ),
    PermissionDef(
        "janitorial.scope.manage",
        "Grant buildings to supervisors; act on every building",
    ),
    PermissionDef("janitorial.work", "Record cleaning work in the janitor app"),
    # Stores — internal supplies requisition
    PermissionDef(
        "stores.view",
        "View the stores catalogue, stock levels and own or department requisitions",
    ),
    PermissionDef("stores.request", "Raise stores requisitions for own department"),
    PermissionDef(
        "stores.approve",
        "Approve or reject submitted requisitions of departments in scope (never own)",
    ),
    PermissionDef(
        "stores.manage",
        "Keep the catalogue, store locations and stock; deliver approved requisitions",
    ),
)

ALL_PERMISSION_KEYS: frozenset[str] = frozenset(p.key for p in PERMISSIONS)
EVENTS_OPS_KEYS: tuple[str, ...] = tuple(
    p.key for p in PERMISSIONS if p.key.startswith("events.ops.")
)
ORGANISATION_BOUND_KEYS: frozenset[str] = frozenset(
    p.key for p in PERMISSIONS if p.binding == "organisation"
)


# --- Default roles -> permission bundles -----------------------------------------
# Names and bundles are sensible starting points; adjust to taste. Superusers
# (``User.is_superuser``) bypass all checks and need no role.

DEFAULT_ROLES: dict[str, tuple[str, tuple[str, ...]]] = {
    # Admin console roles (ADR-0070). Granted to nobody on seeding; a superuser
    # grants them as plain role links.
    "console-developer": (
        "Barrels admin console: platform health, logs, API key reads and feature flags",
        (
            "app.barrels-admin.access",
            "platform.health.read",
            "platform.logs.read",
            "organisations.api_keys.read",
            "feature_flags.manage",
        ),
    ),
    "console-staff": (
        "Barrels admin console: organiser moderation, people lookup, support and invoice reads",
        (
            "app.barrels-admin.access",
            "moderation.organisers.read",
            "moderation.organisers.decide",
            "user.read.all",
            "user.support.manage",
            "billing.invoice.read",
        ),
    ),
    "console-admin": (
        "Barrels admin console: organisations, API keys, audit log and billing",
        (
            "app.barrels-admin.access",
            "organisations.platform.manage",
            "organisations.api_keys.read",
            "organisations.api_keys.revoke",
            "audit.entries.read",
            "billing.manage",
        ),
    ),
    "hr-recorder": (
        "Record approved HR requests; no approval authority unless separately configured",
        ("workflow.instance.view", "workflow.instance.action"),
    ),
    "staff": (
        "General staff self-service",
        (
            "leave.request.create.self",
            "timesheet.submit.self",
            "absentee.report.create",
            "shift_swap.request.create.self",
            "status.report.create",
            "parking.permit.create",
            "hr.document.create",
            "calendar.view",
            "calendar.event.create",
            "roster.view",
            "workflow.instance.view",
            # Any staff member may be named a co-approver on a colleague's
            # request; step-level named-user checks still restrict which steps
            # they can actually act on.
            "workflow.instance.action",
        ),
    ),
    "hr-supervisor": (
        "Department supervisor: approvals and department reads",
        (
            "timesheet.approve",
            "timesheet.read.department",
            "timesheet.submit.proxy",
            "leave.request.action",
            "absentee.report.read.department",
            "shift_swap.request.action",
            "status.report.read",
            "parking.permit.issue",
            "parking.permit.read.department",
            "hr.document.create",
            "hr.document.read.department",
            "hr.training.read.department",
            "calendar.view",
            "calendar.event.create",
            "calendar.manage",
            "roster.view",
            "workflow.instance.action",
            "workflow.instance.view",
        ),
    ),
    "management": (
        "Management: second-tier approval above the department supervisor",
        (
            "timesheet.approve",
            "timesheet.read.department",
            "leave.request.action",
            "absentee.report.read.department",
            "shift_swap.request.action",
            "status.report.read",
            "parking.permit.issue",
            "parking.permit.read.department",
            "hr.document.create",
            "hr.document.read.department",
            "hr.training.read.department",
            "calendar.view",
            "calendar.event.create",
            "calendar.manage",
            "roster.view",
            "workflow.instance.action",
            "workflow.instance.view",
        ),
    ),
    "hr-admin": (
        "HR administrator: full HR + workflow management",
        (
            "user.manage",
            "hr.employment.manage",
            "hr.setup.manage",
            "hr.document.create",
            "hr.document.read.department",
            "hr.training.read.department",
            "hr.document.read.restricted",
            "hr.document.manage",
            "hr.training.manage",
            "calendar.view",
            "calendar.event.create",
            "calendar.manage",
            "roster.view",
            "roster.manage",
            "roster.import",
            "roster.rules.manage",
            "timesheet.approve",
            "timesheet.read.department",
            "timesheet.submit.proxy",
            "leave.request.action",
            "absentee.report.read.department",
            "shift_swap.request.action",
            "status.report.read",
            "parking.permit.issue",
            "parking.permit.read.department",
            "workflow.template.manage",
            "workflow.template.view",
            "workflow.instance.action",
            "workflow.instance.view",
            "audit.view_sensitive",
            "notifications.manage",
        ),
    ),
    "department-manager": (
        "Explicit department manager appointment; ordinary staff delegation only",
        (),
    ),
    "department-assistant-manager": (
        "Explicit assistant manager appointment; same departmental authority as manager",
        (),
    ),
    "cap-author": (
        "CAP author: draft and submit alerts",
        (
            "cap.alert.create",
            "cap.alert.edit",
            "cap.alert.submit",
            "cap.alert.read",
        ),
    ),
    "cap-approver": (
        "CAP approver: approve submitted alerts",
        ("cap.alert.approve", "cap.alert.read"),
    ),
    "cap-publisher": (
        "CAP publisher: publish approved alerts",
        ("cap.alert.publish", "cap.alert.read"),
    ),
    "cap-duty-supervisor": (
        "CAP duty supervisor: may emergency-publish without approval (reason required, always audited)",
        (
            "cap.alert.create",
            "cap.alert.edit",
            "cap.alert.submit",
            "cap.alert.publish",
            "cap.alert.publish_emergency",
            "cap.alert.read",
        ),
    ),
    "cap-admin": (
        "CAP administrator: full alert lifecycle + settings",
        (
            "cap.alert.create",
            "cap.alert.edit",
            "cap.alert.submit",
            "cap.alert.approve",
            "cap.alert.publish",
            "cap.alert.read",
            "cap.integrations.manage",
            "cap.settings.manage",
            "cap.library.manage",
            "cap.feed.manage",
        ),
    ),
    "gms-lead": (
        "GMS lead: edits the hazard library and impact-based matrix and approves alerts and library versions",
        (
            "cap.alert.read",
            "cap.alert.approve",
            "cap.library.manage",
        ),
    ),
    "events-member": (
        "Barrels Events member: self-service sign-up grants only this role",
        ("app.events.access", "events.member.write"),
    ),
    "events-organiser": (
        "Barrels Events organiser: publishes and manages events",
        ("app.events.access", "events.member.write", "events.organiser.manage"),
    ),
    "events-moderator": (
        "Barrels Events moderator: handles reports and suggestions",
        ("app.events.access", "events.member.write", "events.moderate"),
    ),
    "events-staff-door": (
        "Barrels Events staff: door scanning for any organiser's event",
        ("app.events.access", "events.member.write", "events.ops.door"),
    ),
    "events-staff-till": (
        "Barrels Events staff: till sales for any organiser's event",
        ("app.events.access", "events.member.write", "events.ops.till"),
    ),
    "events-staff-refunds": (
        "Barrels Events staff: refunds and order cancels for any organiser's event",
        ("app.events.access", "events.member.write", "events.ops.refunds"),
    ),
    "events-staff-manager": (
        "Barrels Events staff manager: door, till, settlement and listings for any organiser's event",
        (
            "app.events.access",
            "events.member.write",
            "events.ops.door",
            "events.ops.till",
            "events.ops.settlement",
            "events.ops.listings",
        ),
    ),
    "eregister-observer": (
        "eRegister observer: records the hourly observations",
        ("eregister.observe",),
    ),
    "eregister-sender": (
        "eRegister: email observations and queue them for WIS2",
        ("eregister.send",),
    ),
    "eregister-qc": (
        "eRegister QC: duty or senior forecaster who accepts observations",
        ("eregister.qc", "eregister.send"),
    ),
    "weather-member": (
        "Weather website member: granted on first sign-in",
        ("app.weather.access",),
    ),
    "mbia-member": (
        "MBIA website member: granted on first sign-in",
        ("app.mbia.access",),
    ),
    "signal-member": (
        "Signal member: granted on first sign-in",
        ("app.signal.access",),
    ),
    "docs-member": (
        "Docs member: granted on first sign-in",
        ("app.docs.access",),
    ),
    "elections-member": (
        "Elections Grenada member: granted on first sign-in",
        ("app.elections.access",),
    ),
    "gmsdash-member": (
        "GMS Dashboard member: granted on first sign-in",
        ("app.gmsdash.access",),
    ),
    # Printix app access. Not self-service (no sign-up): a Barrels admin grants it.
    "ticketing-member": (
        "Printix app member: sign in to Printix; organisation roles are separate",
        ("app.ticketing.access",),
    ),
    # Shop Keeper app access (ADR-0063). Not self-service: a Barrels admin grants it.
    "shopkeeper-member": (
        "Shop Keeper app member: sign in to Shop Keeper; business roles are separate",
        ("app.shopkeeper.access",),
    ),
    # Salesbus app access (ADR-0063, #2670). Not self-service: a Barrels admin grants it.
    "salesbus-member": (
        "Salesbus app member: sign in to Salesbus; business roles are separate",
        ("app.salesbus.access",),
    ),
    "bookings-member": (
        "Barrels Bookings member: granted on first sign-in",
        ("app.bookings.access",),
    ),
    "account-member": (
        "Barrels account member: granted on first sign-in",
        ("app.account.access",),
    ),
    "gmsdash-operator": (
        "GMS Dashboard operator: reads model guidance and decides organisation access requests",
        ("gmsdash.guidance.view", "gmsdash.access.review"),
    ),
    "transport-officer": (
        "Transport officer: runs the staff bus service end to end",
        (
            "transport.view",
            "transport.timetable.manage",
            "transport.timetable.publish",
            "transport.fleet.manage",
            "transport.dispatch.manage",
            "transport.riders.approve",
            "transport.reports.manage",
            "transport.alerts.post",
            "transport.analytics.view",
        ),
    ),
    "transport-duty-manager": (
        "Duty Manager: monitors today's runs, handles reports and posts alerts",
        (
            "transport.view",
            "transport.dispatch.manage",
            "transport.reports.manage",
            "transport.alerts.post",
            "transport.analytics.view",
        ),
    ),
    "transport-contractor-supervisor": (
        "Bus contractor supervisor: manages the contractor's buses, drivers and run assignments",
        ("transport.view", "transport.fleet.manage", "transport.dispatch.manage"),
    ),
    "transport-viewer": (
        "Read-only view of the bus portal and analytics",
        ("transport.view", "transport.analytics.view"),
    ),
    "transport-driver": (
        "Bus driver: operates assigned runs in the driver app",
        ("transport.drive",),
    ),
    "transport-rider": (
        "Staff bus rider: registers and checks in through the staff app",
        ("transport.ride",),
    ),
    "janitorial-manager": (
        "GAA janitorial manager: cleaning catalogue, contractor staff, rosters and building grants",
        (
            "janitorial.view",
            "janitorial.catalogue.manage",
            "janitorial.staff.manage",
            "janitorial.shifts.manage",
            "janitorial.scope.manage",
        ),
    ),
    "janitorial-supervisor": (
        "GAA janitorial supervisor: monitors granted buildings and manages their rosters",
        ("janitorial.view", "janitorial.shifts.manage"),
    ),
    "janitorial-viewer": (
        "Read-only view of the janitorial portal for granted buildings",
        ("janitorial.view",),
    ),
    "janitorial-cleaner": (
        "Contract cleaner: records work in the janitor app",
        ("janitorial.work",),
    ),
    "janitorial-contractor-supervisor": (
        "Cleaning contractor supervisor: works in the janitor app",
        ("janitorial.work",),
    ),
    "stores-requester": (
        "Raises stores requisitions for own department",
        ("stores.view", "stores.request"),
    ),
    "stores-approver": (
        "Approves stores requisitions for the departments in scope",
        ("stores.view", "stores.request", "stores.approve"),
    ),
    "stores-keeper": (
        "Storekeeper: catalogue, locations, stock and deliveries",
        ("stores.view", "stores.request", "stores.manage"),
    ),
    "workflow-admin": (
        "Workflow administrator",
        (
            "workflow.template.manage",
            "workflow.template.view",
            "workflow.instance.action",
            "workflow.instance.view",
        ),
    ),
}


DEPARTMENT_AUTHORITY_KEYS = tuple(
    dict.fromkeys(
        (
            *DEFAULT_ROLES["staff"][1],
            *DEFAULT_ROLES["hr-supervisor"][1],
            "user.manage",
            "hr.employment.manage",
            "roster.manage",
            "roster.import",
            "hr.training.manage",
        )
    )
)
for _name in ("department-manager", "department-assistant-manager"):
    DEFAULT_ROLES[_name] = (DEFAULT_ROLES[_name][0], DEPARTMENT_AUTHORITY_KEYS)

# Keys added to a default role after deployed databases first seeded it. Seeding
# never re-touches an existing role, so each (role, key) is granted once, tracked by
# a ``bundle:<role>:<key>`` BaselineStep marker. An owner's later removal then sticks.
LATE_BUNDLE_KEYS: tuple[tuple[str, str], ...] = (
    ("hr-admin", "hr.setup.manage"),
    # Tropical system edits: GMS leads hold it; everyone else needs a grant.
    ("gms-lead", "wxproducts.systems.manage"),
)


def _derive_columns(key: str) -> tuple[str, str, str]:
    """Derive descriptive (entity, action, access) from a dotted permission key.

    These columns are descriptive only — authorization uses the key.
    """
    parts = key.split(".")
    entity = parts[0]
    action = parts[1] if len(parts) > 1 else "manage"
    access = ".".join(parts[2:]) if len(parts) > 2 else "any"
    return entity, action, access


def seed_permissions_and_roles(session: Session) -> None:
    """Idempotently upsert the permission catalog and default roles (sync).

    Commits at the end so no locks are held open (important: ``init_db`` runs from a
    long-lived, session-scoped fixture in tests — an uncommitted transaction here
    would block every table-truncating test).
    """
    existing = {p.key: p for p in session.execute(select(Permission)).scalars().all()}
    key_to_perm: dict[str, Permission] = {}
    for pdef in PERMISSIONS:
        perm = existing.get(pdef.key)
        if perm is None:
            entity, action, access = _derive_columns(pdef.key)
            perm = Permission(
                key=pdef.key,
                entity=entity,
                action=action,
                access=access,
                description=pdef.description,
            )
            session.add(perm)
        elif perm.description != pdef.description:
            perm.description = pdef.description
            session.add(perm)
        key_to_perm[pdef.key] = perm
    session.flush()

    for role_name, (description, keys) in DEFAULT_ROLES.items():
        marker = f"role:{role_name}"
        if session.get(BaselineStep, marker):
            continue
        role = session.execute(
            select(Role).where(Role.name == role_name)
        ).scalar_one_or_none()
        if role is not None:
            session.add(BaselineStep(key=marker))
            continue
        if role is None:
            role = Role(name=role_name, description=description)
            session.add(role)
            session.flush()
        current = {p.key for p in role.permissions}
        for key in keys:
            if key not in current:
                role.permissions.append(key_to_perm[key])
        session.add(role)
        session.add(BaselineStep(key=marker))
    for role_name, key in LATE_BUNDLE_KEYS:
        bundle_marker = f"bundle:{role_name}:{key}"
        if session.get(BaselineStep, bundle_marker):
            continue
        role = session.execute(
            select(Role).where(Role.name == role_name)
        ).scalar_one_or_none()
        if role is not None and key not in {p.key for p in role.permissions}:
            role.permissions.append(key_to_perm[key])
            session.add(role)
        session.add(BaselineStep(key=bundle_marker))
    session.commit()


async def seed_permissions_and_roles_async(session: AsyncSession) -> None:
    """Idempotent async variant of :func:`seed_permissions_and_roles`."""
    perm_result = await session.execute(select(Permission))
    existing = {p.key: p for p in perm_result.scalars().all()}
    key_to_perm: dict[str, Permission] = {}
    for pdef in PERMISSIONS:
        perm = existing.get(pdef.key)
        if perm is None:
            entity, action, access = _derive_columns(pdef.key)
            perm = Permission(
                key=pdef.key,
                entity=entity,
                action=action,
                access=access,
                description=pdef.description,
            )
            session.add(perm)
        elif perm.description != pdef.description:
            perm.description = pdef.description
            session.add(perm)
        key_to_perm[pdef.key] = perm
    await session.flush()

    for role_name, (description, keys) in DEFAULT_ROLES.items():
        marker = f"role:{role_name}"
        if await session.get(BaselineStep, marker):
            continue
        role_result = await session.execute(
            select(Role)
            .where(Role.name == role_name)
            .options(selectinload(Role.permissions))
        )
        role = role_result.scalars().first()
        if role is None:
            role = Role(
                name=role_name,
                description=description,
                permissions=[key_to_perm[key] for key in keys],
            )
            session.add(role)
        session.add(BaselineStep(key=marker))
    for role_name, key in LATE_BUNDLE_KEYS:
        bundle_marker = f"bundle:{role_name}:{key}"
        if await session.get(BaselineStep, bundle_marker):
            continue
        role_result = await session.execute(
            select(Role)
            .where(Role.name == role_name)
            .options(selectinload(Role.permissions))
        )
        role = role_result.scalars().first()
        if role is not None and key not in {p.key for p in role.permissions}:
            role.permissions.append(key_to_perm[key])
            session.add(role)
        session.add(BaselineStep(key=bundle_marker))
    await session.commit()
