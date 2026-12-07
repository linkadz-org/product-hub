import { useEffect, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, MoveHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@/i18n';
import { formatDate } from '@/lib/format';
import { AssigneeBadge } from '@/components/AssigneeBadge';
import { usePeekParam } from '@/components/filterParams';
import { GanttChart, GanttChip, firstEpoch, isEpoch, toEpoch, type GanttRow } from '@/components/GanttChart';
import { LabelChips } from '@/features/labels/LabelChips';
import { TeamChip, type TeamChipTeam } from '@/features/teams/TeamChip';
import { useTeamLabelsLookup, useTeamLookup, useTeamStatusesLookup } from '@/features/teams/api';
import { useAuth } from '@/lib/auth';
import { useUpdateIssue } from './api';
import {
  BUG_SEVERITY_COLOR,
  BUG_SEVERITY_LABEL,
  TeamIssueType,
  type BugSeverity,
  type TaskLabelConfig,
  type TeamStatusConfig,
} from '@/types/enums';
import type { IssueAssigneeDto } from '@/types/dto';
import { IssuePeekDrawer, type IssuePeek } from './IssuePeekDrawer';
import { useAncestors } from './issueTree';

/**
 * The subset of a task/bug a timeline row needs. Both `TaskDto` and `BugDto`
 * satisfy it structurally (bugs simply have no `dueDate`), so a board can pass
 * its rows straight in.
 */
export interface IssueTimelineItem {
  id: string;
  shortId?: string;
  title: string;
  status: string;
  teamId?: string;
  /** Parent issue id ('' / absent = top-level). Rows nest under their parent when
   *  it is on the same chart; a child whose parent isn't shown stays at the root. */
  parentId?: string;
  startDate?: string;
  endDate?: string;
  /** Task-only legacy alias of `endDate`; used as an end fallback when present. */
  dueDate?: string;
  /** Bug-only ('' on a task) — drawn as its own chip beside the status. */
  severity?: BugSeverity | '';
  /** Team label keys, resolved against the item's own team (see `labelsFor`). */
  labelKeys?: string[];
  /** Everyone on the issue, primary first. */
  assignees?: IssueAssigneeDto[];
}

interface IssueTimelineViewProps {
  items: IssueTimelineItem[];
  /** Picks the status-colour source and the detail route (`/tasks` vs `/bugs`). */
  issueType: TeamIssueType;
  isLoading?: boolean;
  /** Overrides the per-team status lookup, and skips its authenticated `/teams`
   *  fetch — for a caller (e.g. a public board) that already has its one team's
   *  statuses in hand. */
  statusesFor?: (teamId: string | undefined, issueType: TeamIssueType) => TeamStatusConfig[];
  /** The same escape hatch for the label chips — supply it and no `/teams` fetch
   *  happens for them either. */
  labelsFor?: (teamId: string | undefined) => TaskLabelConfig[];
  /** …and for the team chip. */
  teamFor?: (teamId: string | undefined) => TeamChipTeam | undefined;
  /** Overrides what a row opens (e.g. the public board's read-only dialog) instead
   *  of this view's own peek drawer, which needs an account. */
  onOpenItem?: (item: IssueTimelineItem) => void;
  /** Turns off drag-to-reschedule regardless of the viewer's role — for a surface
   *  that has no authenticated write path at all (the public share board, whose
   *  rows are read through a share token). */
  readOnly?: boolean;
}

/** The dates a drag wrote, in the ISO-day shape the API stores. */
type DateEdit = { startDate?: string; endDate?: string };

/** Epoch ms back to an ISO day. `toEpoch` reads `YYYY-MM-DD` as UTC midnight and a
 *  drag only ever adds whole days, so this round-trips exactly. */
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Does the stored issue already show what a drag wrote? Compared on the day, not
 *  the string: the API answers `endDate` as a full timestamp while a drag sends
 *  `YYYY-MM-DD`, so a raw `===` would never settle and the overlay would stick. */
function settled(item: IssueTimelineItem, edit: DateEdit): boolean {
  const same = (stored: number, written: string | undefined) =>
    !written || (isEpoch(stored) && isoDay(stored) === written);
  return (
    same(toEpoch(item.startDate), edit.startDate) &&
    // `endDate` first, then the legacy `dueDate` — the same fallback the bar uses,
    // so a task saved before the rename settles too.
    same(firstEpoch(item.endDate, item.dueDate), edit.endDate)
  );
}

/** The date that anchors a row's position — its start, else its end. */
function anchor(i: IssueTimelineItem): number {
  const s = toEpoch(i.startDate);
  return isEpoch(s) ? s : firstEpoch(i.endDate, i.dueDate);
}

/**
 * A schedule timeline for a team's issues (tasks or bugs): one row per issue,
 * drawn as a **bar** from its start to its end date, coloured by the issue's own
 * team status. An issue with only one of the two dates shows a **diamond** on
 * that date; an issue with neither is listed but not placed. A thin adapter over
 * the shared `<GanttChart>` — the same surface the roadmap timeline uses.
 *
 * Each row carries the **same chips the board card and the list row carry** —
 * ref, team, status, severity, labels, assignees — because a timeline you can't
 * identify a row in is just a picture of dates: you'd have to open every bar to
 * find whose it is, which team owns it, or whether it's blocked.
 *
 * Every placed row is **draggable** for anyone who can write: a bar moves the whole
 * window (or resizes from either edge), and a diamond moves the single date it
 * stands for. Rescheduling is the one edit a timeline is actually *for* — reading
 * dates off an axis and then opening each issue to change them is the trip this
 * view exists to save — and most rows here are diamonds, so leaving those fixed
 * made the view read-only in practice. The drag writes ISO days through the shared
 * `PATCH /issues/:id`, held on screen optimistically until the refetch agrees.
 *
 * Clicking a row **peeks** it in a drawer rather than navigating, for the reason
 * the roadmap timeline does: leaving the chart to read one issue and coming back
 * loses your place on the axis, and a timeline is about the rows *around* the one
 * you're reading. The drawer carries its own "open full page" link.
 */
export function IssueTimelineView({
  items: listed,
  issueType,
  isLoading,
  statusesFor: statusesForOverride,
  labelsFor: labelsForOverride,
  teamFor: teamForOverride,
  onOpenItem,
  readOnly,
}: IssueTimelineViewProps) {
  // Same hooks either way (rules of hooks) — `enabled` just skips their fetch
  // when the caller supplies its own lookup.
  const statusesForHook = useTeamStatusesLookup(!statusesForOverride);
  const labelsForHook = useTeamLabelsLookup(!labelsForOverride);
  const teamForHook = useTeamLookup(!teamForOverride);
  const statusesFor = statusesForOverride ?? statusesForHook;
  const labelsFor = labelsForOverride ?? labelsForHook;
  const teamFor = teamForOverride ?? teamForHook;
  // The open row lives in the URL (`?peek=ENG-12`), so the link to it is shareable.
  // A caller that opens rows itself (the public board) never reads it.
  const [peekRef, setPeekRef] = usePeekParam();
  const peek: IssuePeek | null =
    peekRef && !onOpenItem ? { id: peekRef, issueType, href: `/issues/${peekRef}` } : null;

  // A filtered list ("Assigned to me", a team, a search…) often holds a child but
  // not its parent, and a child with no parent on screen can only sit at the root —
  // which is exactly the flat list a hierarchy view exists to replace. So the
  // missing ancestors are fetched (all the way up) and shown as the roots the
  // children hang under. A public board has no account to fetch with; it stays flat.
  const ancestors = useAncestors(listed, !readOnly && !onOpenItem);
  const items = ancestors.length
    ? [...listed, ...ancestors.filter((a) => !listed.some((i) => i.id === a.id))]
    : listed;

  // Dragging a bar reschedules the issue, which is `issue.write` — the same
  // permission that edits it everywhere else, not the roadmap write.
  const { canEditDelivery: canWrite } = useAuth();
  const update = useUpdateIssue();
  const editable = !readOnly && canWrite;
  // Dates just dragged, laid over the fetched issue until the refetch agrees: the
  // PATCH isn't optimistic, so without this the bar (or diamond) would spring back
  // to where it started for the length of the round-trip.
  const [pending, setPending] = useState<Record<string, DateEdit>>({});
  useEffect(() => {
    setPending((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      let changed = false;
      for (const item of items) {
        if (next[item.id] && settled(item, next[item.id])) {
          delete next[item.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [items]);

  // Which parents are open. Collapsed by default: the chart opens as the top-level
  // plan, and you drill into whichever branch you're reading.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Dated first (soonest at the top), undated last — a stable, useful order. Over
  // the *dragged* dates, so a row doesn't jump position mid-save either.
  const charted = items.map((i) => (pending[i.id] ? { ...i, ...pending[i.id] } : i));
  const byId = new Map(charted.map((i) => [i.id, i]));
  const byAnchor = (a: IssueTimelineItem, b: IssueTimelineItem) => {
    const aa = anchor(a);
    const bb = anchor(b);
    if (isEpoch(aa) && isEpoch(bb)) return aa - bb;
    return isEpoch(aa) ? -1 : isEpoch(bb) ? 1 : 0;
  };

  // The hierarchy on this chart: a child nests under its parent only when that
  // parent is a *different* row here — filters can hide either end of the link.
  const childrenOf = new Map<string, IssueTimelineItem[]>();
  const roots: IssueTimelineItem[] = [];
  for (const i of charted) {
    if (i.parentId && i.parentId !== i.id && byId.has(i.parentId)) {
      childrenOf.set(i.parentId, [...(childrenOf.get(i.parentId) ?? []), i]);
    } else {
      roots.push(i);
    }
  }

  /** Write one or both dates, keeping the shape the drag put on screen. */
  const reschedule = (id: string, edit: DateEdit) => {
    setPending((p) => ({ ...p, [id]: edit }));
    update.mutate(
      { id, input: edit },
      {
        onError: (err) => {
          // Drop back to the stored dates and say why — an unexplained snap-back
          // just reads as a broken timeline.
          setPending(({ [id]: _dropped, ...rest }) => rest);
          toast.error(t('boards.timelineSaveFailed'), { description: err.message });
        },
      },
    );
  };

  // Name the team only on a board whose rows actually span teams — "All issues",
  // "Assigned to me", a roadmap's tasks. On a single team's board every chip
  // would say the same thing the page title already does, and the rail is narrow.
  const showTeam = new Set(items.map((i) => i.teamId).filter(Boolean)).size > 1;

  // One detail URL for both kinds — the ref names its own kind, so nothing here
  // branches on task vs bug to build a link.
  const open =
    onOpenItem ??
    ((issue: IssueTimelineItem) => setPeekRef(issue.shortId || issue.id));

  // Flatten the tree into the rows on screen: siblings in date order, a parent's
  // children right beneath it while it's open. `seen` keeps a corrupt parent loop
  // from spinning, and anything a loop stranded is surfaced as a root below.
  const ordered: { issue: IssueTimelineItem; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (issue: IssueTimelineItem, depth: number) => {
    if (seen.has(issue.id)) return;
    seen.add(issue.id);
    ordered.push({ issue, depth });
    if (expanded.has(issue.id)) {
      for (const c of [...(childrenOf.get(issue.id) ?? [])].sort(byAnchor)) walk(c, depth + 1);
    }
  };
  for (const r of [...roots].sort(byAnchor)) walk(r, 0);
  // A parent loop (A under B under A) has no root, so nothing above reaches it.
  // "Reachable" is judged over the whole tree, *ignoring* what's collapsed — a
  // closed branch's children are hidden on purpose, not stranded.
  const reachable = new Set<string>();
  const reach = (id: string) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const c of childrenOf.get(id) ?? []) reach(c.id);
  };
  roots.forEach((r) => reach(r.id));
  for (const i of charted) if (!reachable.has(i.id)) walk(i, 0);
  const anyParent = childrenOf.size > 0;
  const allParentIds = [...childrenOf.keys()];
  const allOpen = allParentIds.length > 0 && allParentIds.every((id) => expanded.has(id));

  const rows: GanttRow[] = ordered.map(({ issue, depth }) => {
    const kids = childrenOf.get(issue.id)?.length ?? 0;
    const start = toEpoch(issue.startDate);
    const end = firstEpoch(issue.endDate, issue.dueDate);
    const cfg = statusesFor(issue.teamId, issueType).find((c) => c.key === issue.status);
    const color = cfg?.color ?? 'hsl(var(--muted-foreground))';
    const statusLabel = cfg?.label ?? issue.status;

    const row: GanttRow = {
      id: issue.id,
      label: issue.title,
      dotColor: color,
      depth,
      // Once anything on the chart has children, every row gets the chevron slot
      // so leaves line up with their siblings.
      tree: anyParent
        ? {
            expanded: expanded.has(issue.id),
            onToggle: kids ? () => toggle(issue.id) : undefined,
            label: t(expanded.has(issue.id) ? 'boards.timelineCollapse' : 'boards.timelineExpand'),
          }
        : undefined,
      onClick: () => open(issue),
      // The row's identity, widest scope first: ref, team, state, labels, people.
      // Assignees only when there are any — an "Unassigned" pill on every row
      // would crowd out the labels in a rail this narrow, and an empty slot says
      // the same thing.
      meta: (
        <>
          {issue.shortId && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{issue.shortId}</span>
          )}
          {kids > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {t('boards.timelineSubCount').replace('{n}', String(kids))}
            </span>
          )}
          {showTeam && <TeamChip team={teamFor(issue.teamId)} />}
          <GanttChip color={color}>{statusLabel}</GanttChip>
          {issue.severity && (
            <GanttChip color={BUG_SEVERITY_COLOR[issue.severity]} title={t('bugs.severity')}>
              {BUG_SEVERITY_LABEL[issue.severity]}
            </GanttChip>
          )}
          <LabelChips keys={issue.labelKeys} labels={labelsFor(issue.teamId)} max={2} />
          {issue.assignees && issue.assignees.length > 0 && (
            <AssigneeBadge
              assignees={issue.assignees}
              unassignedLabel={t('tasks.unassigned')}
              className="max-w-[160px] py-0 text-[11px] font-medium"
            />
          )}
        </>
      ),
    };

    // Every dated shape is draggable, not just the two-date one: a bar moves (or
    // resizes from an edge) and a diamond moves the one date it stands for. The
    // diamond is the common case on these boards — most issues carry a due date
    // and nothing else — so leaving it fixed would make the timeline read-only
    // for exactly the rows people schedule most.
    if (isEpoch(start) && isEpoch(end)) {
      const range = `${formatDate(new Date(start))} – ${formatDate(new Date(end))}`;
      row.bar = { start, end, color, tooltip: `${issue.title} · ${range} · ${statusLabel}` };
      if (editable) {
        row.onBarChange = (n) =>
          reschedule(issue.id, { startDate: isoDay(n.start), endDate: isoDay(n.end) });
      }
    } else if (isEpoch(end)) {
      row.marker = { at: end, color, tooltip: `${issue.title} · ${formatDate(new Date(end))} · ${statusLabel}` };
      if (editable) row.onMarkerChange = (n) => reschedule(issue.id, { endDate: isoDay(n.at) });
    } else if (isEpoch(start)) {
      row.marker = { at: start, color, tooltip: `${issue.title} · ${formatDate(new Date(start))} · ${statusLabel}` };
      if (editable) row.onMarkerChange = (n) => reschedule(issue.id, { startDate: isoDay(n.at) });
    } else {
      row.emptyText = t('boards.timelineNoDates');
    }
    if (editable) {
      // A diamond pulled out from either side becomes a window — both dates.
      if (row.marker) {
        row.onBarChange = (n) =>
          reschedule(issue.id, { startDate: isoDay(n.start), endDate: isoDay(n.end) });
      }
      // Double-click the track → due date on that day. A start after it would
      // make an inverted window, so the start follows it back.
      row.onDayDoubleClick = (at) =>
        reschedule(
          issue.id,
          isEpoch(start) && at < start
            ? { startDate: isoDay(at), endDate: isoDay(at) }
            : { endDate: isoDay(at) },
        );
    }
    return row;
  });

  return (
    <>
      <GanttChart
        rows={rows}
        isLoading={isLoading}
        labelHeader={t('boards.timelineIssue')}
        empty={{ title: t('boards.timelineEmpty'), hint: t('boards.timelineEmptyHint') }}
        legend={
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-6 rounded-full bg-muted-foreground" aria-hidden />
              {t('boards.timelineLegendBar')}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rotate-45 rounded-[2px] bg-muted-foreground" aria-hidden />
              {t('boards.timelineLegendMarker')}
            </span>
            {/* Drag isn't discoverable on its own — say it, but only to someone
                who can actually move a date. */}
            {anyParent && (
              <button
                type="button"
                onClick={() => setExpanded(allOpen ? new Set() : new Set(allParentIds))}
                className="flex items-center gap-1.5 rounded px-1 text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {allOpen ? <ChevronsDownUp className="size-3.5" aria-hidden /> : <ChevronsUpDown className="size-3.5" aria-hidden />}
                {t(allOpen ? 'boards.timelineCollapseAll' : 'boards.timelineExpandAll')}
              </button>
            )}
            {editable && (
              <span className="flex items-center gap-1.5">
                <MoveHorizontal className="size-3.5" aria-hidden />
                {t('boards.timelineDragHint')}
              </span>
            )}
          </>
        }
      />
      {/* Never opened when the caller passed `onOpenItem` — a public board has no
          account to fetch a detail with, and opens its own dialog instead. */}
      <IssuePeekDrawer peek={peek} onClose={() => setPeekRef(null)} />
    </>
  );
}

