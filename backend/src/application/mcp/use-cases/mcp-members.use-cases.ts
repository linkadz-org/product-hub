import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { QueryUserDto } from '@application/users/dtos/query-user.dto';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { UpdateUserProfileUseCase } from '@application/users/use-cases';
import { McpEventEntity } from '../domain/entities/mcp-event.entity';
import { McpEntity, McpTool } from '../domain/enums/mcp.enums';
import { resolvePerson, unknownPerson } from '../domain/mcp-resolve';
import { McpUpdateMemberProfileDto } from '../dtos/mcp.dtos';
import { McpMemberDto } from '../dtos/mcp.response.dto';
import { IMcpEventRepository } from '../repositories/mcp-event.repository';
import { mcpActorName, type McpActor } from './mcp.use-cases';

const BATCH = 100;

/** Everybody in the workspace, read page by page so nobody is silently missed. */
async function everyone(users: IUserRepository, tenantId: string): Promise<UserEntity[]> {
  const out: UserEntity[] = [];
  for (let page = 1; ; page += 1) {
    const { data } = await users.findByTenant(tenantId, { page, limit: BATCH } as QueryUserDto);
    out.push(...data);
    if (data.length < BATCH) return out;
  }
}

const toMember = (user: UserEntity): McpMemberDto => ({
  id: user.id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
  expertise: user.expertise,
  profileNote: user.profileNote,
});

/**
 * Who covers what — the read an assistant makes before splitting work between
 * people. Suspended accounts are left out: they can't sign in, so nothing
 * should be handed to them. The caller's `user.read` is checked at the gate.
 */
@Injectable()
export class McpListMembersUseCase
  implements IUsecaseExecute<{ actor: McpActor }, Result<McpMemberDto[]>>
{
  constructor(@Inject(IUserRepository) private readonly users: IUserRepository) {}

  async execute({ actor }: { actor: McpActor }): Promise<Result<McpMemberDto[]>> {
    const people = await everyone(this.users, actor.tenantId);
    return Result.ok(
      people
        .filter((u) => u.isActive)
        .map(toMember)
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }
}

/**
 * Edit somebody's areas / note by name. Whether the key's owner may edit *this*
 * person is decided by `UpdateUserProfileUseCase`, the same as in the web app.
 */
@Injectable()
export class McpUpdateMemberProfileUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpUpdateMemberProfileDto }, Result<McpMemberDto>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly updateProfile: UpdateUserProfileUseCase,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateMemberProfileDto;
  }): Promise<Result<McpMemberDto>> {
    if (dto.expertise === undefined && dto.profileNote === undefined) {
      return Result.fail('Nothing to update — pass expertise and/or profileNote.');
    }

    let id = actor.userId;
    if (dto.person) {
      const people = await everyone(this.users, actor.tenantId);
      const person = resolvePerson(people, dto.person);
      if (!person) {
        const mayRead = await this.permissions.can(
          actor.tenantId,
          actor.userId,
          Permission.USER_READ,
        );
        return Result.fail(unknownPerson('person', dto.person, people, mayRead));
      }
      id = person.id.toString();
    }

    const saved = await this.updateProfile.execute({
      id,
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      dto: { expertise: dto.expertise, profileNote: dto.profileNote },
    });
    if (saved.isFailure) return Result.fail(saved.error as string);
    const member = toMember(saved.getValue());

    const owner = await this.users.findById(actor.userId);
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: mcpActorName(actor, owner),
      clientName: actor.clientName,
      tool: McpTool.UPDATE_MEMBER_PROFILE,
      entity: McpEntity.MEMBER,
      entityId: member.id,
      entityTitle: member.name,
      contextLabel: member.expertise.join(', '),
      link: id === actor.userId ? '/profile' : '/admin/people',
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok(member);
  }
}
