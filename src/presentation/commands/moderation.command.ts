import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { formatKickEmbed } from '../formatters/admin.formatter.js';
import {
  buildGatewayPublicVisuals,
  getGatewayBannerVideoFiles,
} from '../theme/bot-theme.js';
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
      buildGatewayPublicVisuals(interaction),
    ]);

    await interaction.editReply({
      embeds: [
        formatKickEmbed(target.tag, target.id, interaction.user.id, reason, visuals),
      ],
    });
    await interaction.followUp({ files: getGatewayBannerVideoFiles(visuals) });
  },
};
