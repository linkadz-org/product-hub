import { useState } from 'react';
import { ArrowDownNarrowWide } from 'lucide-react';
import { t } from '@/i18n';
import { Button, Dialog } from '@/components/ui';
import type { RoadmapItem } from '@/types/dto';
import { rearrangeByEndDate } from '../timelineOrder';

/**
 * The timeline's **Sort by end date** button, and the confirmation in front of it.
 *
 * It asks first because this isn't a view setting: the order is stored on the
 * roadmap, so it replaces the one people dragged into place, for everyone.
 */
export function RearrangeByEndDate({
  allItems,
  charted,
  saving,
  onRearrange,
}: {
  /** The roadmap's whole items array, which is what gets written back. */
  allItems: RoadmapItem[];
  /** The items the timeline is showing; the only ones that move. */
  charted: RoadmapItem[];
  saving: boolean;
  onRearrange: (next: RoadmapItem[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const next = rearrangeByEndDate(allItems, charted);
  const inOrder = next === allItems;

  return (
    <>
      {/* The title sits on a wrapper: a disabled button takes no pointer events. */}
      <span title={inOrder ? t('roadmaps.sortEndDateInOrder') : undefined}>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={inOrder || saving}
          onClick={() => setOpen(true)}
        >
          <ArrowDownNarrowWide className="size-3.5" aria-hidden />
          {t('roadmaps.sortEndDate')}
        </Button>
      </span>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('roadmaps.sortEndDateTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={inOrder || saving}
              onClick={() => {
                setOpen(false);
                onRearrange(next);
              }}
            >
              {t('roadmaps.sortEndDateConfirm')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t('roadmaps.sortEndDateBody').replace('{count}', String(charted.length))}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">{t('roadmaps.sortEndDateShared')}</p>
      </Dialog>
    </>
  );
}
