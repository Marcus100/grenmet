"""Contact change history, grouped under the organisation's history subject.

Readable by that organisation's admins and owners (the ``platform_organisation``
read check). Email, hash, variant hash, name and phone are personal data and never copied. The account link
(``user_id``) is excluded too: it is the one Barrels identity every business would
see (ADR-0058); link and unlink write value-free markers instead. ``former_user_id``,
the handle a deleted account leaves (#2007), is excluded for the same reason.
"""

from src.audit import registry

from .models import Contact, ContactConsent

SUBJECT = "platform_organisation"


def register() -> None:
    registry.track(
        Contact,
        record_type="contact",
        entity_type=SUBJECT,
        entity_id_attr="organisation_id",
        exclude=(
            "email",
            "email_hash",
            "email_variant_hash",
            "name",
            "phone",
            "user_id",
            # The deleted account's id (#2007): the same identifier, so the same
            # rule. In history it would let two businesses link one person.
            "former_user_id",
            # The keyed hash of that same account (#2235): kept out of history for the
            # same reason, so no copy of the link reaches the audit trail.
            "erased_account_hash",
            # Same identifier, recorded at an email-change unlink (#2297).
            "last_account_hash",
        ),
        label="Contact",
    )
    registry.track(
        ContactConsent,
        record_type="contact_consent",
        entity_type=SUBJECT,
        entity_id_attr="organisation_id",
        label="Contact consent",
    )
