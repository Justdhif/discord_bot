import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  ChannelKind,
  CleanupChannelsResult,
  CleanupScope,
  CreatedChannelResult,
  DiscordGateway,
  PermissionOverwriteSpec,
} from '../../domain/services/discord-gateway.js';
import type {
  PlannedTempVoiceRole,
  StructurePlanner,
} from '../../domain/services/structure-planner.js';
import {
  formatFixedCategoryName,
  formatFixedChannelName,
  inferChannelEmoji,
  sanitizeSingleEmoji,
} from '../validation/channel-naming.js';
import { requireNonEmptyText } from '../validation/input-guards.js';
import {
  buildChannelOverwrites,
  sanitizePlannedOverwrites,
  type ChannelPreset,
} from '../validation/permission-parser.js';

export interface CreateChannelCommandInput {
  guildId: string;
  everyoneRoleId: string;
  descriptionPrompt?: string | null;
  name: string | null;
  kind: ChannelKind | null;
  isCategory?: boolean;
  parentId: string | null;
  topic: string | null;
  preset: ChannelPreset | null;
  targetRoleId: string | null;
  allowRaw: string | null;
  denyRaw: string | null;
}

export interface TempVoiceCreateSetup {
  categoryId: string | null;
  hubChannelId: string;
  controlChannelId: string;
}

export interface CreateChannelsOutcome {
  channels: CreatedChannelResult[];
  reasonings: string[];
  tempVoiceSetup?: TempVoiceCreateSetup | null;
}

export interface CleanupServerInput {
  guildId: string;
  scope: CleanupScope | null;
  categoryId: string | null;
  currentChannelId: string | null;
  keepCurrent: boolean | null;
  confirm: boolean;
}

export interface EditChannelCommandInput {
  guildId: string;
  channelId: string;
  everyoneRoleId: string;
  isCategory: boolean;
  descriptionPrompt: string | null;
  name: string | null;
  emoji: string | null;
  parentId: string | null;
  removeCategory: boolean;
  syncCategory?: boolean;
  topic: string | null;
  preset: ChannelPreset | null;
  targetRoleId: string | null;
  allowRaw: string | null;
  denyRaw: string | null;
}

export interface EditChannelOutcome {
  channel: CreatedChannelResult;
  reasoning: string | null;
}

export interface DeleteChannelCommandInput {
  guildId: string;
  channelId: string;
  isCategory: boolean;
  currentChannelId?: string | null;
}

const CATEGORY_KEYWORD_PATTERN = /\b(category|kategori)\b/i;
const CHANNEL_KEYWORD_PATTERN =
  /\b(channel|channels|text|voice|vc|forum|announcement|temp[\s_-]*voice|voice[\s_-]*control)\b|(?:join|create)[\s_-]*to[\s_-]*(?:create|join)/i;
const TEMP_VOICE_INTENT_PATTERN =
  /\b(temp[\s_-]*voice|auto[\s_-]*voice)\b|(?:join|create)[\s_-]*(?:to[\s_-]*)?(?:create|join)/i;
const HUB_NAME_PATTERN =
  /(?:join|create)[\s_-]*(?:to[\s_-]*)?(?:create|join)|temp[\s_-]*voice|auto[\s_-]*voice|hub/i;
const CONTROL_NAME_PATTERN = /(?:voice|room)?[\s_-]*(?:control|kontrol|panel|setting|interface)/i;
const CONTROL_DENY_PERMS = ['SendMessages', 'AddReactions', 'CreatePublicThreads', 'CreatePrivateThreads'];
const SYNC_ACTION_PATTERN =
  /\b(sync|sinkron|sinkronisasi|sinkronkan|samakan|sesuaikan|ikuti|copy|salin|mirror|clone)\b/i;
const SYNC_PERM_PATTERN = /\b(akses|permission|permissions|perm|perms|izin|hak|overwrites)\b/i;
const SYNC_TARGET_PATTERN = /\b(kategori|category|induk|parent)\b/i;
const EXTRA_EDIT_PATTERN =
  /\b(nama|namain|namai|rename|topik|topic|emoji|ikon|icon|pindah|move|hapus\s+kategori|remove|keluarkan|private|public|readonly|read-only|allow|deny|larang|izinkan|kecuali|selain)\b/i;
const RENAME_OR_EMOJI_PATTERN =
  /\b(nama|namain|namai|rename|panggil|sebut|emoji|emot|emotikon|ikon|icon|simbol|symbol)\b/i;
const TOPIC_INTENT_PATTERN =
  /\b(topik|topic|keterangan|deskripsi\s+channel|bio|aturan|rules|panduan|info\s+channel)\b/i;
const MAX_TOTAL_CREATED = 15;

function buildControlReadOnlyOverwrites(
  everyoneRoleId: string,
  baseOverwrites: readonly PermissionOverwriteSpec[],
): PermissionOverwriteSpec[] {
  const idx = baseOverwrites.findIndex((ow) => ow.targetId === everyoneRoleId);
  const current = idx >= 0
    ? {
        ...baseOverwrites[idx]!,
        allow: [...baseOverwrites[idx]!.allow],
        deny: [...baseOverwrites[idx]!.deny],
      }
    : { targetId: everyoneRoleId, targetType: 'role' as const, allow: [], deny: [] };

  if (!current.deny.includes('ViewChannel')) {
    for (const perm of ['ViewChannel', 'ReadMessageHistory']) {
      if (!current.allow.includes(perm)) current.allow.push(perm);
    }
  }
  for (const perm of CONTROL_DENY_PERMS) {
    if (!current.deny.includes(perm)) current.deny.push(perm);
  }

  const next = [...baseOverwrites];
  if (idx >= 0) next[idx] = current;
  else next.push(current);
  return next;
}

function isPureCategorySyncPrompt(prompt: string): boolean {
  return (
    SYNC_ACTION_PATTERN.test(prompt) &&
    SYNC_PERM_PATTERN.test(prompt) &&
    SYNC_TARGET_PATTERN.test(prompt) &&
    !EXTRA_EDIT_PATTERN.test(prompt)
  );
}

function buildChannelEditContextPrompt(
  prompt: string,
  existing: CreatedChannelResult,
  parent: CreatedChannelResult | null,
): string {
  return [
    `[EDIT TARGET] Updating existing ${existing.kind} (id=${existing.channelId}, currentName="${existing.name}", currentParentId=${existing.parentId ?? 'null'}, currentTopic=${existing.topic ? `"${existing.topic}"` : 'null'}).`,
    `Current target overwrites: ${JSON.stringify(existing.overwrites ?? [])}.`,
    parent ? `Current parent category "${parent.name}" overwrites: ${JSON.stringify(parent.overwrites ?? [])}.` : '',
    `Only modify fields the user asked to change. Keep current name and emoji unchanged unless the user explicitly asked to rename or change emoji.`,
    `User request: ${prompt}`,
  ]
    .filter(Boolean)
    .join(' ');
}

export class ManageChannelsUseCase {
  constructor(
    private readonly gateway: DiscordGateway,
    private readonly planner: StructurePlanner,
  ) {}

  async create(input: CreateChannelCommandInput): Promise<CreateChannelsOutcome> {
    const prompt = input.descriptionPrompt?.trim() ?? '';

    if (prompt.length > 0) {
      return this.createFromPrompt(input, prompt);
    }

    if (!input.name) {
      throw new ValidationError(
        'Isi `deskripsi` agar AI merancang otomatis, atau isi `name` untuk mode manual.',
      );
    }

    const kind: ChannelKind = input.isCategory ? 'category' : (input.kind ?? 'text');
    const rawName = requireNonEmptyText(
      input.name,
      kind === 'category' ? 'Nama category' : 'Nama channel',
      100,
    );
    const name =
      kind === 'category'
        ? formatFixedCategoryName(rawName)
        : formatFixedChannelName(rawName, await this.resolveEmoji(rawName, kind), kind);
    const topic = input.topic?.trim() ? input.topic.trim().slice(0, 1024) : null;
    const manualOverwrites = buildChannelOverwrites({
      everyoneRoleId: input.everyoneRoleId,
      preset: input.preset,
      targetRoleId: input.targetRoleId,
      allowRaw: input.allowRaw,
      denyRaw: input.denyRaw,
    });
    const overwrites =
      manualOverwrites.length === 0 && kind !== 'category' && input.parentId
        ? ((await this.gateway.getChannelSummary(input.guildId, input.parentId).catch(() => null))
            ?.overwrites ?? [])
        : manualOverwrites;

    const channel = await this.gateway.createChannel({
      guildId: input.guildId,
      name,
      kind,
      parentId: kind === 'category' ? null : input.parentId,
      topic: kind === 'text' || kind === 'announcement' ? topic : null,
      overwrites,
    });

    return { channels: [channel], reasonings: [] };
  }

  async cleanup(input: CleanupServerInput): Promise<CleanupChannelsResult> {
    if (!input.confirm) {
      throw new ValidationError(
        'Aktifkan `confirm: True` untuk mengonfirmasi penghapusan channel/category secara permanen.',
      );
    }

    const scope: CleanupScope = input.scope ?? 'all';
    const keepChannelId = (input.keepCurrent ?? true) ? input.currentChannelId : null;

    return this.gateway.cleanupChannels({
      guildId: input.guildId,
      scope,
      categoryId: input.categoryId,
      keepChannelId,
    });
  }

  async listCategoryChildren(
    guildId: string,
    categoryIds: string[],
  ): Promise<Array<{ id: string; name: string; parentId: string | null }>> {
    if (categoryIds.length === 0) return [];
    const wanted = new Set(categoryIds);
    const context = await this.gateway.getGuildStructureContext(guildId);
    return (context.channels ?? []).filter((ch) => ch.parentId !== null && wanted.has(ch.parentId));
  }

  async deleteChannelsBulk(input: {
    guildId: string;
    categoryIds: string[];
    channelIds: string[];
    currentChannelId?: string | null;
  }): Promise<{ deletedCategories: CreatedChannelResult[]; deletedChannels: CreatedChannelResult[] }> {
    const uniqueChannels = [...new Set(input.channelIds)];
    const uniqueCategories = [...new Set(input.categoryIds)];
    if (uniqueChannels.length === 0 && uniqueCategories.length === 0) {
      throw new ValidationError('Pilih minimal satu category atau channel untuk dihapus.');
    }
    if (input.currentChannelId && uniqueChannels.includes(input.currentChannelId)) {
      throw new ValidationError(
        'Jalankan penghapusan dari channel lain agar balasan konfirmasi bot tetap terkirim.',
      );
    }

    const deletedChannels: CreatedChannelResult[] = [];
    for (const channelId of uniqueChannels) {
      deletedChannels.push(
        await this.deleteChannel({
          guildId: input.guildId,
          channelId,
          isCategory: false,
          currentChannelId: input.currentChannelId,
        }),
      );
    }

    const deletedCategories: CreatedChannelResult[] = [];
    for (const categoryId of uniqueCategories) {
      deletedCategories.push(
        await this.deleteChannel({
          guildId: input.guildId,
          channelId: categoryId,
          isCategory: true,
        }),
      );
    }

    return { deletedCategories, deletedChannels };
  }

  async deleteChannel(input: DeleteChannelCommandInput): Promise<CreatedChannelResult> {
    const existing = await this.gateway.getChannelSummary(input.guildId, input.channelId);

    if (input.isCategory && existing.kind !== 'category') {
      throw new ValidationError('Target yang dipilih bukan category.');
    }
    if (!input.isCategory && existing.kind === 'category') {
      throw new ValidationError('Gunakan `/delete-category` untuk menghapus category.');
    }
    if (!input.isCategory && input.currentChannelId && input.currentChannelId === input.channelId) {
      throw new ValidationError(
        'Jalankan `/delete-channel` dari channel lain agar balasan konfirmasi bot tetap terkirim.',
      );
    }

    await this.gateway.deleteChannel(input.guildId, input.channelId);
    return existing;
  }

  async edit(input: EditChannelCommandInput): Promise<EditChannelOutcome> {
    const prompt = input.descriptionPrompt?.trim() ?? '';
    const explicitSync = Boolean(input.syncCategory);
    const hasManualAccess =
      input.preset !== null || Boolean(input.allowRaw?.trim()) || Boolean(input.denyRaw?.trim());
    const hasChange =
      explicitSync ||
      prompt.length > 0 ||
      Boolean(input.name?.trim()) ||
      Boolean(input.emoji?.trim()) ||
      input.parentId !== null ||
      input.removeCategory ||
      input.topic !== null ||
      hasManualAccess;

    if (!hasChange) {
      throw new ValidationError('Pilih minimal satu perubahan yang ingin diterapkan.');
    }

    if (explicitSync && input.isCategory) {
      throw new ValidationError('Opsi `sync_category` hanya berlaku untuk channel di dalam category.');
    }

    const promptSyncOnly =
      !input.isCategory && !explicitSync && prompt.length > 0 && isPureCategorySyncPrompt(prompt);
    const needsAi = prompt.length > 0 && !explicitSync && !promptSyncOnly;

    const [existing, context] = needsAi
      ? await Promise.all([
          this.gateway.getChannelSummary(input.guildId, input.channelId),
          this.gateway.getGuildStructureContext(input.guildId),
        ])
      : [await this.gateway.getChannelSummary(input.guildId, input.channelId), null];

    if (input.isCategory && existing.kind !== 'category') {
      throw new ValidationError('Target yang dipilih bukan category.');
    }
    if (!input.isCategory && existing.kind === 'category') {
      throw new ValidationError('Gunakan `/edit-category` untuk mengedit category.');
    }

    let nextName: string | undefined;
    let nextTopic: string | null | undefined;
    let nextParentId: string | null | undefined =
      input.removeCategory ? null : input.parentId !== null ? input.parentId : undefined;
    let nextOverwrites = hasManualAccess
      ? buildChannelOverwrites({
          everyoneRoleId: input.everyoneRoleId,
          preset: input.preset,
          targetRoleId: input.targetRoleId,
          allowRaw: input.allowRaw,
          denyRaw: input.denyRaw,
        })
      : undefined;
    let reasoning: string | null = null;

    if (explicitSync || promptSyncOnly) {
      const targetParentId = nextParentId === null ? null : (nextParentId ?? existing.parentId);
      if (!targetParentId) {
        throw new ValidationError(
          'Channel ini belum masuk ke dalam category. Pilih opsi `category` dulu untuk menyinkronkan akses.',
        );
      }
      if (!nextOverwrites) {
        const parent = await this.gateway.getChannelSummary(input.guildId, targetParentId);
        nextOverwrites = parent.overwrites ?? [];
        reasoning = `Permission channel disinkronkan langsung dengan category **${parent.name}**.`;
      }
    }

    if (needsAi && context) {
      const safePrompt = requireNonEmptyText(
        prompt,
        input.isCategory ? 'Deskripsi edit category' : 'Deskripsi edit channel',
        2000,
      );
      const validRoleIds = new Set([context.everyoneRoleId, ...context.roles.map((r) => r.id)]);

      if (input.isCategory) {
        const editPrompt = buildChannelEditContextPrompt(safePrompt, existing, null);
        const planned = (await this.planner.planCategories(editPrompt, context))[0];
        if (planned) {
          const shouldRename = Boolean(input.name?.trim()) || RENAME_OR_EMOJI_PATTERN.test(safePrompt);
          if (shouldRename) {
            const baseCat = input.name?.trim() || planned.name;
            const candidate = formatFixedCategoryName(requireNonEmptyText(baseCat, 'Nama category', 100));
            if (candidate !== existing.name) nextName = candidate;
          }
          if (!nextOverwrites && planned.overwrites.length > 0) {
            nextOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
          }
          reasoning = planned.reasoning;
        }
      } else {
        const parentSummary = existing.parentId
          ? await this.gateway.getChannelSummary(input.guildId, existing.parentId).catch(() => null)
          : null;
        const editPrompt = buildChannelEditContextPrompt(safePrompt, existing, parentSummary);
        const planned = (await this.planner.planChannels(editPrompt, context))[0];
        if (planned) {
          const shouldRename =
            Boolean(input.name?.trim()) ||
            Boolean(input.emoji?.trim()) ||
            RENAME_OR_EMOJI_PATTERN.test(safePrompt);
          if (shouldRename) {
            const baseCh = input.name?.trim() || planned.name || existing.name;
            const chosenEmoji = sanitizeSingleEmoji(input.emoji) ?? planned.emoji;
            const candidate = formatFixedChannelName(
              requireNonEmptyText(baseCh, 'Nama channel', 100),
              chosenEmoji,
              existing.kind,
            );
            if (candidate !== existing.name) nextName = candidate;
          }

          if (
            input.topic === null &&
            TOPIC_INTENT_PATTERN.test(safePrompt) &&
            (existing.kind === 'text' || existing.kind === 'announcement')
          ) {
            nextTopic = planned.topic ? planned.topic.trim().slice(0, 1024) : null;
          }

          if (
            nextParentId === undefined &&
            CATEGORY_KEYWORD_PATTERN.test(safePrompt) &&
            planned.parentId
          ) {
            nextParentId = planned.parentId;
          }

          if (!nextOverwrites) {
            if (planned.syncCategory) {
              const syncParentId =
                nextParentId === null ? null : (nextParentId ?? planned.parentId ?? existing.parentId);
              if (!syncParentId) {
                throw new ValidationError(
                  'Channel ini belum masuk ke dalam category untuk disinkronkan aksesnya.',
                );
              }
              const targetParent =
                syncParentId === parentSummary?.channelId && parentSummary
                  ? parentSummary
                  : await this.gateway.getChannelSummary(input.guildId, syncParentId);
              nextOverwrites = targetParent.overwrites ?? [];
            } else if (planned.overwrites.length > 0) {
              nextOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
            }
          }
          reasoning = planned.reasoning;
        }
      }
    } else if (input.name?.trim() || input.emoji?.trim()) {
      if (input.isCategory) {
        const cleanCat = requireNonEmptyText(input.name ?? '', 'Nama category', 100);
        const candidate = formatFixedCategoryName(cleanCat);
        if (candidate !== existing.name) nextName = candidate;
      } else {
        const baseName = input.name?.trim()
          ? requireNonEmptyText(input.name, 'Nama channel', 100)
          : existing.name;
        const explicitEmoji = input.emoji?.trim() ? sanitizeSingleEmoji(input.emoji) : null;
        if (input.emoji?.trim() && !explicitEmoji) {
          throw new ValidationError('Opsi `emoji` harus berupa emoji Unicode standar.');
        }
        const chosenEmoji =
          explicitEmoji ??
          sanitizeSingleEmoji(baseName) ??
          (await this.resolveEmoji(baseName, existing.kind as Exclude<ChannelKind, 'category'>));
        const candidate = formatFixedChannelName(baseName, chosenEmoji, existing.kind);
        if (candidate !== existing.name) nextName = candidate;
      }
    }

    if (input.topic !== null) {
      if (existing.kind === 'voice' || existing.kind === 'category') {
        throw new ValidationError('Topik hanya didukung untuk channel Text/Announcement/Forum.');
      }
      const trimmedTopic = input.topic.trim();
      nextTopic = /^(reset|clear|hapus)$/i.test(trimmedTopic) ? null : trimmedTopic.slice(0, 1024);
    }

    const updated = await this.gateway.editChannel({
      guildId: input.guildId,
      channelId: input.channelId,
      name: nextName,
      parentId: input.isCategory ? undefined : nextParentId,
      topic: nextTopic,
      overwrites: nextOverwrites,
    });

    return { channel: updated, reasoning };
  }

  private async createFromPrompt(
    input: CreateChannelCommandInput,
    prompt: string,
  ): Promise<CreateChannelsOutcome> {
    const safePrompt = requireNonEmptyText(
      prompt,
      input.isCategory ? 'Deskripsi category' : 'Deskripsi channel',
      2000,
    );
    const context = await this.gateway.getGuildStructureContext(input.guildId);
    const validRoleIds = new Set([context.everyoneRoleId, ...context.roles.map((r) => r.id)]);
    const validCategoryIds = new Set(context.categories.map((c) => c.id));
    const manualOverwrites = buildChannelOverwrites({
      everyoneRoleId: input.everyoneRoleId,
      preset: input.preset,
      targetRoleId: input.targetRoleId,
      allowRaw: input.allowRaw,
      denyRaw: input.denyRaw,
    });

    const isTempVoicePrompt = TEMP_VOICE_INTENT_PATTERN.test(safePrompt);

    if (input.isCategory) {
      const plannedItems = await this.planner.planCategories(safePrompt, context);
      const channels: CreatedChannelResult[] = [];
      const reasonings: string[] = [];
      const allowChildChannels = CHANNEL_KEYWORD_PATTERN.test(safePrompt);
      let tempVoiceSetup: TempVoiceCreateSetup | null = null;

      for (const planned of plannedItems) {
        if (channels.length >= MAX_TOTAL_CREATED) break;

        const rawCatName = requireNonEmptyText(
          plannedItems.length === 1 && input.name ? input.name : planned.name,
          'Nama category',
          100,
        );
        const name = formatFixedCategoryName(rawCatName);
        const aiOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
        const categoryOverwrites = manualOverwrites.length > 0 ? manualOverwrites : aiOverwrites;
        const createdCategory = await this.gateway.createChannel({
          guildId: input.guildId,
          name,
          kind: 'category',
          parentId: null,
          topic: null,
          overwrites: categoryOverwrites,
        });
        channels.push(createdCategory);
        reasonings.push(planned.reasoning);

        const groupCandidates: Array<{
          created: CreatedChannelResult;
          role: PlannedTempVoiceRole | null;
          rawName: string;
        }> = [];

        if (allowChildChannels) {
          for (const child of planned.channels) {
            if (channels.length >= MAX_TOTAL_CREATED) break;

            const rawChildName = requireNonEmptyText(child.name, 'Nama channel', 100);
            const childName = formatFixedChannelName(rawChildName, child.emoji, child.kind);
            const childTopic =
              (child.kind === 'text' || child.kind === 'announcement') && child.topic?.trim()
                ? child.topic.trim().slice(0, 1024)
                : null;
            const plannedChildOverwrites = sanitizePlannedOverwrites(child.overwrites, validRoleIds);
            const baseChildOverwrites =
              manualOverwrites.length > 0 || plannedChildOverwrites.length === 0
                ? categoryOverwrites
                : plannedChildOverwrites;
            const isControlChild =
              child.kind === 'text' &&
              (child.tempVoiceRole === 'control' ||
                (isTempVoicePrompt && CONTROL_NAME_PATTERN.test(rawChildName)));
            const childOverwrites =
              isControlChild && plannedChildOverwrites.length === 0 && manualOverwrites.length === 0
                ? buildControlReadOnlyOverwrites(input.everyoneRoleId, baseChildOverwrites)
                : baseChildOverwrites;

            const createdChild = await this.gateway.createChannel({
              guildId: input.guildId,
              name: childName,
              kind: child.kind,
              parentId: createdCategory.channelId,
              topic: childTopic,
              overwrites: childOverwrites,
            });
            channels.push(createdChild);
            groupCandidates.push({
              created: createdChild,
              role: child.tempVoiceRole ?? null,
              rawName: rawChildName,
            });
          }
        }

        if (!tempVoiceSetup) {
          tempVoiceSetup = await this.finalizeTempVoiceGroup({
            guildId: input.guildId,
            everyoneRoleId: input.everyoneRoleId,
            categoryId: createdCategory.channelId,
            baseOverwrites: categoryOverwrites,
            isTempVoicePrompt,
            allowFallbackHub: isTempVoicePrompt,
            candidates: groupCandidates,
            channels,
          });
        }
      }

      return { channels, reasonings, tempVoiceSetup };
    }

    const plannedItems = await this.planner.planChannels(safePrompt, context);
    const channels: CreatedChannelResult[] = [];
    const reasonings: string[] = [];
    const allowAiParent = CATEGORY_KEYWORD_PATTERN.test(safePrompt);
    const channelCandidates: Array<{
      created: CreatedChannelResult;
      role: PlannedTempVoiceRole | null;
      rawName: string;
      overwrites: PermissionOverwriteSpec[];
    }> = [];

    for (const planned of plannedItems) {
      const kind: ChannelKind = input.kind ?? planned.kind;
      const rawName = requireNonEmptyText(
        plannedItems.length === 1 && input.name ? input.name : planned.name,
        'Nama channel',
        100,
      );
      const name = formatFixedChannelName(rawName, planned.emoji, kind);
      const resolvedParent =
        input.parentId ??
        (allowAiParent && planned.parentId && validCategoryIds.has(planned.parentId)
          ? planned.parentId
          : null);
      const rawTopic = input.topic ?? planned.topic;
      const topic =
        (kind === 'text' || kind === 'announcement') && rawTopic?.trim()
          ? rawTopic.trim().slice(0, 1024)
          : null;
      const aiOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
      const syncedParentOverwrites =
        manualOverwrites.length === 0 &&
        resolvedParent &&
        (planned.syncCategory || aiOverwrites.length === 0)
          ? ((await this.gateway.getChannelSummary(input.guildId, resolvedParent).catch(() => null))
              ?.overwrites ?? [])
          : [];
      const baseOverwrites =
        manualOverwrites.length > 0
          ? manualOverwrites
          : planned.syncCategory || aiOverwrites.length === 0
            ? syncedParentOverwrites
            : aiOverwrites;
      const isControlChannel =
        kind === 'text' &&
        (planned.tempVoiceRole === 'control' ||
          (isTempVoicePrompt && CONTROL_NAME_PATTERN.test(rawName)));
      const resolvedOverwrites =
        isControlChannel && manualOverwrites.length === 0 && aiOverwrites.length === 0
          ? buildControlReadOnlyOverwrites(input.everyoneRoleId, baseOverwrites)
          : baseOverwrites;

      const created = await this.gateway.createChannel({
        guildId: input.guildId,
        name,
        kind,
        parentId: resolvedParent,
        topic,
        overwrites: resolvedOverwrites,
      });

      channels.push(created);
      reasonings.push(planned.reasoning);
      channelCandidates.push({
        created,
        role: planned.tempVoiceRole ?? null,
        rawName,
        overwrites: baseOverwrites,
      });
    }

    const tempVoiceSetup = await this.finalizeTempVoiceGroup({
      guildId: input.guildId,
      everyoneRoleId: input.everyoneRoleId,
      categoryId: channelCandidates[0]?.created.parentId ?? input.parentId,
      baseOverwrites: channelCandidates[0]?.overwrites ?? manualOverwrites,
      isTempVoicePrompt,
      allowFallbackHub: false,
      candidates: channelCandidates,
      channels,
    });

    return { channels, reasonings, tempVoiceSetup };
  }

  private async finalizeTempVoiceGroup(params: {
    guildId: string;
    everyoneRoleId: string;
    categoryId: string | null;
    baseOverwrites: readonly PermissionOverwriteSpec[];
    isTempVoicePrompt: boolean;
    allowFallbackHub: boolean;
    candidates: Array<{
      created: CreatedChannelResult;
      role: PlannedTempVoiceRole | null;
      rawName: string;
    }>;
    channels: CreatedChannelResult[];
  }): Promise<TempVoiceCreateSetup | null> {
    let hub =
      params.candidates.find((c) => c.role === 'hub' && c.created.kind === 'voice')?.created ??
      params.candidates.find(
        (c) =>
          c.created.kind === 'voice' &&
          params.isTempVoicePrompt &&
          HUB_NAME_PATTERN.test(c.rawName),
      )?.created ??
      (params.isTempVoicePrompt
        ? params.candidates.find((c) => c.created.kind === 'voice')?.created
        : undefined);

    if (!hub && params.allowFallbackHub && params.channels.length < MAX_TOTAL_CREATED) {
      hub = await this.gateway.createChannel({
        guildId: params.guildId,
        name: formatFixedChannelName('join to create', '➕', 'voice'),
        kind: 'voice',
        parentId: params.categoryId,
        topic: null,
        overwrites: [...params.baseOverwrites],
      });
      params.channels.push(hub);
    }

    if (!hub) return null;

    let control =
      params.candidates.find((c) => c.role === 'control' && c.created.kind === 'text')?.created ??
      params.candidates.find(
        (c) => c.created.kind === 'text' && CONTROL_NAME_PATTERN.test(c.rawName),
      )?.created;

    if (!control && params.channels.length < MAX_TOTAL_CREATED) {
      control = await this.gateway.createChannel({
        guildId: params.guildId,
        name: formatFixedChannelName('voice control', '🎛️', 'text'),
        kind: 'text',
        parentId: hub.parentId ?? params.categoryId,
        topic: 'Panel kontrol Temp Voice — klik tombol di bawah saat berada di voice room.',
        overwrites: buildControlReadOnlyOverwrites(params.everyoneRoleId, params.baseOverwrites),
      });
      params.channels.push(control);
    }

    if (!control) return null;

    return {
      categoryId: hub.parentId ?? params.categoryId,
      hubChannelId: hub.channelId,
      controlChannelId: control.channelId,
    };
  }

  private async resolveEmoji(
    name: string,
    kind: Exclude<ChannelKind, 'category'>,
  ): Promise<string> {
    try {
      if (this.planner.pickChannelEmoji) {
        const picked = await this.planner.pickChannelEmoji(name, kind);
        if (picked) return picked;
      }
    } catch {
      // Fallback to deterministic keyword emoji when AI key is absent or unavailable.
    }
    return inferChannelEmoji(name, kind);
  }
}
