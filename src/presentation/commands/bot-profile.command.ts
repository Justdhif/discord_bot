import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type {
  BotActivityKind,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import {
  formatBotAvatarEmbed,
  formatBotBannerEmbed,
  formatBotNameEmbed,
  formatBotPresenceEmbed,
} from '../formatters/admin.formatter.js';
import { downloadImageInput } from '../helpers/image-upload.js';
import type { BotCommand } from './command-types.js';

const builder = new SlashCommandBuilder()
  .setName('edit-bot')
  .setDescription('Ubah nama, avatar (PP), status/aktivitas, dan banner bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('name')
      .setDescription('Ubah username global bot atau nickname bot di server ini')
      .addStringOption((opt) =>
        opt
          .setName('name')
          .setDescription('Nama baru bot (2-32 karakter untuk global, 1-32 untuk nickname)')
          .setMaxLength(32),
      )
      .addStringOption((opt) =>
        opt
          .setName('scope')
          .setDescription('Target perubahan nama (default: Global Username)')
          .addChoices(
            { name: 'Global Username (semua server)', value: 'global' },
            { name: 'Server Nickname (server ini saja)', value: 'nickname' },
          ),
      )
      .addBooleanOption((opt) =>
        opt
          .setName('reset')
          .setDescription('Reset nickname server ke nama asli bot (khusus scope nickname)'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('avatar')
      .setDescription('Ubah foto profil (PP) global bot')
      .addAttachmentOption((opt) =>
        opt
          .setName('image')
          .setDescription('Upload gambar PP baru (PNG/JPG/WEBP/GIF, maks 4 MB)'),
      )
      .addStringOption((opt) =>
        opt.setName('url').setDescription('Atau masukkan URL langsung gambar https://...'),
      )
      .addBooleanOption((opt) =>
        opt.setName('reset').setDescription('Kembalikan PP bot ke default Discord'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('status')
      .setDescription('Ubah status online dan teks aktivitas bot')
      .addStringOption((opt) =>
        opt
          .setName('status')
          .setDescription('Status kehadiran bot')
          .addChoices(
            { name: 'Online', value: 'online' },
            { name: 'Idle', value: 'idle' },
            { name: 'Do Not Disturb', value: 'dnd' },
            { name: 'Invisible (Offline)', value: 'invisible' },
          ),
      )
      .addStringOption((opt) =>
        opt
          .setName('activity_type')
          .setDescription('Jenis aktivitas bot (Playing / Listening / Watching / Competing / Custom)')
          .addChoices(
            { name: 'Playing', value: 'playing' },
            { name: 'Listening', value: 'listening' },
            { name: 'Watching', value: 'watching' },
            { name: 'Competing', value: 'competing' },
            { name: 'Custom Status', value: 'custom' },
          ),
      )
      .addStringOption((opt) =>
        opt
          .setName('activity_text')
          .setDescription('Teks aktivitas status bot (maks 128 karakter)')
          .setMaxLength(128),
      )
      .addBooleanOption((opt) =>
        opt.setName('clear_activity').setDescription('Hapus teks aktivitas dari status bot'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('banner')
      .setDescription('Ubah banner profil global bot')
      .addAttachmentOption((opt) =>
        opt
          .setName('image')
          .setDescription('Upload gambar banner baru (PNG/JPG/WEBP/GIF, maks 4 MB)'),
      )
      .addStringOption((opt) =>
        opt.setName('url').setDescription('Atau masukkan URL langsung gambar https://...'),
      )
      .addBooleanOption((opt) =>
        opt.setName('reset').setDescription('Hapus banner profil bot'),
      ),
  );

export const editBotCommand: BotCommand = {
  name: 'edit-bot',
  toJSON: () => builder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const sub = interaction.options.getSubcommand(true);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (sub === 'name') {
      const scope = (interaction.options.getString('scope') ?? 'global') as 'global' | 'nickname';
      const name = interaction.options.getString('name');
      const reset = interaction.options.getBoolean('reset') ?? false;

      const result = await useCases.manageBotProfile.updateName({
        guildId: interaction.guildId,
        scope,
        name,
        reset,
      });

      await interaction.editReply({
        embeds: [formatBotNameEmbed(result.scope, result.name, interaction.guild.name)],
      });
      return;
    }

    if (sub === 'avatar') {
      const reset = interaction.options.getBoolean('reset') ?? false;
      const imageAttachment = interaction.options.getAttachment('image');
      const imageUrl = interaction.options.getString('url');

      const imageData = reset
        ? null
        : await downloadImageInput(imageAttachment, imageUrl, {
            label: 'avatar',
            allowGif: true,
          });

      const result = await useCases.manageBotProfile.updateAvatar({
        imageData,
        reset,
      });

      await interaction.editReply({
        embeds: [formatBotAvatarEmbed(result.avatarUrl, result.reset)],
      });
      return;
    }

    if (sub === 'status') {
      const status = interaction.options.getString('status') as BotPresenceStatus | null;
      const activityType = interaction.options.getString('activity_type') as BotActivityKind | null;
      const activityText = interaction.options.getString('activity_text');
      const clearActivity = interaction.options.getBoolean('clear_activity') ?? false;

      const result = await useCases.manageBotProfile.updatePresence({
        status,
        activityType,
        activityText,
        clearActivity,
      });

      await interaction.editReply({
        embeds: [formatBotPresenceEmbed(result)],
      });
      return;
    }

    const reset = interaction.options.getBoolean('reset') ?? false;
    const imageAttachment = interaction.options.getAttachment('image');
    const imageUrl = interaction.options.getString('url');

    const imageData = reset
      ? null
      : await downloadImageInput(imageAttachment, imageUrl, {
          label: 'banner',
          allowGif: true,
        });

    const result = await useCases.manageBotProfile.updateBanner({
      imageData,
      reset,
    });

    await interaction.editReply({
      embeds: [formatBotBannerEmbed(result.bannerUrl, result.reset)],
    });
  },
};
