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
