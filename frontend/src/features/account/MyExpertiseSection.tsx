import { useState } from 'react';
import { toast } from 'sonner';
import { SaveButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { t } from '@/i18n';
import { personErrorMessage, useUpdateMyProfile } from '@/features/users/api';
import { isProfileValid, ProfileFields, type ProfileDraft } from '@/features/users/ProfileFields';
import type { UserDto } from '@/types/dto';

/** My Profile → what I cover. Edited in place, saved explicitly. */
export function MyExpertiseSection({ user }: { user: UserDto }) {
  const { updateUser } = useAuth();
  const save = useUpdateMyProfile();
  const [draft, setDraft] = useState<ProfileDraft>({
    expertise: user.expertise ?? [],
    profileNote: user.profileNote ?? '',
  });

  async function onSave() {
    try {
      // Merged, not replaced: `roleName` only comes from `/auth/me`.
      updateUser({ ...user, ...(await save.mutateAsync(draft)) });
    } catch (error) {
      toast.error(personErrorMessage(error, 'profile.saveFailed'));
      throw error; // SaveButton must not claim "Saved".
    }
  }

  return (
    <section className="rounded-xl border p-6">
      <h3 className="mb-4 text-sm font-semibold text-foreground">{t('profile.expertiseTitle')}</h3>
      <ProfileFields value={draft} onChange={setDraft} idPrefix="my-profile" />
      <div className="mt-4 flex justify-end">
        <SaveButton onSave={onSave} disabled={!isProfileValid(draft)}>
          {t('common.save')}
        </SaveButton>
      </div>
    </section>
  );
}
