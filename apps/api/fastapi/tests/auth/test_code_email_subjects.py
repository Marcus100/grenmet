"""Every email that carries a code starts its subject with the code (#3087).

Phones and Gmail then offer "Copy code" without opening the mail.
"""

from src.auth import email_change
from src.bookings import emails as booking_emails

CODE = "482913"


def test_email_change_subject_starts_with_the_code():
    assert email_change.code_subject(CODE).startswith(f"{CODE} ")


def test_booking_code_subject_starts_with_the_code():
    card = booking_emails.verification_code(
        business="Babydoll Beauty Bar", code=CODE, minutes=10
    )
    assert card.subject.startswith(f"{CODE} ")
    assert "Babydoll Beauty Bar" in card.subject
