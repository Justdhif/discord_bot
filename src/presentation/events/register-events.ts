import {
  AttachmentBuilder,
  type ButtonInteraction,
  type Client,
  Events,
  type Interaction,
  type MessageReaction,
  type MessageCreateOptions,
  type MessagePayload,
  MessageFlags,
  type PartialMessageReaction,
  type PartialUser,
  type StringSelectMenuInteraction,
  type User,
} from 'discord.js';
import { resolveGuildAttachmentLimitBytes } from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { assertCommandAllowed } from '../../application/validation/command-access.js';
import type { InviteCache } from '../../infrastructure/discord/invite-cache.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import { COMMAND_MAP } from '../commands/command-registry.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatSelfRolePanelMessage,
  SELF_ROLE_BUTTON_PREFIX,
  SELF_ROLE_SELECT_ID,
  STATS_BUILDER_PREFIX,
} from '../formatters/admin.formatter.js';
import {
  addSelfRolePanelReactions,
  prepareRolePanelFromModal,
  ROLE_PANEL_MODAL_ID,
} from '../helpers/role-panel-handler.js';
import {
  extractModalData,
  handleManageAsyncUpdateComponent,
  handleManageExecuteComponent,
  handleManageModalSubmit,
  isManageAsyncUpdateComponent,
  isManageFastComponent,
  MGMT_PREFIX,
  tryHandleManageFastInteraction,
} from '../helpers/manage-hub-handler.js';
import {
  handleStatsBuilderComponent,
  isStatsUpdateAction,
} from '../helpers/stats-builder-handler.js';
import {
  applyDownloaderSetupCategorySelection,
  buildDownloaderModal,
  DOWNLOADER_PREFIX,
  fetchDownloaderLyrics,
  handleDownloaderModalSubmit,
  isDownloaderLyricsAction,
  isDownloaderLyricsBackAction,
  isDownloaderLyricsCopyAction,
  isDownloaderLyricsModalSubmit,
  isDownloaderModalTrigger,
  isDownloaderSetupApplyAction,
  isDownloaderSetupUpdateAction,
  parseDownloaderLyricsCustomId,
  parseDownloaderSetupApplyCustomId,
  publishGatewayDownloaderPanel,
} from '../helpers/downloader-handler.js';
import {
  applyTempVoiceSetupCategorySelection,
  buildTempVoiceModal,
  handleTempVoiceComponent,
  handleTempVoiceModalSubmit,
  isTempVoiceModalTrigger,
  isTempVoiceSetupApplyAction,
  isTempVoiceSetupUpdateAction,
  parseTempVoiceSetupApplyCustomId,
  publishGatewayTempVoicePanel,
  TEMP_VOICE_PREFIX,
} from '../helpers/temp-voice-handler.js';
import {
  AM_PREFIX,
  buildAmPremiumModal,
  handleAmPremiumModalSubmit,
  isAmPremiumModalTrigger,
} from '../helpers/am-premium-handler.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import {
  formatErrorEmbed,
  formatSuccessEmbed,
} from '../formatters/common.formatter.js';
import {
  formatLeaveMessage,
  formatVerifySuccessEmbed,
  formatWelcomeMessage,
} from '../formatters/member.formatter.js';
import {
  addAttachmentDownloadButton,
  formatDownloaderLyricsCopyMessage,
  formatDownloaderLyricsMessage,
  restoreDownloaderMessageSnapshot,
} from '../formatters/downloader.formatter.js';
import { formatCopyableMessageEmbed } from '../formatters/send-message.formatter.js';
import {
  handleSendMessageModalSubmit,
  SEND_MESSAGE_COPY_ID,
  SEND_MESSAGE_MODAL_ID,
} from '../helpers/send-message-handler.js';
import {
  handleNotifierButton,
  handleNotifierModalSubmit,
  NOTIFIER_PREFIX,
} from '../helpers/notifier-handler.js';
import { formatLevelUpMessage } from '../formatters/progression.formatter.js';

async function sendTextChannelEmbed(
  client: Client,
  channelId: string | null,
  payload: string | MessagePayload | MessageCreateOptions,
): Promise<void> {
  if (!channelId) return;
  const channel = client.channels.cache.get(channelId) ??
    (await client.channels.fetch(channelId).catch(() => null));
  if (!channel || !channel.isSendable()) return;
  await channel.send(payload).catch(() => undefined);
}

async function handleSelfRoleToggle(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  roleIds: string[],
  useCases: AppUseCases,
): Promise<void> {
  if (!interaction.guildId) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const results = await useCases.manageRoles.toggleSelfRole(
    interaction.guildId,
    interaction.user.id,
    interaction.message.id,
    roleIds,
  );
  await useCases.manageRoleNicknames
    .syncMember(interaction.guildId, interaction.user.id)
    .catch(() => {});

  const lines = results.map((item) =>
    item.action === 'added'
      ? `**Diambil:** <@&${item.roleId}>`
      : `**Dilepas:** <@&${item.roleId}>`,
  );

  await interaction.editReply({
    embeds: [formatSuccessEmbed('Roles Updated', lines.join('\n'))],
  });
}

async function handleSelfRoleReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  action: 'added' | 'removed',
  useCases: AppUseCases,
): Promise<void> {
  if (user.bot) return;

  const resolvedReaction = reaction.partial ? await reaction.fetch() : reaction;
  const message = resolvedReaction.message.partial
    ? await resolvedReaction.message.fetch()
    : resolvedReaction.message;
  const guildId = message.guildId;
  const emoji = resolvedReaction.emoji.name;
  if (!guildId || !emoji) return;

  const matched = await useCases.manageRoles.applySelfRoleReaction(
    guildId,
    user.id,
    message.id,
    emoji,
    action,
  );
  if (!matched || action !== 'added') return;

  for (const otherReaction of message.reactions.cache.values()) {
    if (otherReaction.emoji.identifier !== resolvedReaction.emoji.identifier) {
      await otherReaction.users.remove(user.id);
    }
  }
}

async function replyInteractionError(
  interaction: Interaction,
  error: unknown,
): Promise<void> {
  if (!interaction.isRepliable()) return;
  const embed = formatErrorEmbed(error);
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ embeds: [embed] }).catch(() => undefined);
    return;
  }
  await interaction
    .reply({ embeds: [embed], flags: MessageFlags.Ephemeral })
    .catch(() => undefined);
}

export function registerEvents(
  client: Client,
  useCases: AppUseCases,
  inviteCache: InviteCache,
): void {
  client.once(Events.ClientReady, async (readyClient) => {
    try {
      await useCases.manageBotProfile.restorePresence();
    } catch (error) {
      console.error('Failed to restore bot presence:', error);
    }

    for (const guild of readyClient.guilds.cache.values()) {
      await inviteCache.syncGuild(guild);
      await useCases.manageRoles.ensureBotControlRole(guild.id).catch(() => undefined);
    }
    console.log(`Ready as ${readyClient.user.tag} across ${readyClient.guilds.cache.size} guild(s).`);
  });

  client.on(Events.GuildCreate, async (guild) => {
    await inviteCache.syncGuild(guild);
    await useCases.manageRoles.ensureBotControlRole(guild.id).catch(() => undefined);
  });

  client.on(Events.InviteCreate, (invite) => {
    inviteCache.trackCreate(invite);
  });

  client.on(Events.InviteDelete, (invite) => {
    inviteCache.trackDelete(invite);
  });

  client.on(Events.GuildMemberAdd, async (member) => {
    try {
      const inviteMatch = member.user.bot
        ? { inviterId: null, inviteCode: null }
        : await inviteCache.resolveUsedInvite(member.guild);

      const joinResult = await useCases.handleMemberEvents.handleJoin({
        guildId: member.guild.id,
        guildName: member.guild.name,
        memberCount: member.guild.memberCount,
        memberId: member.id,
        username: member.user.username,
        displayName: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ extension: 'png', size: 256 }),
        isBot: member.user.bot,
        inviterId: inviteMatch.inviterId,
        inviteCode: inviteMatch.inviteCode,
        joinedAtMs: Date.now(),
      });

      if (joinResult.welcomeChannelId) {
        await sendTextChannelEmbed(
          client,
          joinResult.welcomeChannelId,
          formatWelcomeMessage(member, joinResult),
        );
      }
    } catch (error) {
      console.error('GuildMemberAdd handler error:', error);
    }
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    try {
      const rolesChanged =
        oldMember.roles.cache.size !== newMember.roles.cache.size ||
        oldMember.roles.cache.some((role) => !newMember.roles.cache.has(role.id));
      if (!rolesChanged) return;
      await useCases.manageRoleNicknames.syncMember(newMember.guild.id, newMember.id);
    } catch (error) {
      console.error('GuildMemberUpdate nickname sync error:', error);
    }
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    try {
      const avatarUrl = member.user.displayAvatarURL({ extension: 'png', size: 256 });
      const leaveResult = await useCases.handleMemberEvents.handleLeave({
        guildId: member.guild.id,
        guildName: member.guild.name,
        memberCount: member.guild.memberCount,
        memberId: member.id,
        username: member.user.username,
        displayName: member.displayName ?? member.user.username,
        avatarUrl,
        isBot: member.user.bot,
      });

      if (leaveResult.leftChannelId) {
        await sendTextChannelEmbed(
          client,
          leaveResult.leftChannelId,
          formatLeaveMessage(
            member.user.tag,
            avatarUrl,
            member.guild.name,
            member.guild.memberCount,
            leaveResult,
          ),
        );
      }
    } catch (error) {
      console.error('GuildMemberRemove handler error:', error);
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || !message.guildId) return;
    try {
      const activity = await useCases.levelMember.recordMessage(message.guildId, message.author.id);
      if (!activity.leveledUp) return;

      const targetChannelId = activity.levelUpChannelId ?? message.channelId;
      await sendTextChannelEmbed(
        client,
        targetChannelId,
        formatLevelUpMessage(message.author.id, activity.newLevel, activity.totalXp),
      );
    } catch (error) {
      console.error('MessageCreate leveling error:', error);
    }
  });

  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    try {
      if (oldState.member?.user.bot || newState.member?.user.bot) return;

      if (oldState.channelId && oldState.channelId !== newState.channelId) {
        const humansLeft = oldState.channel?.members.filter((m) => !m.user.bot).size ?? 0;
        if (humansLeft === 0) {
          await useCases.manageTempVoice.cleanupRoomIfManaged(
            oldState.guild.id,
            oldState.channelId,
          );
        }
      }

      if (newState.channelId && newState.channelId !== oldState.channelId) {
        const config = await useCases.manageTempVoice.getConfig(newState.guild.id);
        if (config && newState.channelId === config.hubChannelId) {
          await useCases.manageTempVoice.handleMemberJoinedHub({
            guildId: newState.guild.id,
            userId: newState.id,
            displayName: newState.member?.displayName ?? newState.member?.user.username ?? 'Voice',
          });
        }
      }
    } catch (error) {
      console.error('VoiceStateUpdate error:', error);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        const command = COMMAND_MAP.get(interaction.commandName);
        if (!command) return;
        assertCommandAllowed({
          userId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS[command.name] ?? null,
          policy: useCases.accessPolicy,
        });
        await command.execute(interaction, useCases);
        return;
      }

      if (interaction.isButton() && interaction.customId === SEND_MESSAGE_COPY_ID) {
        await interaction.reply({
          embeds: [formatCopyableMessageEmbed(interaction.message.content)],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId === SEND_MESSAGE_MODAL_ID) {
        if (!interaction.guildId) return;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const embed = await handleSendMessageModalSubmit({
          guildId: interaction.guildId,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          data: extractModalData(interaction),
          policy: useCases.accessPolicy,
          useCases,
        });
        await interaction.editReply({ embeds: [embed] });
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith(NOTIFIER_PREFIX)) {
        const modal = handleNotifierButton({
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          policy: useCases.accessPolicy,
        });
        if (modal) {
          await interaction.showModal(modal);
          return;
        }
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith(NOTIFIER_PREFIX)) {
        if (!interaction.guildId) return;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const embed = await handleNotifierModalSubmit({
          guildId: interaction.guildId,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          data: extractModalData(interaction),
          useCases,
        });
        await interaction.editReply({ embeds: [embed] });
        return;
      }

      if (
        (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isRoleSelectMenu()) &&
        interaction.customId.startsWith(STATS_BUILDER_PREFIX)
      ) {
        if (!interaction.guild || !interaction.guildId) return;
        const shouldUpdate = isStatsUpdateAction(interaction.customId);
        if (shouldUpdate) {
          await interaction.deferUpdate();
        } else {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        }

        const values = interaction.isButton() ? [] : interaction.values;
        const outcome = await handleStatsBuilderComponent({
          guildId: interaction.guildId,
          guildName: interaction.guild.name,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          values,
          useCases,
        });

        await interaction.editReply({
          embeds: outcome.embeds,
          components: outcome.components ?? [],
        });
        return;
      }

      if (
        (interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu()) &&
        interaction.customId.startsWith(MGMT_PREFIX)
      ) {
        if (!interaction.guild || !interaction.guildId) return;
        const values = interaction.isButton() ? [] : interaction.values;
        if (isManageFastComponent(interaction.customId)) {
          const fast = tryHandleManageFastInteraction({
            actorId: interaction.user.id,
            memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
            customId: interaction.customId,
            values,
            policy: useCases.accessPolicy,
          });
          if (fast?.kind === 'modal') {
            await interaction.showModal(fast.modal);
            return;
          }
          if (fast?.kind === 'update') {
            await interaction.update({ embeds: fast.embeds, components: fast.components });
            return;
          }
        }

        if (isManageAsyncUpdateComponent(interaction.customId)) {
          await interaction.deferUpdate();
          const updated = await handleManageAsyncUpdateComponent({
            guildId: interaction.guildId,
            actorId: interaction.user.id,
            memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
            customId: interaction.customId,
            values,
            messageComponents: interaction.message.components.map((c) => c.toJSON()),
            useCases,
          });
          await interaction.editReply({ embeds: updated.embeds, components: updated.components });
          return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await handleManageExecuteComponent({
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          messageComponents: interaction.message.components.map((c) => c.toJSON()),
          useCases,
        });
        await interaction.editReply({ embeds: result.embeds });
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith(MGMT_PREFIX)) {
        if (!interaction.guild || !interaction.guildId) return;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await handleManageModalSubmit({
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          everyoneRoleId: interaction.guild.roles.everyone.id,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          data: extractModalData(interaction),
          useCases,
        });
        if (result.tempVoiceSetup) {
          const visuals = await buildGatewayPublicVisuals(interaction, useCases.configureGuild);
          await publishGatewayTempVoicePanel({
            guild: interaction.guild,
            setup: result.tempVoiceSetup,
            visuals,
            useCases,
          });
        }
        await interaction.editReply({ embeds: result.embeds });
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId === ROLE_PANEL_MODAL_ID) {
        if (!interaction.guild || !interaction.guildId) return;
        assertCommandAllowed({
          userId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['role-panel'] ?? null,
          policy: useCases.accessPolicy,
        });
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const prepared = await prepareRolePanelFromModal(
          interaction.guildId,
          extractModalData(interaction),
          useCases.manageRoles,
        );
        const targetChannel = await interaction.guild.channels.fetch(prepared.channelId);
        if (!targetChannel || !targetChannel.isSendable()) {
          throw new ValidationError(
            'Channel tujuan tidak valid atau tidak mendukung pengiriman pesan.',
          );
        }

        const visuals = await buildGatewayPublicVisuals(interaction, useCases.configureGuild);
        const sent = await targetChannel.send({
          ...formatSelfRolePanelMessage({
            guildName: interaction.guild.name,
            title: prepared.title,
            description: prepared.description,
            mode: prepared.mode,
            roles: prepared.roles,
            visuals,
          }),
        });
        await useCases.manageRoles.saveSelfRolePanel({
          guildId: interaction.guildId,
          channelId: targetChannel.id,
          messageId: sent.id,
          title: prepared.title,
          description: prepared.description,
          mode: prepared.mode,
          roles: prepared.roles,
        });
        if (prepared.mode === 'single') {
          await addSelfRolePanelReactions(
            interaction.client.rest,
            targetChannel.id,
            sent.id,
            prepared.roles,
          );
        }
        await interaction.editReply({
          embeds: [
            formatSuccessEmbed(
              'Self-Role Panel Posted',
              `Panel **${prepared.title}** (\`${prepared.roles.length}\` role) berhasil dikirim ke <#${targetChannel.id}>.`,
            ),
          ],
        });
        return;
      }

      if (interaction.isChannelSelectMenu() && isTempVoiceSetupUpdateAction(interaction.customId)) {
        if (!interaction.guild || !interaction.guildId) return;
        const panel = applyTempVoiceSetupCategorySelection({
          guildName: interaction.guild.name,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          values: interaction.values,
          policy: useCases.accessPolicy,
        });
        await interaction.update({ embeds: panel.embeds, components: panel.components });
        return;
      }

      if (interaction.isButton() && isTempVoiceSetupApplyAction(interaction.customId)) {
        if (!interaction.guild || !interaction.guildId) return;
        const { categoryId } = parseTempVoiceSetupApplyCustomId({
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          policy: useCases.accessPolicy,
        });
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const setupResult = await useCases.manageTempVoice.setupVoiceChannels({
          guildId: interaction.guildId,
          everyoneRoleId: interaction.guild.roles.everyone.id,
          parentId: categoryId,
          hubName: null,
          controlChannelId: null,
        });
        const visuals = await buildGatewayPublicVisuals(interaction, useCases.configureGuild);
        await publishGatewayTempVoicePanel({
          guild: interaction.guild,
          setup: setupResult,
          visuals,
          useCases,
        });
        await interaction.editReply({
          embeds: [
            formatSuccessEmbed(
              'Temp Voice Ready',
              `Hub <#${setupResult.hubChannelId}> (\`${setupResult.hubName}\`) & panel kontrol di <#${setupResult.controlChannelId}> siap digunakan.`,
            ),
          ],
        });
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith(TEMP_VOICE_PREFIX)) {
        if (!interaction.guild || !interaction.guildId) return;
        if (isTempVoiceModalTrigger(interaction.customId)) {
          const modal = buildTempVoiceModal(interaction.customId);
          if (modal) {
            await interaction.showModal(modal);
            return;
          }
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await handleTempVoiceComponent({
          guildId: interaction.guildId,
          everyoneRoleId: interaction.guild.roles.everyone.id,
          actorId: interaction.user.id,
          customId: interaction.customId,
          useCases,
        });
        await interaction.editReply({ embeds: result.embeds });
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith(TEMP_VOICE_PREFIX)) {
        if (!interaction.guild || !interaction.guildId) return;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await handleTempVoiceModalSubmit({
          guildId: interaction.guildId,
          everyoneRoleId: interaction.guild.roles.everyone.id,
          actorId: interaction.user.id,
          customId: interaction.customId,
          data: extractModalData(interaction),
          useCases,
        });
        await interaction.editReply({ embeds: result.embeds });
        return;
      }

      if (interaction.isChannelSelectMenu() && isDownloaderSetupUpdateAction(interaction.customId)) {
        if (!interaction.guild || !interaction.guildId) return;
        const panel = applyDownloaderSetupCategorySelection({
          guildName: interaction.guild.name,
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          values: interaction.values,
          policy: useCases.accessPolicy,
        });
        await interaction.update({ embeds: panel.embeds, components: panel.components });
        return;
      }

      if (interaction.isButton() && isDownloaderSetupApplyAction(interaction.customId)) {
        if (!interaction.guild || !interaction.guildId) return;
        const { categoryId } = parseDownloaderSetupApplyCustomId({
          actorId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          customId: interaction.customId,
          policy: useCases.accessPolicy,
        });
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const setupResult = await useCases.manageDownloader.setupChannels({
          guildId: interaction.guildId,
          parentId: categoryId,
        });
        const visuals = await buildGatewayPublicVisuals(interaction, useCases.configureGuild);
        await publishGatewayDownloaderPanel({
          guild: interaction.guild,
          setup: setupResult,
          visuals,
          useCases,
        });
        await interaction.editReply({
          embeds: [
            formatSuccessEmbed(
              'Media Downloader Ready',
              `Category <#${setupResult.categoryId}> siap dengan 3 channel khusus:\n• <#${setupResult.spotifyChannelId}> (\`/play\`)\n• <#${setupResult.tiktokChannelId}> (\`/tiktok\`)\n• <#${setupResult.instagramChannelId}> (\`/instagram\`)`,
            ),
          ],
        });
        return;
      }

      if (interaction.isButton() && isDownloaderModalTrigger(interaction.customId)) {
        if (!interaction.guild || !interaction.guildId) return;
        await interaction.showModal(buildDownloaderModal(interaction.customId));
        return;
      }

      if (
        interaction.isButton() &&
        (isDownloaderLyricsAction(interaction.customId) ||
          isDownloaderLyricsBackAction(interaction.customId) ||
          isDownloaderLyricsCopyAction(interaction.customId))
      ) {
        if (!interaction.guild || !interaction.guildId) return;
        const { title, artist } = parseDownloaderLyricsCustomId(interaction.customId);
        if (isDownloaderLyricsCopyAction(interaction.customId)) {
          const lyrics = await fetchDownloaderLyrics(interaction.customId);
          await interaction.reply({
            embeds: [formatDownloaderLyricsCopyMessage(title, lyrics)],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (isDownloaderLyricsBackAction(interaction.customId)) {
          const snapshot = await useCases.manageDownloader.getMessageSnapshot(
            interaction.message.id,
          );
          if (!snapshot) {
            throw new ValidationError(
              'Kartu downloader sudah kedaluwarsa. Jalankan ulang unduhan lagu.',
            );
          }
          const original = restoreDownloaderMessageSnapshot(snapshot);
          await interaction.update({
            content: original.content,
            embeds: original.embeds,
            components: original.components,
            attachments: original.attachments,
          });
          return;
        }
        await useCases.manageDownloader.saveMessageSnapshot(interaction.message.id, {
          content: interaction.message.content || null,
          embeds: interaction.message.embeds.map((embed) => embed.toJSON()),
          components: interaction.message.components.map((component) => component.toJSON()),
          attachments: [...interaction.message.attachments.values()].map((attachment) => ({
            id: attachment.id,
            filename: attachment.name,
            description: attachment.description,
          })),
        });
        const lyrics = await fetchDownloaderLyrics(interaction.customId);
        const view = formatDownloaderLyricsMessage(title, artist, lyrics);
        await interaction.update({
          content: interaction.message.content || null,
          embeds: view.embeds,
          components: view.components,
          attachments: [...interaction.message.attachments.values()].map((attachment) => ({
            id: attachment.id,
            filename: attachment.name,
            description: attachment.description,
          })),
        });
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith(AM_PREFIX)) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await handleAmPremiumModalSubmit({
          customId: interaction.customId,
          data: extractModalData(interaction),
          useCases,
        });
        await interaction.editReply({ embeds: result.embeds });
        return;
      }

      if (interaction.isModalSubmit() && isDownloaderLyricsModalSubmit(interaction.customId)) {
        await interaction.deferUpdate();
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith(DOWNLOADER_PREFIX)) {
        if (!interaction.guild || !interaction.guildId) return;
        await interaction.deferReply();
        const visuals = await buildGatewayPublicVisuals(interaction, useCases.configureGuild);
        const result = await handleDownloaderModalSubmit({
          guildId: interaction.guildId,
          guildName: interaction.guild.name,
          channelId: interaction.channelId,
          customId: interaction.customId,
          data: extractModalData(interaction),
          visuals,
          maxAttachmentBytes: resolveGuildAttachmentLimitBytes(interaction.guild.premiumTier),
          useCases,
        });
        const reply = await interaction.editReply({
          embeds: result.embeds,
          components: result.components,
          files: [
            ...result.files.map((file) =>
              new AttachmentBuilder(
                Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data),
                { name: file.name },
              ),
            ),
          ],
        });
        if (result.attachmentDownloadLabel) {
          const attachmentUrl = reply.attachments.first()?.url;
          if (attachmentUrl) {
            await interaction.editReply({
              components: addAttachmentDownloadButton(
                result.components,
                attachmentUrl,
                result.attachmentDownloadLabel,
              ),
            });
          }
        }
        return;
      }

      if (interaction.isMessageContextMenuCommand() && interaction.commandName === 'Verify') {
        if (!interaction.guildId) return;
        assertCommandAllowed({
          userId: interaction.user.id,
          memberPermissionBits: interaction.memberPermissions?.bitfield ?? null,
          requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS.Verify ?? null,
          policy: useCases.accessPolicy,
        });
        const targetMessage = interaction.targetMessage;
        if (targetMessage.author.bot) {
          throw new ValidationError('Bot tidak memerlukan verifikasi member.');
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await useCases.verifyMember.verify(
          interaction.guildId,
          targetMessage.author.id,
        );
        await useCases.manageRoleNicknames
          .syncMember(interaction.guildId, targetMessage.author.id)
          .catch(() => {});
        let reacted = false;
        await targetMessage
          .react('✅')
          .then(() => {
            reacted = true;
          })
          .catch(() => {});

        await interaction.editReply({
          embeds: [formatVerifySuccessEmbed(targetMessage.author.id, result, reacted)],
        });
        return;
      }

      if (interaction.isButton()) {
        if (isAmPremiumModalTrigger(interaction.customId)) {
          await interaction.showModal(buildAmPremiumModal(interaction.customId));
          return;
        }
        if (interaction.customId.startsWith(SELF_ROLE_BUTTON_PREFIX)) {
          const roleId = interaction.customId.slice(SELF_ROLE_BUTTON_PREFIX.length);
          await handleSelfRoleToggle(interaction, [roleId], useCases);
          return;
        }
      }

      if (interaction.isStringSelectMenu() && interaction.customId === SELF_ROLE_SELECT_ID) {
        await handleSelfRoleToggle(interaction, interaction.values, useCases);
      }
    } catch (error) {
      await replyInteractionError(interaction, error);
    }
  });

  client.on(Events.MessageReactionAdd, (reaction, user) => {
    void handleSelfRoleReaction(reaction, user, 'added', useCases).catch((error: unknown) => {
      console.error('Self-role reaction add failed:', error);
    });
  });

  client.on(Events.MessageReactionRemove, (reaction, user) => {
    void handleSelfRoleReaction(reaction, user, 'removed', useCases).catch((error: unknown) => {
      console.error('Self-role reaction removal failed:', error);
    });
  });
}
