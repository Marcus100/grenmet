"""Tests for the contract ref picker (contract_ref.py, #2927). No network."""

import unittest

import contract_ref


class NewestTagTests(unittest.TestCase):
    def test_picks_the_highest_plain_release_tag(self):
        listing = "\n".join(
            f"abc\trefs/tags/{t}"
            for t in ["v1.9.0", "v1.24.0", "v1.24.0-rc1", "v99", "vx.1.2", "v1.23.1"]
        )
        self.assertEqual(contract_ref.newest_tag(listing), "v1.24.0")

    def test_no_tag_means_empty(self):
        self.assertEqual(contract_ref.newest_tag("abc\trefs/tags/nightly"), "")
        self.assertEqual(contract_ref.newest_tag(""), "")


class DeployedTagTests(unittest.TestCase):
    DEPLOYMENTS = [
        {"id": 4, "ref": "v1.25.0"},
        {"id": 3, "ref": "main"},
        {"id": 2, "ref": "v1.24.0"},
        {"id": 1, "ref": "v1.23.0"},
    ]

    def test_skips_failed_and_pending_to_the_last_success(self):
        states = {4: "failure", 3: "success", 2: "success", 1: "success"}
        self.assertEqual(
            contract_ref.deployed_tag(self.DEPLOYMENTS, states.get), "v1.24.0"
        )

    def test_a_pending_newest_deployment_is_not_used(self):
        states = {4: "in_progress", 2: "inactive", 1: "success"}
        self.assertEqual(
            contract_ref.deployed_tag(self.DEPLOYMENTS, states.get), "v1.23.0"
        )

    def test_no_success_or_no_deployments_means_empty(self):
        self.assertEqual(contract_ref.deployed_tag(self.DEPLOYMENTS, lambda _: "error"), "")
        self.assertEqual(contract_ref.deployed_tag([], lambda _: "success"), "")

    def test_a_hostile_ref_is_never_returned(self):
        deployments = [{"id": 1, "ref": "v1.0.0; rm -rf /"}, {"id": 2, "ref": "../v1.0.0"}]
        self.assertEqual(contract_ref.deployed_tag(deployments, lambda _: "success"), "")


if __name__ == "__main__":
    unittest.main()
