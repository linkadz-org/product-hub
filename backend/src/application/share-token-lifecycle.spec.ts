import { v4 as uuid } from 'uuid';
import { DocEntity } from './docs/domain/entities/doc.entity';
import { ProjectEntity } from './projects/domain/entities/project.entity';
import { RoadmapEntity } from './roadmaps/domain/entities/roadmap.entity';
import { TeamEntity } from './teams/domain/entities/team.entity';
import { TeamIssueType } from './teams/domain/enums/team.enums';

/**
 * A share token is a bearer credential: whoever holds the URL reads the object,
 * with no account. So turning a link *off* has to destroy the token, not merely
 * stop honouring it — otherwise the obvious incident response ("that link got
 * out, disable it") leaves the leaked URL working again the moment anyone
 * re-enables sharing.
 *
 * All four entities get this right today, and nothing pinned it: every
 * `disableSharing()` nulls the token, which is what makes the callers'
 * `publicToken ?? uuid()` mint a fresh one on re-enable rather than resurrect
 * the old one. That `??` reads like token reuse, which is exactly why this
 * belongs in a test — the next reader should not have to check four entities to
 * find out whether the safe reading is the real one.
 *
 * The `??` is still doing a job: enabling an already-enabled link is
 * idempotent and keeps the URL people have already been given.
 */

interface Shareable {
  enableSharing(token: string): void;
  disableSharing(): void;
  readonly publicEnabled: boolean;
  readonly publicToken: string | null;
}

/** What each caller does, so the test exercises the real enable expression. */
const enable = (subject: Shareable) => subject.enableSharing(subject.publicToken ?? uuid());

const SUBJECTS: ReadonlyArray<{ name: string; make: () => Shareable }> = [
  {
    name: 'ProjectEntity',
    make: () =>
      ProjectEntity.create({
        tenantId: 't1',
        slug: 'checkout',
        title: 'Checkout',
        createdBy: 'u1',
      }).getValue() as unknown as Shareable,
  },
  {
    name: 'DocEntity',
    make: () =>
      DocEntity.create({ tenantId: 't1', title: 'Spec' }).getValue() as unknown as Shareable,
  },
  {
    name: 'RoadmapEntity',
    make: () =>
      RoadmapEntity.create({ tenantId: 't1', title: 'H1' }).getValue() as unknown as Shareable,
  },
  {
    name: 'TeamEntity',
    make: () =>
      TeamEntity.create({
        tenantId: 't1',
        key: 'eng',
        name: 'Engineering',
        issueType: TeamIssueType.TASK,
      }).getValue() as unknown as Shareable,
  },
];

describe.each(SUBJECTS)('$name share token lifecycle', ({ make }) => {
  it('mints a token when first enabled', () => {
    const subject = make();
    enable(subject);
    expect(subject.publicEnabled).toBe(true);
    expect(subject.publicToken).toBeTruthy();
  });

  it('keeps the same token when enabled again — the URL already handed out', () => {
    const subject = make();
    enable(subject);
    const first = subject.publicToken;
    enable(subject);
    expect(subject.publicToken).toBe(first);
  });

  it('destroys the token when disabled', () => {
    const subject = make();
    enable(subject);
    subject.disableSharing();
    expect(subject.publicEnabled).toBe(false);
    expect(subject.publicToken).toBeNull();
  });

  it('cannot resurrect a disabled link — re-enabling issues a different token', () => {
    const subject = make();
    enable(subject);
    const leaked = subject.publicToken;
    subject.disableSharing();
    enable(subject);
    expect(subject.publicToken).not.toBe(leaked);
    expect(subject.publicToken).toBeTruthy();
  });
});
