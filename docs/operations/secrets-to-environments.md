# Move repository secrets into branch-locked environments (#3436)

**Status:** Owner runbook, one-off (about 30 minutes)  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-10

## Why

A workflow with `workflow_dispatch` runs the file as it exists on the ref the
caller names, including old branches and tags. Repository-level secrets reach
every such run. Anyone holding an Actions-write credential (the planned
promotion token, #3421 and #3422, or a leaked agent token) could dispatch an
old, weaker workflow and read them. An environment with a deployment-branch
policy only releases its secrets to runs on the listed branches, so an old tag
gets nothing.

## Result

| Environment | Branches allowed | Secrets | Used by |
| --- | --- | --- | --- |
| `settings-admin` | `main` | `ENVIRONMENT_SETTINGS_TOKEN` | `environment-settings-drift.yml` › `check` |
| `image-fix` | `main` | `IMAGE_FIX_APP_PRIVATE_KEY` | `image-scan-daily.yml` › `publish` |
| `staging-e2e` | `main` | `STAGING_BASIC_AUTH`, `STAGING_E2E_EMAIL`, `STAGING_E2E_PASSWORD`, `STAGING_E2E_TOTP_SECRET` | `staging-smoke.yml` › `smoke`, `journeys` |
| `staging-contract` | `main` | `STAGING_CONTRACT_MEMBER_EMAIL`, `STAGING_CONTRACT_MEMBER_PASSWORD`, `STAGING_CONTRACT_STAFF_EMAIL`, `STAGING_CONTRACT_STAFF_PASSWORD`, and `STAGING_CONTRACT_ADMIN_EMAIL` and `STAGING_CONTRACT_ADMIN_PASSWORD` if you hold them | `live-contract.yml` › `sweep` |

All four are `main` only: each workflow is a schedule, a `workflow_dispatch`, or
a `workflow_run`, and all three run the file from the default branch. (A
`workflow_run` run has `main` as its ref even though it tests `staging`.)

Staying at repository level (accepted):

| Secret | Why it cannot move |
| --- | --- |
| `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` | `pull_request` jobs log in to Docker Hub to avoid pull limits (`ci-api.yml` › `docker`, `surface`; `ci-surface.yml`; `ci-web.yml` › `container-smoke`, `weather-images`). A job on `pull_request` runs on `refs/pull/N/merge`, which no branch policy can match. The push-only users (`mirror-base-images.yml`, `build-*.yml`, `diagnose-dockerhub.yml`) share the same name, so a repository copy must remain. Residual risk: an old workflow could read it. Reduce it by making the token read-only for public repositories (Docker Hub › Account settings › Personal access tokens), which is all these jobs need. |
| `TURBO_REMOTE_CACHE_SIGNATURE_KEY` | `ci-web.yml` reads it on push and blanks it on `pull_request`, but the same job serves both, so it cannot declare an environment. It signs cache entries; it is not a login. |

Not moved, because nothing reads it: `ANTHROPIC_API_KEY` (no workflow
references it; `scripts/ci/ai-review.mjs` is not wired to a workflow). You may
delete it from the repository secrets once you confirm you do not use it
elsewhere. `SMOKESHOW_AUTH_KEY` is referenced by `smokeshow.yml` (a
`workflow_run` after pull-request CI) but is not set today.

Count: 14 repository secrets today. 10 move, 3 stay (documented above), 1 is
unused.

## Order (nothing goes down in between)

Two facts shape the order. An environment secret overrides a repository secret
of the same name, so you can add the new copy while the old one still works.
And a job that names an environment that does not exist makes GitHub create it
with no branch policy, so the environments must exist, with policies, before
the PR merges.

You need repository admin and `gh` logged in. Replace nothing else; the commands
prompt for each value, so no secret enters shell history.

1. **Create each environment with a branch policy.** Repeat for `settings-admin`,
   `image-fix`, `staging-e2e`, `staging-contract`:

   ```bash
   ENV=settings-admin   # then image-fix, staging-e2e, staging-contract
   gh api -X PUT "repos/barrels-grenada/grenmet/environments/$ENV" \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST "repos/barrels-grenada/grenmet/environments/$ENV/deployment-branch-policies" \
     -f name=main -f type=branch
   ```

   Do not add required reviewers: these jobs run unattended.

2. **Add each secret to its environment** (same values as today; `gh` cannot
   read the repository copy, so use your password store):

   ```bash
   gh secret set ENVIRONMENT_SETTINGS_TOKEN --env settings-admin
   gh secret set IMAGE_FIX_APP_PRIVATE_KEY  --env image-fix
   for s in STAGING_BASIC_AUTH STAGING_E2E_EMAIL STAGING_E2E_PASSWORD STAGING_E2E_TOTP_SECRET; do
     gh secret set "$s" --env staging-e2e
   done
   for s in STAGING_CONTRACT_MEMBER_EMAIL STAGING_CONTRACT_MEMBER_PASSWORD \
            STAGING_CONTRACT_STAFF_EMAIL STAGING_CONTRACT_STAFF_PASSWORD; do
     gh secret set "$s" --env staging-contract
   done
   ```

   The repository copies keep working until step 5.

3. **Check the setup without values:**

   ```bash
   for e in settings-admin image-fix staging-e2e staging-contract; do
     gh api "repos/barrels-grenada/grenmet/environments/$e/deployment-branch-policies" --jq '[.branch_policies[].name]'
     gh secret list --env "$e"
   done
   ```

   Each policy must list only `main`.

4. **Merge the PR** (owner-merge) and let it reach `main` through the normal
   promotion. Until then `main` still has the old workflows, which keep using
   the repository copies. Do the verification below after the merge reaches
   `main`, because schedules and dispatches run the file on `main`.

5. **Verify once per workflow**, then delete that workflow's repository copy
   only when its run succeeded and the run page shows the environment name:

   | Workflow | Verify with | Then delete |
   | --- | --- | --- |
   | `environment-settings-drift.yml` | `gh workflow run environment-settings-drift.yml --ref main`; the `check` job passes | `gh secret delete ENVIRONMENT_SETTINGS_TOKEN` |
   | `live-contract.yml` | `gh workflow run live-contract.yml --ref main`; the `sweep` job authenticates | the four (to six) `STAGING_CONTRACT_*` |
   | `staging-smoke.yml` | no dispatch exists; re-run the latest Staging Smoke run (`gh run rerun <id>`) or wait for the next 09:00 or 17:00 cut; `smoke` and `journeys` pass and sign in | `STAGING_BASIC_AUTH`, `STAGING_E2E_EMAIL`, `STAGING_E2E_PASSWORD`, `STAGING_E2E_TOTP_SECRET` |
   | `image-scan-daily.yml` | `gh workflow run image-scan-daily.yml --ref main`; `publish` only runs when a fix is needed, so if it is skipped keep the repository copy until the first real fix PR succeeds | `IMAGE_FIX_APP_PRIVATE_KEY` |

   Delete a repository copy with `gh secret delete NAME`. Leave `DOCKERHUB_*`
   and `TURBO_REMOTE_CACHE_SIGNATURE_KEY` alone.

6. **Prove the lock.** Dispatch one of them from a branch that is not `main`,
   for example `gh workflow run environment-settings-drift.yml --ref dev`. The
   job must be refused with "branch is not allowed to deploy to settings-admin"
   and receive no secret. (This is the attack the change closes.)

7. Then continue with #3428 and #3422, and create the promotion token.

## Rollback

If a run fails for a missing secret, the repository copy is still there until
step 5, so nothing has stopped. After step 5, re-add the value to the
environment (step 2) and re-run.

## Keeping it this way

`scripts/guardrails/workflow-secret-environments.test.mjs` fails when a job
reads a secret that is not on its short allowlist without declaring an
`environment:`. To add a new secret, give it an environment; to allowlist a
repository-level one, write the reason in that test and in the table above.

Out of scope here: workflows that call others with `secrets: inherit`
(`dev-images.yml`, `pipeline-*.yml`, `deploy-*.yml`) pass the repository
secrets listed above to the called workflow; the called deploy jobs hold their
own environments.
