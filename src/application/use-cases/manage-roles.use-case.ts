import type {
  SelfRoleItem,
  SelfRolePanel,
  SelfRolePanelMode,
} from '../../domain/entities/self-role-panel.js';
import { NotFoundError, ValidationError } from '../../domain/errors/domain-error.js';
import type { SelfRoleRepository } from '../../domain/repositories/self-role.repository.js';
import type {
  CreatedRoleResult,
  DiscordGateway,
} from '../../domain/services/discord-gateway.js';
import type {
  RolePositionPlacement,
  StructurePlanner,
} from '../../domain/services/structure-planner.js';
import {
  formatFixedRoleName,
  inferRoleEmoji,
  sanitizeSingleEmoji,
} from '../validation/channel-naming.js';
import {
  parseOptionalHexColor,
  parseRoleIdsInput,
  requireNonEmptyText,
} from '../validation/input-guards.js';
import { parsePermissionList } from '../validation/permission-parser.js';

export interface CreateRoleCommandInput {
  guildId: string;
  descriptionPrompt?: string | null;
  name: string | null;
  emoji?: string | null;
  permissionsRaw: string | null;
  colorRaw: string | null;
  hoist: boolean | null;
  mentionable: boolean | null;
  position?: RolePositionPlacement | number | null;
}

export interface CreateRolesOutcome {
  roles: CreatedRoleResult[];
  reasonings: string[];
}

export interface PrepareSelfRolePanelInput {
  guildId: string;
  title: string;
  description: string | null;
  rolesRaw: string;
  mode: SelfRolePanelMode;
}

export interface EditRoleCommandInput {
  guildId: string;
  roleId: string;
  descriptionPrompt: string | null;
  name: string | null;
  emoji?: string | null;
  permissionsRaw: string | null;
  colorRaw: string | null;
  hoist: boolean | null;
  mentionable: boolean | null;
  position?: RolePositionPlacement | number | null;
}

const TOP_ROLE_PATTERN = /\b(di\s*atas\s*(semua|all|role)|paling\s*atas|teratas|top)\b/i;
const BOTTOM_ROLE_PATTERN = /\b(di\s*bawah\s*(semua|all|role)|paling\s*bawah|terbawah|bottom)\b/i;
const COLOR_CATALOG_PATTERN =
  /\b(color\s*catalog|katalog\s*warna|pewarnaan|warna\s*nama|permission\s*biasa|cosmetic)\b/i;

function inferRolePositionPlacement(prompt: string): RolePositionPlacement {
  if (TOP_ROLE_PATTERN.test(prompt)) return 'top';
  if (BOTTOM_ROLE_PATTERN.test(prompt)) return 'bottom';
  return null;
}

export interface EditRoleOutcome {
  role: CreatedRoleResult;
  reasoning: string | null;
}

export class ManageRolesUseCase {
  constructor(
    private readonly gateway: DiscordGateway,
    private readonly selfRoleRepo: SelfRoleRepository,
    private readonly planner: StructurePlanner,
  ) {}

  async createRoles(input: CreateRoleCommandInput): Promise<CreateRolesOutcome> {
    const prompt = input.descriptionPrompt?.trim() ?? '';

    if (prompt.length > 0) {
      const safePrompt = requireNonEmptyText(prompt, 'Deskripsi role', 2000);
      const context = await this.gateway.getGuildStructureContext(input.guildId);
      const plannedItems = await this.planner.planRoles(safePrompt, context);

      const roles: CreatedRoleResult[] = [];
      const reasonings: string[] = [];

      for (const planned of plannedItems) {
        const rawName = requireNonEmptyText(
          plannedItems.length === 1 && input.name ? input.name : planned.name,
          'Nama role',
          100,
        );
        const explicitEmoji = sanitizeSingleEmoji(input.emoji);
        if (input.emoji?.trim() && !explicitEmoji) {
          throw new ValidationError('Opsi `emoji` harus berupa emoji Unicode standar.');
        }
        const chosenEmoji =
          explicitEmoji ?? sanitizeSingleEmoji(rawName) ?? planned.emoji ?? inferRoleEmoji(rawName);
        const finalName = formatFixedRoleName(rawName, chosenEmoji);
        const permissionsRaw =
          input.permissionsRaw ??
          (COLOR_CATALOG_PATTERN.test(safePrompt) ? '' : planned.permissions.join(','));
        const permissions = parsePermissionList(permissionsRaw);
        const colorHex = parseOptionalHexColor(input.colorRaw ?? planned.colorHex);
        const position =
          input.position ?? planned.positionPlacement ?? inferRolePositionPlacement(safePrompt);

        const created = await this.gateway.createRole({
          guildId: input.guildId,
          name: finalName,
          permissions,
          colorHex,
          hoist: input.hoist ?? planned.hoist,
          mentionable: input.mentionable ?? planned.mentionable,
          position,
        });

        roles.push(created);
        reasonings.push(planned.reasoning);
      }

      return { roles, reasonings };
    }

    if (!input.name) {
      throw new ValidationError(
        'Isi `deskripsi` agar AI merancang role otomatis, atau isi `name` untuk mode manual.',
      );
    }

    const rawName = requireNonEmptyText(input.name, 'Nama role', 100);
    const explicitEmoji = sanitizeSingleEmoji(input.emoji);
    if (input.emoji?.trim() && !explicitEmoji) {
      throw new ValidationError('Opsi `emoji` harus berupa emoji Unicode standar.');
    }
    const chosenEmoji =
      explicitEmoji ?? sanitizeSingleEmoji(rawName) ?? (await this.resolveRoleEmoji(rawName));
    const name = formatFixedRoleName(rawName, chosenEmoji);
    const permissions = parsePermissionList(input.permissionsRaw);
    const colorHex = parseOptionalHexColor(input.colorRaw);

    const role = await this.gateway.createRole({
      guildId: input.guildId,
      name,
      permissions,
      colorHex,
      hoist: input.hoist ?? false,
      mentionable: input.mentionable ?? false,
      position: input.position ?? null,
    });

    return { roles: [role], reasonings: [] };
  }

  async ensureBotControlRole(guildId: string): Promise<void> {
    await this.gateway.ensureBotControlRole(guildId);
  }

  async editRole(input: EditRoleCommandInput): Promise<EditRoleOutcome> {
    const prompt = input.descriptionPrompt?.trim() ?? '';
    const hasChange =
      prompt.length > 0 ||
      Boolean(input.name?.trim()) ||
      Boolean(input.emoji?.trim()) ||
      input.permissionsRaw !== null ||
      input.colorRaw !== null ||
      input.hoist !== null ||
      input.mentionable !== null ||
      (input.position !== undefined && input.position !== null);

    if (!hasChange) {
      throw new ValidationError('Isi minimal satu perubahan (`name`, `emoji`, `permissions`, `color`, `hoist`, `mentionable`, atau `deskripsi`).');
    }

    const [existing, context] =
      prompt.length > 0
        ? await Promise.all([
            this.gateway.ensureManageableRole(input.guildId, input.roleId),
            this.gateway.getGuildStructureContext(input.guildId),
          ])
        : [await this.gateway.ensureManageableRole(input.guildId, input.roleId), null];

    let nextName: string | undefined;
    let nextPermissions: string[] | undefined;
    let nextColorHex: number | null | undefined;
    let nextHoist: boolean | undefined;
    let nextMentionable: boolean | undefined;
    let nextPosition: RolePositionPlacement | number | null | undefined = input.position;
    let reasoning: string | null = null;

    const explicitEmoji = input.emoji?.trim() ? sanitizeSingleEmoji(input.emoji) : null;
    if (input.emoji?.trim() && !explicitEmoji) {
      throw new ValidationError('Opsi `emoji` harus berupa emoji Unicode standar.');
    }

    if (prompt.length > 0 && context) {
      const safePrompt = requireNonEmptyText(prompt, 'Deskripsi edit role', 2000);
      const existingColor =
        existing.colorHex !== undefined && existing.colorHex !== null
          ? `#${existing.colorHex.toString(16).padStart(6, '0').toUpperCase()}`
          : 'null';
      const editPrompt = [
        `[EDIT TARGET] Updating existing role (id=${existing.roleId}, currentName="${existing.name}", currentColor=${existingColor}, hoist=${existing.hoist ?? false}, mentionable=${existing.mentionable ?? false}, currentPermissions=${JSON.stringify(existing.permissions ?? [])}).`,
        `Only modify fields the user asked to change. Keep untouched permissions, color, hoist, mentionable, and name identical.`,
        `User request: ${safePrompt}`,
      ].join(' ');
      const planned = (await this.planner.planRoles(editPrompt, context))[0];
      if (planned) {
        const shouldRename =
          Boolean(input.name?.trim()) ||
          Boolean(explicitEmoji) ||
          /\b(nama|namain|namai|rename|emoji|emot|ikon|icon)\b/i.test(safePrompt);
        if (shouldRename) {
          const baseName = requireNonEmptyText(
            input.name?.trim() || planned.name || existing.name,
            'Nama role',
            100,
          );
          const chosenEmoji =
            explicitEmoji ?? sanitizeSingleEmoji(baseName) ?? planned.emoji ?? inferRoleEmoji(baseName);
          const candidate = formatFixedRoleName(baseName, chosenEmoji);
          if (candidate !== existing.name) nextName = candidate;
        }
        nextPermissions = parsePermissionList(
          input.permissionsRaw ??
            (COLOR_CATALOG_PATTERN.test(safePrompt) ? '' : planned.permissions.join(',')),
        );
        nextColorHex = parseOptionalHexColor(input.colorRaw ?? planned.colorHex);
        nextHoist = input.hoist ?? planned.hoist;
        nextMentionable = input.mentionable ?? planned.mentionable;
        nextPosition =
          input.position ?? planned.positionPlacement ?? inferRolePositionPlacement(safePrompt);
        reasoning = planned.reasoning;
      }
    } else {
      if (input.name?.trim() || explicitEmoji) {
        const baseName = input.name?.trim()
          ? requireNonEmptyText(input.name, 'Nama role', 100)
          : existing.name;
        const chosenEmoji =
          explicitEmoji ?? sanitizeSingleEmoji(baseName) ?? (await this.resolveRoleEmoji(baseName));
        const candidate = formatFixedRoleName(baseName, chosenEmoji);
        if (candidate !== existing.name) nextName = candidate;
      }
      if (input.permissionsRaw !== null) {
        nextPermissions = parsePermissionList(input.permissionsRaw);
      }
      if (input.colorRaw !== null) {
        const trimmedColor = input.colorRaw.trim();
        nextColorHex = /^(reset|default|clear|hapus)$/i.test(trimmedColor)
          ? null
          : parseOptionalHexColor(trimmedColor);
      }
      if (input.hoist !== null) nextHoist = input.hoist;
      if (input.mentionable !== null) nextMentionable = input.mentionable;
    }

    const updated = await this.gateway.editRole({
      guildId: input.guildId,
      roleId: input.roleId,
      name: nextName,
      permissions: nextPermissions,
      colorHex: nextColorHex,
      hoist: nextHoist,
      mentionable: nextMentionable,
      position: nextPosition,
    });

    return { role: updated, reasoning };
  }

  async deleteRole(guildId: string, roleId: string): Promise<{ roleId: string; name: string }> {
    const existing = await this.gateway.ensureManageableRole(guildId, roleId);
    await this.gateway.deleteRole(guildId, existing.roleId);
    return { roleId: existing.roleId, name: existing.name };
  }

  async giveRole(
    guildId: string,
    userId: string,
    roleId: string,
    actorTag: string,
  ): Promise<{ changed: boolean; roleName: string }> {
    const role = await this.gateway.ensureManageableRole(guildId, roleId);
    const changed = await this.gateway.assignRole(
      guildId,
      userId,
      role.roleId,
      `Role assigned by ${actorTag}`,
    );
    return { changed, roleName: role.name };
  }

  async takeRole(
    guildId: string,
    userId: string,
    roleId: string,
    actorTag: string,
  ): Promise<{ changed: boolean; roleName: string }> {
    const role = await this.gateway.ensureManageableRole(guildId, roleId);
    const changed = await this.gateway.removeRole(
      guildId,
      userId,
      role.roleId,
      `Role removed by ${actorTag}`,
    );
    return { changed, roleName: role.name };
  }

  async prepareSelfRolePanel(input: PrepareSelfRolePanelInput): Promise<{
    title: string;
    description: string | null;
    mode: SelfRolePanelMode;
    roles: SelfRoleItem[];
  }> {
    const title = requireNonEmptyText(input.title, 'Judul panel', 256);
    const description = input.description?.trim() ? input.description.trim() : null;
    const maxItems =
      input.mode === 'button' ? 5 : input.mode === 'single' ? 20 : 25;
    const roleIds = parseRoleIdsInput(input.rolesRaw, maxItems);

    const roles: SelfRoleItem[] = [];
    for (const roleId of roleIds) {
      const checked = await this.gateway.ensureManageableRole(input.guildId, roleId);
      const emoji = input.mode === 'single' ? sanitizeSingleEmoji(checked.name) : null;
      if (input.mode === 'single' && !emoji) {
        throw new ValidationError(
          `Role **${checked.name}** belum memiliki emoji Unicode di namanya untuk panel Single.`,
        );
      }
      if (emoji && roles.some((item) => item.emoji === emoji)) {
        throw new ValidationError(
          `Emoji ${emoji} digunakan lebih dari satu role. Setiap role di panel Single harus memiliki emoji unik.`,
        );
      }
      roles.push({
        roleId: checked.roleId,
        label: checked.name.slice(0, 80),
        ...(emoji ? { emoji } : {}),
      });
    }

    return {
      title,
      description,
      mode: input.mode,
      roles,
    };
  }

  async saveSelfRolePanel(panel: SelfRolePanel): Promise<void> {
    await this.selfRoleRepo.savePanel(panel);
  }

  async toggleSelfRole(
    guildId: string,
    userId: string,
    messageId: string,
    roleIds: string[],
  ): Promise<Array<{ roleId: string; action: 'added' | 'removed' }>> {
    const panel = await this.selfRoleRepo.getPanelByMessageId(messageId);
    if (!panel || panel.guildId !== guildId) {
      throw new NotFoundError('Panel self-role ini sudah tidak terdaftar.');
    }

    const allowedIds = new Set(panel.roles.map((item) => item.roleId));
    const results: Array<{ roleId: string; action: 'added' | 'removed' }> = [];

    for (const roleId of roleIds) {
      if (!allowedIds.has(roleId)) continue;
      const action = await this.gateway.toggleRole(
        guildId,
        userId,
        roleId,
        'Self-role panel toggle',
      );
      results.push({ roleId, action });
    }

    if (results.length === 0) {
      throw new NotFoundError('Role yang dipilih tidak ada di panel ini.');
    }

    return results;
  }

  async applySelfRoleReaction(
    guildId: string,
    userId: string,
    messageId: string,
    emoji: string,
    action: 'added' | 'removed',
  ): Promise<boolean> {
    const panel = await this.selfRoleRepo.getPanelByMessageId(messageId);
    if (!panel || panel.guildId !== guildId || panel.mode !== 'single') return false;

    const selected = panel.roles.find((item) => item.emoji === emoji);
    if (!selected) return false;

    if (action === 'added') {
      for (const item of panel.roles) {
        if (item.roleId !== selected.roleId) {
          await this.gateway.removeRole(
            guildId,
            userId,
            item.roleId,
            'Single self-role reaction selection',
          );
        }
      }
      await this.gateway.assignRole(
        guildId,
        userId,
        selected.roleId,
        'Single self-role reaction selection',
      );
    } else {
      await this.gateway.removeRole(
        guildId,
        userId,
        selected.roleId,
        'Single self-role reaction removed',
      );
    }

    return true;
  }

  private async resolveRoleEmoji(name: string): Promise<string> {
    try {
      if (this.planner.pickChannelEmoji) {
        const picked = await this.planner.pickChannelEmoji(name, 'role');
        if (picked) return picked;
      }
    } catch {
      // Fallback to deterministic keyword emoji when AI key is absent or unavailable.
    }
    return inferRoleEmoji(name);
  }
}
