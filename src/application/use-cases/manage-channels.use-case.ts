import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  ChannelKind,
  CleanupChannelsResult,
  CleanupScope,
  CreatedChannelResult,
  DiscordGateway,
} from '../../domain/services/discord-gateway.js';
import type { StructurePlanner } from '../../domain/services/structure-planner.js';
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

export interface CreateChannelsOutcome {
  channels: CreatedChannelResult[];
  reasonings: string[];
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

const CATEGORY_KEYWORD_PATTERN = /\b(category|kategori)\b/i;
const CHANNEL_KEYWORD_PATTERN = /\b(channel|channels|text|voice|vc|forum|announcement)\b/i;
const MAX_TOTAL_CREATED = 15;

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
    const overwrites = buildChannelOverwrites({
      everyoneRoleId: input.everyoneRoleId,
      preset: input.preset,
      targetRoleId: input.targetRoleId,
      allowRaw: input.allowRaw,
      denyRaw: input.denyRaw,
    });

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

  async edit(input: EditChannelCommandInput): Promise<EditChannelOutcome> {
    const prompt = input.descriptionPrompt?.trim() ?? '';
    const hasManualAccess =
      input.preset !== null || Boolean(input.allowRaw?.trim()) || Boolean(input.denyRaw?.trim());
    const hasChange =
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

    const existing = await this.gateway.getChannelSummary(input.guildId, input.channelId);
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

    if (prompt.length > 0) {
      const safePrompt = requireNonEmptyText(
        prompt,
        input.isCategory ? 'Deskripsi edit category' : 'Deskripsi edit channel',
        2000,
      );
      const context = await this.gateway.getGuildStructureContext(input.guildId);
      const validRoleIds = new Set([context.everyoneRoleId, ...context.roles.map((r) => r.id)]);

      if (input.isCategory) {
        const planned = (await this.planner.planCategories(safePrompt, context))[0];
        if (planned) {
          const baseCat = input.name?.trim() || planned.name;
          nextName = formatFixedCategoryName(requireNonEmptyText(baseCat, 'Nama category', 100));
          if (!nextOverwrites && planned.overwrites.length > 0) {
            nextOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
          }
          reasoning = planned.reasoning;
        }
      } else {
        const planned = (await this.planner.planChannels(safePrompt, context))[0];
        if (planned) {
          const baseCh = input.name?.trim() || planned.name;
          const chosenEmoji = sanitizeSingleEmoji(input.emoji) ?? planned.emoji;
          nextName = formatFixedChannelName(
            requireNonEmptyText(baseCh, 'Nama channel', 100),
            chosenEmoji,
            existing.kind,
          );
          if (input.topic === null && planned.topic && (existing.kind === 'text' || existing.kind === 'announcement')) {
            nextTopic = planned.topic.trim().slice(0, 1024);
          }
          if (
            nextParentId === undefined &&
            CATEGORY_KEYWORD_PATTERN.test(safePrompt) &&
            planned.parentId
          ) {
            nextParentId = planned.parentId;
          }
          if (!nextOverwrites && planned.overwrites.length > 0) {
            nextOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
          }
          reasoning = planned.reasoning;
        }
      }
    } else if (input.name?.trim() || input.emoji?.trim()) {
      if (input.isCategory) {
        const cleanCat = requireNonEmptyText(input.name ?? '', 'Nama category', 100);
        nextName = formatFixedCategoryName(cleanCat);
      } else {
        const baseName = input.name?.trim()
          ? requireNonEmptyText(input.name, 'Nama channel', 100)
          : existing.name;
        const explicitEmoji = input.emoji?.trim() ? sanitizeSingleEmoji(input.emoji) : null;
        if (input.emoji?.trim() && !explicitEmoji) {
          throw new ValidationError('Opsi `emoji` harus berupa emoji Unicode standar.');
        }
        const chosenEmoji = explicitEmoji ?? (await this.resolveEmoji(baseName, existing.kind as Exclude<ChannelKind, 'category'>));
        nextName = formatFixedChannelName(baseName, chosenEmoji, existing.kind);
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

    if (input.isCategory) {
      const plannedItems = await this.planner.planCategories(safePrompt, context);
      const channels: CreatedChannelResult[] = [];
      const reasonings: string[] = [];
      const allowChildChannels = CHANNEL_KEYWORD_PATTERN.test(safePrompt);

      for (const planned of plannedItems) {
        if (channels.length >= MAX_TOTAL_CREATED) break;

        const rawCatName = requireNonEmptyText(
          plannedItems.length === 1 && input.name ? input.name : planned.name,
          'Nama category',
          100,
        );
        const name = formatFixedCategoryName(rawCatName);
        const aiOverwrites = sanitizePlannedOverwrites(planned.overwrites, validRoleIds);
        const createdCategory = await this.gateway.createChannel({
          guildId: input.guildId,
          name,
          kind: 'category',
          parentId: null,
          topic: null,
          overwrites: manualOverwrites.length > 0 ? manualOverwrites : aiOverwrites,
        });
        channels.push(createdCategory);
        reasonings.push(planned.reasoning);

        if (!allowChildChannels) continue;

        for (const child of planned.channels) {
          if (channels.length >= MAX_TOTAL_CREATED) break;

          const rawChildName = requireNonEmptyText(child.name, 'Nama channel', 100);
          const childName = formatFixedChannelName(rawChildName, child.emoji, child.kind);
          const childTopic =
            (child.kind === 'text' || child.kind === 'announcement') && child.topic?.trim()
              ? child.topic.trim().slice(0, 1024)
              : null;
          const childOverwrites =
            manualOverwrites.length > 0
              ? []
              : sanitizePlannedOverwrites(child.overwrites, validRoleIds);

          const createdChild = await this.gateway.createChannel({
            guildId: input.guildId,
            name: childName,
            kind: child.kind,
            parentId: createdCategory.channelId,
            topic: childTopic,
            overwrites: childOverwrites,
          });
          channels.push(createdChild);
        }
      }

      return { channels, reasonings };
    }

    const plannedItems = await this.planner.planChannels(safePrompt, context);
    const channels: CreatedChannelResult[] = [];
    const reasonings: string[] = [];

    const allowAiParent = CATEGORY_KEYWORD_PATTERN.test(safePrompt);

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

      const created = await this.gateway.createChannel({
        guildId: input.guildId,
        name,
        kind,
        parentId: resolvedParent,
        topic,
        overwrites: manualOverwrites.length > 0 ? manualOverwrites : aiOverwrites,
      });

      channels.push(created);
      reasonings.push(planned.reasoning);
    }

    return { channels, reasonings };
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
