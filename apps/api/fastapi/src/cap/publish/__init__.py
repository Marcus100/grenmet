"""CAP publish side effects (``cap.job_event`` outbox): dispatch, publishers and
channels. Moved from ``src/worker`` (#2873); ``process_cap_jobs`` in
``src/cap/jobs.py`` drains the outbox.
"""
