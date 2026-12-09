"""Sign-in, enrolment and booking code emails start its subject with the code (#3087).

Phones and Gmail then offer "Copy code" without opening the mail.
"""

from src.auth import email_change
from src.bookings import emails as booking_emails

CODE = "482913"


def test_email_change_subject_stays_generic():
    # It can move a passwordless account to a new mailbox: no code in the subject.
    assert email_change.CODE_SUBJECT == "Your email change code"
    assert not any(ch.isdigit() for ch in email_change.CODE_SUBJECT)


def test_booking_code_subject_starts_with_the_code():
    card = booking_emails.verification_code(
        business="Babydoll Beauty Bar", code=CODE, minutes=10
    )
    assert card.subject.startswith(f"{CODE} ")
    assert "Babydoll Beauty Bar" in card.subject
