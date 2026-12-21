import { Field, TagInput, Textarea } from '@/components/ui';
import { t } from '@/i18n';

/** Mirrors the backend's limits (`update-user-profile.dto.ts`). */
const MAX_EXPERTISE = 20;
const MAX_EXPERTISE_LENGTH = 60;
const MAX_NOTE_LENGTH = 1000;

export interface ProfileDraft {
  expertise: string[];
  profileNote: string;
}

export const isProfileValid = ({ expertise }: ProfileDraft) =>
  expertise.every((area) => area.length <= MAX_EXPERTISE_LENGTH);

/** The areas a person covers and a note on their strengths — the same two
 *  fields whether you edit your own profile or an admin edits somebody's. */
export function ProfileFields({
  value,
  onChange,
  idPrefix,
}: {
  value: ProfileDraft;
  onChange: (value: ProfileDraft) => void;
  /** Keeps labels tied to the right inputs if both editors are ever mounted. */
  idPrefix: string;
}) {
  const valid = isProfileValid(value);
  return (
    <>
      <Field
        label={t('profile.expertise')}
        htmlFor={`${idPrefix}-expertise`}
        error={valid ? undefined : t('profile.expertiseTooLong')}
      >
        <TagInput
          id={`${idPrefix}-expertise`}
          value={value.expertise}
          onChange={(expertise) => onChange({ ...value, expertise })}
          maxTags={MAX_EXPERTISE}
          placeholder={t('profile.expertisePlaceholder')}
          aria-invalid={!valid}
        />
      </Field>
      <Field label={t('profile.note')} htmlFor={`${idPrefix}-note`}>
        <Textarea
          id={`${idPrefix}-note`}
          value={value.profileNote}
          maxLength={MAX_NOTE_LENGTH}
          onChange={(e) => onChange({ ...value, profileNote: e.target.value })}
          placeholder={t('profile.notePlaceholder')}
        />
      </Field>
      <p className="mt-3 text-xs text-muted-foreground">{t('profile.expertiseHint')}</p>
    </>
  );
}
