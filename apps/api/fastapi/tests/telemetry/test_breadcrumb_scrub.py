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
    assert scrubbed == {"message": "GET https://calendar.example.test ok"}


def test_a_breadcrumb_without_a_url_is_unchanged() -> None:
    crumb = {"category": "query", "message": "SELECT 1", "data": {"rows": 1}}
    expected = {"category": "query", "message": "SELECT 1", "data": {"rows": 1}}
    assert telemetry.scrub_sentry_breadcrumb(crumb, {}) == expected


def test_the_hook_is_installed_in_the_sentry_options() -> None:
    options = telemetry.sentry_options()
    assert options["before_breadcrumb"] is telemetry.scrub_sentry_breadcrumb


def test_query_and_fragment_secrets_never_survive() -> None:
    crumb = {
        "type": "http",
        "category": "httplib",
        "data": {
            "url": "https://h/ics",
            "http.query": "token=SECRET",
            "http.fragment": "x",
            "method": "GET",
            "status_code": 200,
        },
    }
    scrubbed = telemetry.scrub_sentry_breadcrumb(crumb, {})
    assert scrubbed is not None
    assert "SECRET" not in repr(scrubbed)
    assert scrubbed["data"] == {
        "url": "https://h",
        "method": "GET",
        "status_code": 200,
    }


def test_a_message_url_is_reduced_even_without_a_scheme_marker_elsewhere() -> None:
    crumb = {"message": "fetched https://h/ics?token=SECRET#frag"}
    scrubbed = telemetry.scrub_sentry_breadcrumb(crumb, {})
    assert scrubbed is not None
    assert "SECRET" not in repr(scrubbed)
    assert "frag" not in repr(scrubbed)


def test_a_breadcrumb_that_cannot_be_scrubbed_is_dropped_not_raised() -> None:
    class Hostile(dict):
        def get(self, *_args: object, **_kwargs: object) -> object:
            raise RuntimeError("boom")

    assert telemetry.scrub_sentry_breadcrumb(Hostile(), {}) is None


def test_a_full_event_carries_no_breadcrumb_with_a_query() -> None:
    event = {
        "breadcrumbs": {
            "values": [
                {
                    "type": "http",
                    "data": {
                        "url": "https://h/ics?token=SECRET",
                        "http.query": "token=SECRET",
                    },
                }
            ]
        },
        "message": "ignored",
    }
    scrubbed = telemetry.scrub_sentry_event(event, {})
    assert scrubbed is not None
    assert "breadcrumbs" not in scrubbed
    assert "SECRET" not in repr(scrubbed)
