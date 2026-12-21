import { useEffect, useState, type ReactNode } from 'react';
import { MoveHorizontal, PauseCircle, Target } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@/i18n';
import { formatDate } from '@/lib/format';
import { AssigneeBadge } from '@/components/AssigneeBadge';
import {
  GanttChart,
  GanttChip,
  GANTT_DAY,
  firstEpoch,
  isEpoch,
  toEpoch,
  type GanttRow,
} from '@/components/GanttChart';
import { LabelChips } from '@/features/labels/LabelChips';
import { CycleIcon } from '@/features/cycles/CycleIcon';
import { TeamChip, type TeamChipTeam } from '@/features/teams/TeamChip';
import { useTasks } from '@/features/tasks/api';
import { useIssues, useUpdateIssue } from '@/features/issues/api';
import { Checkbox } from '@/components/ui';
import { useTeamLabelsLookup, useTeamLookup, useTeamStatusesLookup } from '@/features/teams/api';
import { doneKeyOf } from '@/features/my-team/workload';
import { useAuth } from '@/lib/auth';
import {
  CycleStatus,
  IssueKind,
  Permission,
  ROADMAP_ITEM_STATUS_COLOR,
  ROADMAP_ITEM_STATUS_LABEL,
  RoadmapItemStatus,
  TeamIssueType,
  type TaskLabelConfig,
} from '@/types/enums';
import type { RoadmapColumn, RoadmapItem, TaskDto } from '@/types/dto';
import { useReplaceRoadmapItems } from '../api';
import {
  sprintChipLabel,
  useRoadmapSprints,
  type RoadmapSprint,
  type SprintScope,
} from '../useRoadmapSprints';
import { IssuePeekDrawer, type IssuePeek } from '@/features/issues/IssuePeekDrawer';
import { RearrangeByEndDate } from './RearrangeByEndDate';
import { RoadmapItemPeekDrawer, type RoadmapItemPeek } from './RoadmapItemPeekDrawer';
import { usePeekParam } from '@/components/filterParams';

/** The window a bar was dragged to, in the ISO day shape the API stores. The same
 *  two fields on a task and on a backlog item, so one drag handler shape serves both. */
export interface DateWindow {
  startDate: string;
  endDate: string;
}

/** Epoch ms back to an ISO day. `toEpoch` reads `YYYY-MM-DD` as UTC midnight and
 *  a drag only ever adds whole days, so this round-trips exactly. Exported for
 *  the calendar, which speaks ISO days rather than stamps. */
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The "Bugs" toolbar box — on unless this browser has cleared it. */
const SHOW_BUGS_KEY = 'roadmap.gantt.showBugs';
function readShowBugs(): boolean {
  try {
    return localStorage.getItem(SHOW_BUGS_KEY) !== '0';
  } catch {
    return true;
  }
}
function writeShowBugs(on: boolean) {
  try {
    localStorage.setItem(SHOW_BUGS_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** A linked task's window. `endDate` is the truth; `dueDate` is its legacy
 *  server-synced mirror, kept as a fallback for rows saved before the rename. */
const taskStart = (tk: TaskDto) => toEpoch(tk.startDate);
const taskEnd = (tk: TaskDto) => firstEpoch(tk.endDate, tk.dueDate);

/** The date a task sits at — its start, else its end. */
function taskAnchor(tk: TaskDto) {
  const s = taskStart(tk);
  return isEpoch(s) ? s : taskEnd(tk);
}

/** Dated tasks first (soonest at top), undated last. */
function byDate(a: TaskDto, b: TaskDto) {
  const da = taskAnchor(a);
  const db = taskAnchor(b);
  if (isEpoch(da) && isEpoch(db)) return da - db;
  return isEpoch(da) ? -1 : isEpoch(db) ? 1 : 0;
}

/**
 * **When an item runs** — its own window when somebody set one, else derived.
 *
 * Exported because the calendar draws the same items and the two must not
 * disagree about where an item sits: a bar that starts on the 3rd in the Gantt
 * and on the 5th in the calendar is a bug you only notice by switching views.
 *
 * The chain: its `startDate` › `startedAt` › `createdAt` for the start; its own
 * `endDate` › `completedAt` › the latest linked task's end › +2 weeks for the
 * end. A window set by hand (or dragged) is intent, not a guess, so it wins.
 */
export function itemWindow(item: RoadmapItem, tasks: TaskDto[]): { start: number; end: number } {
  let start = firstEpoch(item.startDate, item.startedAt, item.createdAt);
  if (!isEpoch(start)) start = Date.now();
  const ends = tasks.map(taskEnd).filter(isEpoch);
  let end = firstEpoch(item.endDate, item.completedAt);
  if (!isEpoch(end)) end = ends.length ? Math.max(...ends) : start + 14 * GANTT_DAY;
  if (end < start) end = start + GANTT_DAY; // guard odd data (e.g. an end before the start)
  return { start, end };
}

/**
 * **Which items a timeline charts**: the "Now" column only, unless the board has
 * already been narrowed (a sprint scope, grouping by sprint, or any pick in the
 * Filter menu) — the reader has then said what they want to see, and half of it
 * routinely sits in Next.
 *
 * Shared with the calendar for the same reason as {@link itemWindow}: switching
 * the view must not silently change which items you are looking at.
 */
export function chartedItems(
  items: RoadmapItem[],
  columns: RoadmapColumn[],
  narrowed: boolean,
): RoadmapItem[] {
  if (narrowed) return items;
  const nowCol = columns.find((c) => c.key === 'now') ?? columns[0];
  return nowCol ? items.filter((i) => i.phase === nowCol.key) : [];
}

/** Has the reader already narrowed the board? See {@link chartedItems}. */
export const isNarrowed = (by: {
  groupBySprint?: boolean;
  filtered?: boolean;
  scope?: SprintScope;
}): boolean => !!by.groupBySprint || !!by.filtered || (!!by.scope && by.scope.kind !== 'all');

/**
 * A backlog item's bar colour: **its status** — Idea, Planned, In progress,
 * Done — from the one table the chips, the board badges and the agenda already
 * read (`ROADMAP_ITEM_STATUS_COLOR`). One item is the same colour in the Gantt,
 * in the calendar and on its card, and the colour *says* something: a month of
 * green is a month that landed.
 *
 * **Not the column colour**, which is what both views used before: they narrow
 * to a single column ("Now") by default, so every bar came out the same purple
 * and carried no information at all.
 *
 * **Not a per-item hash either**, which is what replaced it: 12 colours drawn
 * from `TEAM_COLORS` did tell one run from another, but no bar meant anything on
 * its own — you could not read "what's still just an idea?" off the month
 * without opening things. Telling runs apart is what the *label* and the lane
 * packing are for; colour is worth more spent on state.
 *
 * **On hold is the exception: grey, not its amber chip colour.** A parked item
 * is still charted so nobody forgets it exists, but a coloured bar claims the
 * slot is being worked — grey says "listed, not live".
 */
export function itemColor(item: RoadmapItem): string {
  if (isOnHold(item)) return 'hsl(var(--muted-foreground))';
  return ROADMAP_ITEM_STATUS_COLOR[item.status] ?? 'hsl(var(--muted-foreground))';
}

/** Paused on purpose — charted greyed out, below everything live. */
export const isOnHold = (item: RoadmapItem) => item.status === RoadmapItemStatus.ON_HOLD;

interface RoadmapGanttProps {
  /** All roadmap items — filtered to the "Now" column here unless a sprint scope
   *  has already narrowed them (see {@link RoadmapGanttProps.scope}). */
  items: RoadmapItem[];
  columns: RoadmapColumn[];
  onOpenItem: (id: string) => void;
  /**
   * The roadmap's sprints, drawn as **named bands on the axis** — the answer to
   * "which sprint is this bar in?" without reading a single date. Omit (public
   * view) and the axis is the plain date ruler it has always been.
   */
  sprints?: RoadmapSprint[];
  /** The scope in effect. Its sprint is the highlighted band, and a scoped
   *  timeline charts **every** column rather than just "Now": the filter has
   *  already picked the committed work, and half of it routinely sits in Next. */
  scope?: SprintScope;
  /** Stack rows under a section header per sprint instead of one flat list — the
   *  "what did that sprint build?" reading of the same data. */
  groupBySprint?: boolean;
  /** The board's Filter menu has narrowed `items`. Same effect as a scope: the
   *  reader has picked what they want to see, so the timeline stops picking for
   *  them and charts every column. Without this, filtering to Phase = Later
   *  charted nothing at all and looked broken. */
  filtered?: boolean;
  /** An item's sprints (derived from its tasks) — for its chip and its group. */
  sprintsForItem?: (itemId: string) => RoadmapSprint[];
  /** A task's sprint — for its chip, and for splitting an item that spans two. */
  sprintForTask?: (task: TaskDto) => RoadmapSprint | undefined;
  /** Is this task finished on its own team's board? Only used for a sprint
   *  group's "N items · 6/9 tasks done" header. */
  taskDone?: (task: TaskDto) => boolean;
  /**
   * Tasks linked to each item, keyed by `roadmapItemId`. Omit (public views) to
   * render item bars only — no child markers, no authenticated task fetch.
   */
  tasksByItem?: Map<string, TaskDto[]>;
  /**
   * Is this linked issue a **bug** rather than a task? `tasksByItem` may carry the
   * bugs linked to an item too (the authenticated view's "Bugs" toggle). A bug is
   * charted like a task — same bar, same diamond — but listed after the item's
   * tasks with a "Bug" tag, and kept out of everything that measures the *plan*:
   * the item's derived end, its "N tasks" count and a sprint group's done count.
   * A bug blocks an item; it isn't the work that delivers it.
   */
  isBug?: (task: TaskDto) => boolean;
  /** Marker colour + label for a linked task; only consulted when `tasksByItem` has rows. */
  taskStatus?: (task: TaskDto) => { color: string; label: string };
  /** The task's team labels, for its chips. Injected like `taskStatus` so the
   *  public view renders no label chips instead of firing an authed `/teams`. */
  taskLabels?: (task: TaskDto) => TaskLabelConfig[];
  /** The task's owning team, for its chip — a backlog item's tasks routinely span
   *  Design / Frontend / Backend, and the bar alone doesn't say which. Injected
   *  for the same reason as `taskLabels`. */
  taskTeam?: (task: TaskDto) => TeamChipTeam | undefined;
  /** A linked task's detail link; omit → the row isn't a link (public). */
  taskHref?: (task: TaskDto) => string | undefined;
  /** Peek a linked task in place (a drawer) instead of following `taskHref`.
   *  Takes precedence over it — the drawer carries its own "open full page" link. */
  onOpenTask?: (task: TaskDto) => void;
  /**
   * Makes a linked task's bar **draggable** (moves the whole window) and
   * **resizable** (drag an edge to change just that date). Omit — public view,
   * or no write access — and the task rows are read-only.
   */
  onTaskDatesChange?: (task: TaskDto, next: Partial<DateWindow>) => void;
  /**
   * The same for a backlog item's own bar. An item stores its own start/end pair,
   * so dragging writes them straight back; an item that has never been scheduled
   * by hand still shows the derived bar until it is dragged, and dragging is what
   * commits that window. Omit for the public view.
   */
  onItemDatesChange?: (item: RoadmapItem, next: DateWindow) => void;
  /** Controls pinned to the right of the legend row — the board's Gantt ↔
   *  Calendar toggle. See {@link GanttChartProps.toolbar}. */
  toolbar?: ReactNode;
  isLoading?: boolean;
}

/**
 * The presentational roadmap timeline: the "Now" column's items as bars, each
 * optionally grouped with the tasks linked to it (`roadmapItemId`). A thin adapter
 * that derives rows and hands them to the shared `<GanttChart>` — data (linked
 * tasks, their statuses) is injected so the same view serves the authenticated
 * board (with task markers) and the public share page (bars only).
 *
 * Bars are drawn from whatever dates exist:
 *   • item bar — from its start (startDate › startedAt › createdAt) to its own
 *     `endDate` when it has one, else derived: its completedAt, else the latest
 *     linked task's end date, else +2 weeks. Filled to `progress`.
 *   • task — a solid bar across its own start → end, exactly like the issue
 *     timeline draws it. A task with only one of the two dates falls back to a
 *     diamond on that date; one with neither is listed but not placed.
 *
 * Colours are reused, not invented: the item bar takes its **roadmap status**
 * colour (the same table its status chip reads), task bars/markers take their
 * team-status colour.
 */
export function RoadmapGantt({
  items,
  columns,
  onOpenItem,
  sprints,
  scope,
  groupBySprint,
  filtered,
  sprintsForItem,
  sprintForTask,
  taskDone,
  tasksByItem,
  isBug,
  taskStatus,
  taskLabels,
  taskTeam,
  taskHref,
  onOpenTask,
  onTaskDatesChange,
  onItemDatesChange,
  toolbar,
  isLoading,
}: RoadmapGanttProps) {
  const shown = chartedItems(items, columns, isNarrowed({ groupBySprint, filtered, scope }));
  const bug = (tk: TaskDto) => !!isBug?.(tk);
  /** Tasks by date, then bugs by date — the plan reads first, what's blocking it after. */
  const tasksOf = (item: RoadmapItem) => {
    const all = (tasksByItem?.get(item.id) ?? []).slice().sort(byDate);
    return [...all.filter((tk) => !bug(tk)), ...all.filter(bug)];
  };

  /** One item and its tasks, as rows. `keyPrefix` keeps ids unique when grouping
   *  puts the same item under two sprints. */
  function itemRows(item: RoadmapItem, tasks: TaskDto[], keyPrefix: string): GanttRow[] {
    const out: GanttRow[] = [];
    const planned = tasks.filter((tk) => !bug(tk));
    const bugCount = tasks.length - planned.length;
    // Tasks only: the calendar derives the same window from tasks alone, and the
    // two views must not disagree about where an item sits.
    const { start, end } = itemWindow(item, planned);
    // A parked item greys out along with every task under it — a bright task bar
    // beneath a grey item would still read as live work.
    const muted = isOnHold(item);

    const itemSprints = sprintsForItem?.(item.id) ?? [];
    const itemRow: GanttRow = {
      id: `${keyPrefix}${item.id}`,
      label: item.title || t('roadmaps.untitled'),
      sublabel: `${item.progress}% · ${
        planned.length
          ? t('roadmaps.ganttTasks').replace('{count}', String(planned.length))
          : t('roadmaps.ganttNoTasks')
      }${bugCount ? ` · ${t('roadmaps.ganttBugs').replace('{count}', String(bugCount))}` : ''}`,
      // The card's chips, minus the ones a timeline already answers: no age (the
      // axis shows it) and no difficulty (a planning axis, not a schedule one).
      // RICE and the linked OKR stay — they're *why* this item is in "Now".
      meta: (
        <>
          {item.shortId && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.shortId}</span>
          )}
          {/* Its sprints, from its tasks. Redundant with the bands when the item
              sits in one sprint — and exactly what you need when it spans two,
              where the bar crosses a boundary and the span is the whole story.
              Suppressed inside a group, whose header already says which sprint. */}
          {!groupBySprint && itemSprints.length > 0 && (
            <GanttChip title={itemSprints.map((s) => s.label).join(' · ')}>
              {sprintChipLabel(itemSprints)}
            </GanttChip>
          )}
          <GanttChip color={ROADMAP_ITEM_STATUS_COLOR[item.status]}>
            {ROADMAP_ITEM_STATUS_LABEL[item.status]}
          </GanttChip>
          <GanttChip title="RICE score">
            <span className="font-mono">{item.rice}</span>
          </GanttChip>
          {item.okrLabel && (
            <GanttChip
              title={item.okrLabel}
              icon={<Target className="size-3 shrink-0 text-primary" aria-hidden />}
            >
              {item.okrLabel}
            </GanttChip>
          )}
          {item.assignees.length > 0 && (
            <AssigneeBadge
              assignees={item.assignees}
              unassignedLabel={t('tasks.unassigned')}
              className="max-w-[160px] py-0 text-[11px] font-medium"
            />
          )}
        </>
      ),
      onClick: () => onOpenItem(item.id),
      bar: { start, end, color: itemColor(item), progress: item.progress },
      muted,
    };
    // Dragging an item's bar commits the window it's showing — including a derived
    // one, which is the point: the derived bar is the proposal, the drag accepts it.
    if (onItemDatesChange) {
      itemRow.onBarChange = (n) =>
        onItemDatesChange(item, { startDate: isoDay(n.start), endDate: isoDay(n.end) });
      // Double-click → the item ends that day (its start follows if it was later).
      itemRow.onDayDoubleClick = (at) =>
        onItemDatesChange(item, { startDate: isoDay(Math.min(start, at)), endDate: isoDay(at) });
    }
    out.push(itemRow);

    for (const tk of tasks) {
      const st = taskStatus?.(tk) ?? { color: 'hsl(var(--muted-foreground))', label: tk.status };
      const s = taskStart(tk);
      const e = taskEnd(tk);
      const tkSprint = sprintForTask?.(tk);
      const row: GanttRow = {
        id: `${keyPrefix}${item.id}:${tk.id}`,
        depth: 1,
        muted,
        dotColor: st.color,
        label: tk.title,
        // Same chips a task carries on the issue timeline, so a linked task reads
        // the same wherever it's charted.
        meta: (
          <>
            {/* The same "Bug" tag the issue picker uses — the row is otherwise
                drawn exactly like a task's. */}
            {bug(tk) && (
              <span className="shrink-0 rounded border border-border bg-muted/50 px-1 py-px text-[10px] font-medium uppercase leading-none tracking-wide text-muted-foreground">
                {t('relations.kindBug')}
              </span>
            )}
            {tk.shortId && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{tk.shortId}</span>
            )}
            {/* Always named here, even when today's tasks happen to share a team:
                a roadmap isn't a team's board, so "which space is doing this" is
                never implied by the page around it. */}
            <TeamChip team={taskTeam?.(tk)} />
            <GanttChip color={st.color}>{st.label}</GanttChip>
            {/* The commitment itself: a task *is* in one sprint (unlike its item,
                which only inherits them). Inside a group that's a given, so the
                chip only appears in the flat reading. */}
            {!groupBySprint && tkSprint && <GanttChip title={tkSprint.label}>{tkSprint.name}</GanttChip>}
            <LabelChips keys={tk.labelKeys} labels={taskLabels?.(tk)} max={2} />
            {tk.assignees.length > 0 && (
              <AssigneeBadge
                assignees={tk.assignees}
                unassignedLabel={t('tasks.unassigned')}
                className="max-w-[160px] py-0 text-[11px] font-medium"
              />
            )}
          </>
        ),
        // A peek drawer when one is offered (it carries its own full-page link),
        // else a plain link to the detail — the public view's only option.
        ...(onOpenTask ? { onClick: () => onOpenTask(tk) } : { href: taskHref?.(tk) }),
      };
      if (isEpoch(s) && isEpoch(e)) {
        // No `progress`: a task bar is a schedule, not a fill level — the same
        // solid block the issue timeline draws for the same two dates.
        const range = `${formatDate(new Date(s))} – ${formatDate(new Date(e))}`;
        row.bar = { start: s, end: e, color: st.color, tooltip: `${tk.title} · ${range} · ${st.label}` };
      } else if (isEpoch(e)) {
        const when = t('roadmaps.ganttDue').replace('{date}', formatDate(new Date(e)));
        row.marker = { at: e, color: st.color, tooltip: `${tk.title} · ${when} · ${st.label}` };
        if (onTaskDatesChange) row.onMarkerChange = (n) => onTaskDatesChange(tk, { endDate: isoDay(n.at) });
      } else if (isEpoch(s)) {
        const when = t('roadmaps.ganttStarts').replace('{date}', formatDate(new Date(s)));
        row.marker = { at: s, color: st.color, tooltip: `${tk.title} · ${when} · ${st.label}` };
        if (onTaskDatesChange) row.onMarkerChange = (n) => onTaskDatesChange(tk, { startDate: isoDay(n.at) });
      } else {
        row.emptyText = t('roadmaps.ganttNoDates');
      }
      if (onTaskDatesChange) {
        // A bar moves/resizes; a diamond pulled out from either side becomes one.
        if (row.bar || row.marker) {
          row.onBarChange = (n) =>
            onTaskDatesChange(tk, { startDate: isoDay(n.start), endDate: isoDay(n.end) });
        }
        // Double-click the track → due date on that day; a start after it follows
        // it back rather than leaving the window inverted.
        row.onDayDoubleClick = (at) =>
          onTaskDatesChange(
            tk,
            isEpoch(s) && at < s ? { startDate: isoDay(at), endDate: isoDay(at) } : { endDate: isoDay(at) },
          );
      }
      out.push(row);
    }
    return out;
  }

  /** A sprint's section header: what it is, when it ran, and what it holds. */
  function groupHeader(name: string, range: string, groupItems: RoadmapItem[], linked: TaskDto[]) {
    // "6/9 tasks done" counts tasks — a sprint's bugs aren't part of its plan.
    const groupTasks = linked.filter((tk) => !bug(tk));
    const done = taskDone ? groupTasks.filter(taskDone).length : 0;
    return (
      <>
        <CycleIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="whitespace-nowrap text-sm font-semibold text-foreground">{name}</span>
        {range && <span className="whitespace-nowrap text-xs text-muted-foreground">{range}</span>}
        <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {taskDone
            ? t('sprints.groupSummary')
                .replace('{items}', String(groupItems.length))
                .replace('{done}', String(done))
                .replace('{tasks}', String(groupTasks.length))
            : `${groupItems.length} · ${groupTasks.length}`}
        </span>
      </>
    );
  }

  // On-hold items leave the live reading entirely — out of the sprint groups and
  // the flat list — and come back as one greyed "On hold" section at the very
  // bottom. Still on the chart (parked work you can't see is work you forget),
  // just never mixed in with what is actually moving.
  const held = shown.filter(isOnHold);
  const live = shown.filter((i) => !isOnHold(i));

  const rows: GanttRow[] = [];
  if (groupBySprint) {
    // Newest sprint first — the one you're in leads, and scrolling down walks back
    // through what shipped. Each sprint shows only the tasks **committed to it**,
    // so an item spanning two sprints appears under both, each time with just that
    // sprint's slice of the work. That split is the whole answer to "what did that
    // sprint build?" — one row per item would blur the two together.
    for (const sprint of sprints ?? []) {
      const groupItems = live.filter((i) =>
        (sprintsForItem?.(i.id) ?? []).some((s) => s.key === sprint.key),
      );
      if (groupItems.length === 0) continue;
      const slices = groupItems.map((i) => ({
        item: i,
        tasks: tasksOf(i).filter((tk) => sprintForTask?.(tk)?.key === sprint.key),
      }));
      rows.push({
        id: `group:${sprint.key}`,
        label: sprint.name,
        group: groupHeader(
          sprint.name,
          `${formatDate(new Date(toEpoch(sprint.startDate)))} – ${formatDate(new Date(toEpoch(sprint.endDate)))}`,
          groupItems,
          slices.flatMap((s) => s.tasks),
        ),
      });
      for (const { item, tasks } of slices) rows.push(...itemRows(item, tasks, `${sprint.key}:`));
    }
    // Trailing, because it's the leftovers — items whose work nobody has put in a
    // sprint yet. Named rather than merged into the last one, so a planning gap is
    // a thing you see instead of a thing you deduce.
    const loose = live.filter((i) => (sprintsForItem?.(i.id) ?? []).length === 0);
    if (loose.length > 0) {
      const slices = loose.map((i) => ({ item: i, tasks: tasksOf(i) }));
      rows.push({
        id: 'group:none',
        label: t('sprints.noSprintGroup'),
        group: groupHeader(t('sprints.noSprintGroup'), '', loose, slices.flatMap((s) => s.tasks)),
      });
      for (const { item, tasks } of slices) rows.push(...itemRows(item, tasks, 'none:'));
    }
  } else {
    for (const item of live) rows.push(...itemRows(item, tasksOf(item), ''));
  }
  if (held.length > 0) {
    const slices = held.map((i) => ({ item: i, tasks: tasksOf(i) }));
    const label = ROADMAP_ITEM_STATUS_LABEL[RoadmapItemStatus.ON_HOLD];
    rows.push({
      id: 'group:on-hold',
      label,
      group: (
        <>
          <PauseCircle className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="whitespace-nowrap text-sm font-semibold text-muted-foreground">{label}</span>
          <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
            {held.length}
          </span>
        </>
      ),
    });
    for (const { item, tasks } of slices) rows.push(...itemRows(item, tasks, 'hold:'));
  }

  // Bands cover only the stretch the rows actually occupy (plus the scoped sprint,
  // which must always be visible). The chart widens its window to fit a band, so
  // handing it the roadmap's whole cycle history would zoom the axis out to months
  // of empty space either side of the work.
  const focusKey = scope?.kind === 'sprint' ? scope.sprint.key : undefined;
  const stamps: number[] = [];
  for (const r of rows) {
    if (r.bar) stamps.push(r.bar.start, r.bar.end);
    if (r.marker && isEpoch(r.marker.at)) stamps.push(r.marker.at);
  }
  const lo = stamps.length ? Math.min(...stamps) : Date.now();
  const hi = stamps.length ? Math.max(...stamps) : Date.now();
  const bands = (sprints ?? [])
    .filter(
      (s) =>
        s.key === focusKey || (toEpoch(s.endDate) >= lo && toEpoch(s.startDate) <= hi),
    )
    .map((s) => ({
      key: s.key,
      start: toEpoch(s.startDate),
      // A cycle's end date is inclusive of that day; the axis is continuous, so
      // the band has to run to the end of it or it stops 24 hours short.
      end: toEpoch(s.endDate) + GANTT_DAY,
      label: s.name,
      title: s.label,
      tone:
        s.key === focusKey
          ? ('focus' as const)
          : s.status === CycleStatus.ACTIVE
            ? ('active' as const)
            : ('default' as const),
    }));

  const hasTaskBars = rows.some((r) => (r.depth ?? 0) > 0 && r.bar);
  const hasMarkers = rows.some((r) => r.marker);

  return (
    <GanttChart
      rows={rows}
      bands={bands}
      toolbar={toolbar}
      isLoading={isLoading}
      // A backlog item's tasks fold away under it: a cycle routinely charts 15
      // items and 60 tasks, and folded is the "which item lands when?" reading.
      collapsible
      labelHeader={t('roadmaps.item')}
      empty={{ title: t('roadmaps.ganttEmpty'), hint: t('roadmaps.ganttEmptyHint') }}
      legend={
        <>
          {bands.length > 0 && !groupBySprint && (
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-6 rounded-sm bg-muted-foreground/25" aria-hidden />
              {t('sprints.axisHint')}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            {/* Two layers, like the bar itself: a translucent track with a fill —
                so the swatch reads apart from a task's solid bar below it. Drawn
                in the legend's own ink (`currentColor`), because a real bar's
                colour is its *status* now; picking one here would read as a key
                to a status this swatch isn't about. Each row's status chip is
                that key, in the colour its own bar carries. */}
            <span className="relative h-2.5 w-6 text-foreground" aria-hidden>
              <span className="absolute inset-0 rounded-full bg-current opacity-20" />
              <span className="absolute inset-y-0 left-0 w-3 rounded-full bg-current" />
            </span>
            {t('roadmaps.ganttLegendBar')}
          </span>
          {hasTaskBars && (
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-6 rounded-full bg-muted-foreground" aria-hidden />
              {t('roadmaps.ganttLegendTaskBar')}
            </span>
          )}
          {hasMarkers && (
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rotate-45 rounded-[2px] bg-muted-foreground" aria-hidden />
              {t('roadmaps.ganttLegendMarker')}
            </span>
          )}
          {/* Drag isn't discoverable on its own — say it, but only to someone who
              actually has an editable bar in front of them. */}
          {(onItemDatesChange || onTaskDatesChange) && (
            <span className="flex items-center gap-1.5">
              <MoveHorizontal className="size-3.5" aria-hidden />
              {t('roadmaps.ganttDragHint')}
            </span>
          )}
        </>
      }
    />
  );
}

interface RoadmapGanttViewProps {
  roadmapId: string;
  /** The items in scope — narrowed to the "Now" column by `RoadmapGantt` unless a
   *  sprint scope has already picked them. */
  items: RoadmapItem[];
  /**
   * The roadmap's **whole** items array. Dragging a bar rewrites that array in
   * one PUT, so the write has to start from every item — building it from the
   * sprint-filtered `items` would silently delete everything out of scope.
   */
  allItems: RoadmapItem[];
  columns: RoadmapColumn[];
  /** The roadmap's sprints and the scope in effect, from the page's `?sprint=`. */
  sprints: RoadmapSprint[];
  scope: SprintScope;
  groupBySprint: boolean;
  /** The Filter menu has narrowed `items` — see `RoadmapGanttProps.filtered`. */
  filtered?: boolean;
  /** The board's Gantt ↔ Calendar toggle, pinned to the legend row. */
  toolbar?: ReactNode;
}

/**
 * The authenticated roadmap timeline: fetches the roadmap's linked tasks once and
 * feeds them (plus their team-status colours and — for anyone who can write —
 * drag-to-reschedule) into `RoadmapGantt`, and owns the two peek drawers a row
 * opens. The public share page renders `RoadmapGantt` directly with no tasks, no
 * editing and links instead of drawers.
 *
 * Clicking a row **peeks** rather than navigating: leaving the chart to read one
 * item and coming back loses your place on the axis, and the whole point of a
 * timeline is the rows around the one you're looking at.
 */
export function RoadmapGanttView({
  roadmapId,
  items,
  allItems,
  columns,
  sprints,
  scope,
  groupBySprint,
  filtered,
  toolbar,
}: RoadmapGanttViewProps) {
  const { canWrite, canEditDelivery, has } = useAuth();
  // A role that may not read bugs gets no Bugs box and no bug request — hidden,
  // not an empty toggle (the same rule as the issue board's kind switch).
  const canReadBugs = has(Permission.ISSUE_READ_BUG);
  const statusesFor = useTeamStatusesLookup();
  const labelsFor = useTeamLabelsLookup();
  const teamFor = useTeamLookup();
  // One query for the whole roadmap; grouped under each item below.
  const { data, isLoading } = useTasks({ roadmapId: [roadmapId] });
  // The bugs linked to the roadmap's items, charted under each item beside its
  // tasks unless the toolbar's "Bugs" box is cleared. Fetched either way — it's
  // one small list, and ticking the box back on shouldn't wait on a request.
  const { data: bugData, isLoading: bugsLoading } = useIssues(
    { roadmapId: [roadmapId], kind: [IssueKind.BUG] },
    canReadBugs,
  );
  const [showBugsPref, setShowBugs] = useState(readShowBugs);
  const showBugs = canReadBugs && showBugsPref;
  const toggleBugs = (on: boolean) => {
    setShowBugs(on);
    writeShowBugs(on);
  };
  // The same hook the page uses, so this reads from the shared cache rather than
  // refetching — it's here only for the per-task lookup, which the page has no
  // use for and would otherwise have to thread through as two more props.
  const { sprintsForItem, sprintForTask } = useRoadmapSprints(roadmapId);
  // `/issues/:id` either kind — a bug's bar drags exactly like a task's.
  const update = useUpdateIssue();
  const replaceItems = useReplaceRoadmapItems();
  // What a row click opens, by ref in the URL (`?peek=RM-88`, `?peek=ENG-12`) so
  // the link is shareable. One param, so only ever one drawer at a time; which
  // one is decided by whether the ref names one of this roadmap's items.
  const [peekRef, setPeekRef] = usePeekParam();
  const isItemRef = !!peekRef && allItems.some((i) => i.shortId === peekRef || i.id === peekRef);
  const fetchedBugs = bugData?.items;
  const isBugRef = !!peekRef && !!fetchedBugs?.some((b) => b.shortId === peekRef || b.id === peekRef);
  const itemPeek: RoadmapItemPeek | null =
    peekRef && isItemRef
      ? { roadmapId, itemId: peekRef, href: `/roadmaps/${roadmapId}/items/${peekRef}` }
      : null;
  const taskPeek: IssuePeek | null =
    peekRef && !isItemRef
      ? {
          id: peekRef,
          issueType: isBugRef ? TeamIssueType.BUG : TeamIssueType.TASK,
          href: `/issues/${peekRef}`,
        }
      : null;
  // Dates just dragged, applied over the fetched task until the refetch agrees:
  // the update isn't optimistic, so without this the bar would spring back to
  // where it started for the length of the round-trip.
  const [pending, setPending] = useState<Record<string, Partial<DateWindow>>>({});

  const fetched = data?.items;
  useEffect(() => {
    if (!fetched && !fetchedBugs) return;
    setPending((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      let settled = false;
      for (const tk of [...(fetched ?? []), ...(fetchedBugs ?? [])]) {
        const p = next[tk.id];
        // Only the dates this edit wrote — a due-only edit leaves the start alone.
        if (
          p &&
          (p.startDate === undefined || tk.startDate === p.startDate) &&
          (p.endDate === undefined || tk.endDate === p.endDate)
        ) {
          delete next[tk.id];
          settled = true;
        }
      }
      return settled ? next : prev;
    });
  }, [fetched, fetchedBugs]);

  const bugIds = new Set((fetchedBugs ?? []).map((b) => b.id));
  const isBug = (tk: TaskDto) => bugIds.has(tk.id);
  const typeOf = (tk: TaskDto) => (isBug(tk) ? TeamIssueType.BUG : TeamIssueType.TASK);
  const linked: TaskDto[] = [...(fetched ?? []), ...(showBugs ? (fetchedBugs ?? []) : [])];

  const tasksByItem = new Map<string, TaskDto[]>();
  for (const raw of linked) {
    if (!raw.roadmapItemId) continue;
    const p = pending[raw.id];
    const tk = p ? { ...raw, ...p } : raw;
    const arr = tasksByItem.get(tk.roadmapItemId) ?? [];
    arr.push(tk);
    tasksByItem.set(tk.roadmapItemId, arr);
  }

  const reschedule = (task: TaskDto, next: Partial<DateWindow>) => {
    setPending((p) => ({ ...p, [task.id]: next }));
    update.mutate(
      { id: task.id, input: next },
      {
        onError: (err) => {
          // Drop back to the stored dates and say why — an unexplained snap-back
          // just reads as a broken timeline.
          setPending(({ [task.id]: _dropped, ...rest }) => rest);
          toast.error(t('roadmaps.ganttSaveFailed'), { description: err.message });
        },
      },
    );
  };

  /** An item's dates live in the roadmap's items array, which is written whole —
   *  the same optimistic replace the board's drag uses, so the bar stays where it
   *  was dropped and rolls back with its own toast if the write fails. */
  const rescheduleItem = (item: RoadmapItem, next: DateWindow) =>
    replaceItems.mutate({
      id: roadmapId,
      // Over `allItems`, never the charted subset — see the prop's note.
      items: allItems.map((i) => (i.id === item.id ? { ...i, ...next } : i)),
    });

  return (
    <>
      <RoadmapGantt
        items={items}
        columns={columns}
        sprints={sprints}
        scope={scope}
        groupBySprint={groupBySprint}
        filtered={filtered}
        toolbar={
          <div className="flex flex-wrap items-center gap-3">
            {canReadBugs && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Checkbox checked={showBugs} onCheckedChange={(v) => toggleBugs(v === true)} />
                <span>{t('roadmaps.ganttShowBugs')}</span>
              </label>
            )}
            {canWrite && (
              <RearrangeByEndDate
                allItems={allItems}
                charted={chartedItems(items, columns, isNarrowed({ groupBySprint, filtered, scope }))}
                saving={replaceItems.isPending}
                onRearrange={(next) => replaceItems.mutate({ id: roadmapId, items: next })}
              />
            )}
            {toolbar}
          </div>
        }
        sprintsForItem={sprintsForItem}
        sprintForTask={sprintForTask}
        // Same "done" the boards and the sprint banner use, so a group header
        // can't disagree with the strip above it about what shipped.
        taskDone={(tk) => tk.status === doneKeyOf(statusesFor(tk.teamId, typeOf(tk)))}
        onOpenItem={(id) => setPeekRef(items.find((i) => i.id === id)?.shortId || id)}
        tasksByItem={tasksByItem}
        isBug={isBug}
        isLoading={isLoading || (showBugs && bugsLoading)}
        taskStatus={(tk) => {
          // A bug's status is a key in its team's *bug* columns, a task's in the
          // task columns — looking a bug up in the task set would grey it out.
          const cfg = statusesFor(tk.teamId, typeOf(tk)).find((c) => c.key === tk.status);
          return { color: cfg?.color ?? 'hsl(var(--muted-foreground))', label: cfg?.label ?? tk.status };
        }}
        taskLabels={(tk) => labelsFor(tk.teamId)}
        taskTeam={(tk) => teamFor(tk.teamId)}
        onOpenTask={(tk) => setPeekRef(tk.shortId || tk.id)}
        // A task's dates are the task's, not the roadmap's: `issue.write`.
        onTaskDatesChange={canEditDelivery ? reschedule : undefined}
        onItemDatesChange={canWrite ? rescheduleItem : undefined}
      />

      <IssuePeekDrawer peek={taskPeek} onClose={() => setPeekRef(null)} />
      <RoadmapItemPeekDrawer peek={itemPeek} onClose={() => setPeekRef(null)} />
    </>
  );
}
