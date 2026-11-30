"""Sentry breadcrumbs keep a request's scheme and host, never its path or query.

The HTTP client integrations record full request URLs, and an external calendar
address is a secret token in its path (#1977).
"""

from src import telemetry


def test_a_breadcrumb_url_keeps_scheme_and_host_only() -> None:
    crumb = {
        "category": "httplib",
        "type": "http",
        "data": {
            "url": "https://calendar.example.test/ics/secret-token-7f3a91/busy.ics?key=abc",
            "method": "GET",
            "status_code": 200,
        },
    }
    scrubbed = telemetry.scrub_sentry_breadcrumb(crumb, {})
    assert scrubbed["data"]["url"] == "https://calendar.example.test"
    assert scrubbed["data"]["method"] == "GET"
    assert scrubbed["data"]["status_code"] == 200


def test_userinfo_and_port_are_handled() -> None:
    crumb = {"data": {"url": "https://user:pw@calendar.example.test:8443/x?y=1"}}
    scrubbed = telemetry.scrub_sentry_breadcrumb(crumb, {})
    assert scrubbed["data"]["url"] == "https://calendar.example.test:8443"


def test_a_breadcrumb_message_with_a_url_is_reduced() -> None:
    crumb = {"message": "GET https://calendar.example.test/ics/secret-token-7f3a91 ok"}
    scrubbed = telemetry.scrub_sentry_breadcrumb(crumb, {})
    assert "secret-token" not in scrubbed["message"]
    assert "https://calendar.example.test" in scrubbed["message"]


def test_a_breadcrumb_without_a_url_is_unchanged() -> None:
    crumb = {"category": "query", "message": "SELECT 1", "data": {"rows": 1}}
    assert telemetry.scrub_sentry_breadcrumb(crumb, {}) == crumb


def test_the_hook_is_installed_in_the_sentry_options() -> None:
    options = telemetry.sentry_options()
    assert options["before_breadcrumb"] is telemetry.scrub_sentry_breadcrumb
