"""What the hr module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="hr",
    permissions=(
        # HR — employment & profile
        PermissionDef("hr.employment.manage", "Manage employment records"),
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
        PermissionDef(
            "timesheet.submit.proxy", "Submit a timesheet on behalf of another"
        ),
        PermissionDef("timesheet.approve", "Approve timesheets"),
        PermissionDef(
            "timesheet.read.department", "Read timesheets across a department"
        ),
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
            "absentee.report.read.department",
            "Read absentee reports across a department",
        ),
        # HR — shift exchange
        PermissionDef(
            "shift_swap.request.create.self", "Create own shift swap request"
        ),
        PermissionDef(
            "shift_swap.request.action", "Approve/reject shift swap requests"
        ),
        # HR — daily status report
        PermissionDef("status.report.create", "Create daily status reports"),
        PermissionDef("status.report.read", "Read daily status reports"),
        # HR — parking permit
        PermissionDef("parking.permit.create", "Create parking permit applications"),
        PermissionDef("parking.permit.issue", "Issue parking decals"),
        PermissionDef(
            "parking.permit.read.department", "Read parking permits across a department"
        ),
        PermissionDef(
            "hr.training.manage", "Record and archive employee training history"
        ),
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
    ),
)
