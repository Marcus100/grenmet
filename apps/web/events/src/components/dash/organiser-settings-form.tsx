"use client";

import { Button } from "@barrelsgd/ui/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@barrelsgd/ui/components/ui/field";
import { Input } from "@barrelsgd/ui/components/ui/input";
import { Textarea } from "@barrelsgd/ui/components/ui/textarea";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMemberAction } from "@/components/community/use-member-action";
import { saveOrganiserProfile } from "@/data/actions";
import type { OrganiserLinks } from "@/domain/types";

interface LinkField {
  readonly description: string;
  readonly key: keyof OrganiserLinks;
  readonly label: string;
  readonly placeholder: string;
  readonly type: "email" | "tel" | "text" | "url";
}

/** The public links, in the order the public page shows them. */
const LINK_FIELDS: readonly LinkField[] = [
  {
    key: "website",
    label: "Website",
    type: "url",
    placeholder: "https://example.gd",
    description: "Your own site. It must start with https://.",
  },
  {
    key: "email",
    label: "Public email",
    type: "email",
    placeholder: "hello@example.gd",
    description: "Shown on your page and in ticket emails.",
  },
  {
    key: "phone",
    label: "Public phone",
    type: "tel",
    placeholder: "+1 473 440 1234",
    description:
      "With the country code. Shown on your page and in ticket emails.",
  },
  {
    key: "whatsapp",
    label: "WhatsApp",
    type: "tel",
    placeholder: "+1 473 440 1234",
    description: "The number with its country code.",
  },
  {
    key: "instagram",
    label: "Instagram",
    type: "text",
    placeholder: "@yourname",
    description: "Your handle or your https://instagram.com address.",
  },
  {
    key: "facebook",
    label: "Facebook",
    type: "text",
    placeholder: "yourpage",
    description: "Your page name or your https://facebook.com address.",
  },
  {
    key: "tiktok",
    label: "TikTok",
    type: "text",
    placeholder: "@yourname",
    description: "Your handle or your https://tiktok.com/@ address.",
  },
];

const NO_LINKS: OrganiserLinks = {
  website: null,
  email: null,
  phone: null,
  whatsapp: null,
  instagram: null,
  facebook: null,
  tiktok: null,
};

/**
 * The organiser's public profile: name, bio and the links buyers use to reach
 * them. Blank links are cleared. The API checks and tidies each link (an
 * https website, a phone with its country code, handles), so the saved form is
 * what the public page shows. Only an approved organiser can edit it.
 */
export function OrganiserSettingsForm({
  bio,
  canEdit,
  links,
  name,
  organiserSlug,
}: {
  bio: string;
  canEdit: boolean;
  links: OrganiserLinks | null | undefined;
  name: string;
  /** The organiser this form shows; the save is refused if another is chosen since. */
  organiserSlug: string;
}) {
  const router = useRouter();
  const { error, pending, perform } = useMemberAction();
  const [saved, setSaved] = useState(false);
  const current = links ?? NO_LINKS;

  return (
    <form
      aria-labelledby="profile-heading"
      className="border-border bg-card space-y-6 rounded-2xl border p-4 sm:p-6"
      onChange={() => setSaved(false)}
      onSubmit={async (event) => {
        event.preventDefault();
        setSaved(false);
        const data = new FormData(event.currentTarget);
        const text = (key: string) => {
          const value = data.get(key);
          return typeof value === "string" ? value.trim() : "";
        };
        const result = await perform(() =>
          saveOrganiserProfile(text("organiser"), {
            name: text("name"),
            bio: text("bio"),
            website_url: text("website"),
            public_email: text("email"),
            public_phone: text("phone"),
            whatsapp: text("whatsapp"),
            instagram: text("instagram"),
            facebook: text("facebook"),
            tiktok: text("tiktok"),
          })
        );
        if (result.ok) {
          setSaved(true);
          router.refresh();
        }
      }}
    >
      <h2 className="text-body-base font-semibold" id="profile-heading">
        Public profile
      </h2>
      <input name="organiser" type="hidden" value={organiserSlug} />
      <fieldset className="space-y-6" disabled={!canEdit || pending}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="settings-name">Organiser name</FieldLabel>
            <Input
              defaultValue={name}
              id="settings-name"
              maxLength={80}
              minLength={2}
              name="name"
              required
            />
            <FieldDescription>
              The name on your events. Renaming it does not rename your Barrels
              organisation.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="settings-bio">About</FieldLabel>
            <Textarea
              defaultValue={bio}
              id="settings-bio"
              maxLength={500}
              name="bio"
              rows={4}
            />
          </Field>
        </FieldGroup>

        <FieldSet>
          <FieldLegend>Links</FieldLegend>
          <FieldDescription>
            All optional. They show as icons on your public page. Leave one
            blank to remove it.
          </FieldDescription>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {LINK_FIELDS.map((field) => (
              <Field key={field.key}>
                <FieldLabel htmlFor={`settings-${field.key}`}>
                  {field.label}
                </FieldLabel>
                <Input
                  autoComplete="off"
                  defaultValue={current[field.key] ?? ""}
                  id={`settings-${field.key}`}
                  name={field.key}
                  placeholder={field.placeholder}
                  type={field.type}
                />
                <FieldDescription>{field.description}</FieldDescription>
              </Field>
            ))}
          </FieldGroup>
        </FieldSet>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!canEdit || pending} size="lg" type="submit">
          {pending ? "Saving…" : "Save profile"}
        </Button>
        {saved ? (
          <p className="text-body text-muted-foreground" role="status">
            Profile saved.
          </p>
        ) : null}
      </div>
      {error ? (
        <p className="text-body text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
