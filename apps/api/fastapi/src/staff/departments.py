"""Known GMS department ids from the imported catalogue and existing deployments.

Moved from baseline (#2873).
"""

GMS_DEPARTMENT_IDS = frozenset({"gms", "meteorological_department"})


def is_gms_department(department_id: str) -> bool:
    return department_id in GMS_DEPARTMENT_IDS
