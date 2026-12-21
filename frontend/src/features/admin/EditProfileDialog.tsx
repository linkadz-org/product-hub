import { useEffect, useState } from 'react';
import { Button, Dialog } from '@/components/ui';
import { t } from '@/i18n';
import { useUpdateUserProfile } from '@/features/users/api';
import { isProfileValid, ProfileFields, type ProfileDraft } from '@/features/users/ProfileFields';
import type { UserDto } from '@/types/dto';

/** Somebody who manages people edits what another person covers. */
export function EditProfileDialog({ user, onClose }: { user: UserDto | null; onClose: () => void }) {
  const save = useUpdateUserProfile();
  const [draft, setDraft] = useState<ProfileDraft>({ expertise: [], profileNote: '' });
  // Kept so the heading doesn't lose the name during the close animation.
  const [shownName, setShownName] = useState('');

  useEffect(() => {
    if (!user) return;
    setShownName(user.name);
    setDraft({ expertise: user.expertise ?? [], profileNote: user.profileNote ?? '' });
  }, [user]);

  function submit() {
    if (user) save.mutate({ id: user.id, input: draft }, { onSuccess: onClose });
  }

  return (
    <Dialog
      open={!!user}
      onClose={onClose}
      title={t('people.editProfileTitle').replace('{name}', shownName)}
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" onClick={submit} loading={save.isPending} disabled={!isProfileValid(draft)}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <ProfileFields value={draft} onChange={setDraft} idPrefix="edit-profile" />
    </Dialog>
  );
}
