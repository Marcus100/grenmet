# staff module: agent context

**Owner:** Barrels platform. **Layer:** platform (ADR-0077, ADR-0078).

- **What it is:** the staff directory, meaning who is employed where. `models.py` holds the HR organisation, department, grade and employment record models, their enums and `live_employment_clause` (live = ACTIVE and not past the last day, #797).
- Also here since #2873 (from baseline): `StaffCredential` (staff number, onboarding department and grade; table `staff_credential`), the organisation chart tables (`OrganisationUnit`, `OrganisationPosition`), `departments.py` (`GMS_DEPARTMENT_IDS`, `is_gms_department`) and `service.py`, the read API: `employment_for`, `employment_complete` and `require_ready` (refuses HR workflows until the person is onboarded and active in the department). Tables kept their names; no migration.
- **Tables:** they stay in the `hr` schema. They moved from `src/hr/models.py` without a migration (#2873 slice 2), so Alembic sees no change. The HR migration history still owns them.
- **Who uses it:** sign-in (`auth`), notifications, baseline, profile images, organisations, and any product that needs employment facts (`stores`). Import from `src.staff.models`, never from `src.hr.models`. HR re-exports the names only for its own code.
- **Rules:**
  - This module imports only the kernel (`src.orm`, `src.utils`).
  - It never imports a product, including HR.
  - Never add HR workflow (leave, roster, forms) here.
- **Next (#2873):**
  - merge `hr.organisation` with `org.organisation` (one owner per concept, ADR-0078);
  - move the roster-only columns on `EmploymentRecord` (`union_covered`, `rule_worker_type`) behind an HR hook;
  - grow `service.py` so other modules stop querying its tables directly.
- **Tests:** covered by the importers' suites (`tests/auth`, `tests/baseline`, `tests/stores`, `tests/notifications`, `tests/profile_images`, `tests/organisations`) and by `tests/test_module_boundaries.py`.
