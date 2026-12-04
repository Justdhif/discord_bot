import {
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { formatKickEmbed } from '../formatters/admin.formatter.js';
import { formatVerifySuccessEmbed } from '../formatters/member.formatter.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import type { BotCommand } from './command-types.js';

const builder = new SlashCommandBuilder()
  .setName('kick')
  .setDescription('Keluarkan member dari server')
  .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) =>
    opt.setName('member').setDescription('Member yang akan di-kick').setRequired(true),
  )
  .addStringOption((opt) =>
    opt.setName('reason').setDescription('Alasan kick (opsional)').setMaxLength(512),
  );

export const kickCommand: BotCommand = {
  name: 'kick',
  toJSON: () => builder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const target = interaction.options.getUser('member', true);
    const reasonInput = interaction.options.getString('reason');

    await interaction.deferReply();
    const [{ reason }, visuals] = await Promise.all([
      useCases.moderateMember.kick({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        targetId: target.id,
        reason: reasonInput,
      }),
      buildGatewayPublicVisuals(interaction, useCases.configureGuild),
    ]);

    await interaction.editReply({
      embeds: [
        formatKickEmbed(target.tag, target.id, interaction.user.id, reason, visuals),
      ],
    });
  },
};

export function parseVerifyMessageTarget(
  raw: string | null | undefined,
  fallbackChannelId: string | null,
): { channelId: string; messageId: string } | null {
  if (!raw || raw.trim().length === 0) return null;
  const trimmed = raw.trim();
  const linkMatch = trimmed.match(
    /^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/\d+\/(\d{17,21})\/(\d{17,21})(?:\/)?$/i,
  );
  if (linkMatch) {
    return { channelId: linkMatch[1]!, messageId: linkMatch[2]! };
  }
  if (/^\d{17,21}$/.test(trimmed) && fallbackChannelId) {
    return { channelId: fallbackChannelId, messageId: trimmed };
  }
  throw new ValidationError(
    'Format `message` tidak valid. Masukkan ID pesan atau link pesan Discord.',
  );
}

const verifyBuilder = new SlashCommandBuilder()
  .setName('verify')
  .setDescription('Verifikasi member, pasang role verifikasi, dan beri reaction ✅ (Admin/Staff)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) =>
    opt.setName('user').setDescription('Member yang akan diverifikasi').setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('message')
      .setDescription('ID atau link pesan member untuk diberi reaction ✅ (opsional)')
      .setMaxLength(200)
      .setRequired(false),
  );

export const verifyCommand: BotCommand = {
  name: 'verify',
  toJSON: () => verifyBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const target = interaction.options.getUser('user', true);
    if (target.bot) {
      throw new ValidationError('Bot tidak memerlukan verifikasi member.');
    }
    const msgTarget = parseVerifyMessageTarget(
      interaction.options.getString('message'),
      interaction.channelId,
    );

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await useCases.verifyMember.verify(interaction.guildId, target.id);
    await useCases.manageRoleNicknames.syncMember(interaction.guildId, target.id).catch(() => {});

    let reacted = false;
    if (msgTarget) {
      const channel = await interaction.guild.channels.fetch(msgTarget.channelId).catch(() => null);
      if (channel && channel.isTextBased()) {
        await channel.messages.react(msgTarget.messageId, '✅').then(() => {
          reacted = true;
        }).catch(() => {});
      }
    }

    await interaction.editReply({
      embeds: [formatVerifySuccessEmbed(target.id, result, reacted)],
    });
  },
};

export const verifyMessageContextBuilder = new ContextMenuCommandBuilder()
  .setName('Verify')
  .setType(ApplicationCommandType.Message)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild);
