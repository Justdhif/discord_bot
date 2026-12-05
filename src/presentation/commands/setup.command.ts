import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { DEFAULT_STATS_METRICS } from '../../application/validation/server-stats-metrics.js';
import type { GreetingSlot } from '../../domain/entities/daily-greeting.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { ServerStatMetric } from '../../domain/services/discord-gateway.js';
import type { RoleNicknameTagSource } from '../../application/use-cases/manage-role-nicknames.use-case.js';
import type { NicknameTagPosition } from '../../domain/entities/role-nickname.js';
import {
  formatEmbedBannerUpdatedEmbed,
  formatRoleNicknameListEmbed,
  formatRoleNicknameRemovedEmbed,
  formatRoleNicknameRuleEmbed,
  formatSetupStatusEmbed,
  formatStatsBuilderMessage,
  formatTempVoiceSetupBuilderMessage,
} from '../formatters/admin.formatter.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import { formatDailyGreetingConfigEmbed } from '../formatters/greeting.formatter.js';
import { formatDownloaderSetupBuilderMessage } from '../formatters/downloader.formatter.js';
import { formatVerifyPanelMessage } from '../formatters/member.formatter.js';
import { formatAmPremiumPanelMessage } from '../formatters/am-premium.formatter.js';
import { sendGreetingBannerMessage } from '../helpers/daily-greeting-dispatcher.js';
import { publishGatewayDownloaderPanel } from '../helpers/downloader-handler.js';
import { publishGatewayTempVoicePanel } from '../helpers/temp-voice-handler.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import type { BotCommand } from './command-types.js';

const setupVerifyBuilder = new SlashCommandBuilder()
  .setName('setup-verify')
  .setDescription('Pasang panel verifikasi member dengan tombol instan')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel tempat panel verifikasi dikirim')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true),
  )
  .addRoleOption((opt) =>
    opt
      .setName('role')
      .setDescription('Role yang diberikan setelah member terverifikasi')
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt.setName('title').setDescription('Judul panel verifikasi (opsional)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt
      .setName('description')
      .setDescription('Deskripsi panel verifikasi (opsional)')
      .setMaxLength(1000),
  );

const setupStatsBuilder = new SlashCommandBuilder()
  .setName('setup-stats')
  .setDescription('Buka panel pemilih metrik Server Stats (bots, role, tanpa role, dll)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((opt) =>
    opt
      .setName('role')
      .setDescription('Role target opsional untuk metrik Role Holders'),
  );

const updateStatsBuilder = new SlashCommandBuilder()
  .setName('update-stats')
  .setDescription('Perbarui counter voice channel Server Stats')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

const setupStatusBuilder = new SlashCommandBuilder()
  .setName('setup-status')
  .setDescription('Lihat konfigurasi fitur bot saat ini')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

const setupVoiceBuilder = new SlashCommandBuilder()
  .setName('setup-voice')
  .setDescription('Setup kategori, Join-to-Create hub, dan panel kontrol Temp Voice')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Kategori target (opsional, buat baru jika kosong)')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(false),
  )
  .addStringOption((opt) =>
    opt
      .setName('hub_name')
      .setDescription('Nama voice hub Join-to-Create (opsional)')
      .setMaxLength(80)
      .setRequired(false),
  )
  .addChannelOption((opt) =>
    opt
      .setName('control_channel')
      .setDescription('Channel kontrol panel Temp Voice (opsional, buat baru jika kosong)')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(false),
  );

const setupGreetingBuilder = new SlashCommandBuilder()
  .setName('setup-greeting')
  .setDescription('Atur jadwal salam pagi & malam otomatis beserta banner')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel tujuan pengiriman salam pagi & malam')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false),
  )
  .addStringOption((opt) =>
    opt
      .setName('morning_time')
      .setDescription('Jam salam pagi format HH:mm (contoh: 06:00)')
      .setMaxLength(5)
      .setRequired(false),
  )
  .addStringOption((opt) =>
    opt
      .setName('night_time')
      .setDescription('Jam salam malam format HH:mm (contoh: 21:00)')
      .setMaxLength(5)
      .setRequired(false),
  )
  .addStringOption((opt) =>
    opt
      .setName('timezone')
      .setDescription('Timezone (default Asia/Jakarta, bisa WIB/WITA/WIT atau IANA)')
      .setMaxLength(64)
      .setRequired(false),
  )
  .addBooleanOption((opt) =>
    opt
      .setName('enabled')
      .setDescription('Aktifkan atau nonaktifkan salam otomatis')
      .setRequired(false),
  )
  .addStringOption((opt) =>
    opt
      .setName('preview')
      .setDescription('Kirim preview banner salam sekarang ke channel target')
      .addChoices(
        { name: 'Morning (Pagi)', value: 'morning' },
        { name: 'Night (Malam)', value: 'night' },
      )
      .setRequired(false),
  );

const setupDownloaderBuilder = new SlashCommandBuilder()
  .setName('setup-downloader')
  .setDescription('Setup kategori & 3 channel khusus Media Downloader (Spotify, TikTok, Instagram)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Kategori terpisah (opsional, buat baru jika kosong)')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(false),
  );

export const setupVerifyCommand: BotCommand = {
  name: 'setup-verify',
  toJSON: () => setupVerifyBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const channel = interaction.options.getChannel('channel', true);
    const role = interaction.options.getRole('role', true);
    const title = interaction.options.getString('title');
    const description = interaction.options.getString('description');

    const targetChannel = await interaction.guild.channels.fetch(channel.id);
    if (!targetChannel || !targetChannel.isSendable()) {
      throw new ValidationError('Channel verifikasi tidak valid atau tidak mendukung pengiriman pesan.');
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [{ roleName }, visuals] = await Promise.all([
      useCases.configureGuild.setVerifyConfig(
        interaction.guildId,
        channel.id,
        role.id,
      ),
      buildGatewayPublicVisuals(interaction, useCases.configureGuild),
    ]);

    await targetChannel.send(
      formatVerifyPanelMessage(interaction.guild.name, role.id, title, description, visuals),
    );

    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Verification Ready',
          `Panel verifikasi dikirim ke <#${channel.id}> untuk role **${roleName}**.`,
        ),
      ],
    });
  },
};

export const setupStatsCommand: BotCommand = {
  name: 'setup-stats',
  toJSON: () => setupStatsBuilder.toJSON(),
  async execute(interaction) {
    if (!interaction.guild || !interaction.guildId) return;
    const initialRole = interaction.options.getRole('role');
    const initialMetrics: ServerStatMetric[] = initialRole
      ? [...DEFAULT_STATS_METRICS, 'role_members']
      : [...DEFAULT_STATS_METRICS];

    await interaction.reply({
      ...formatStatsBuilderMessage(
        interaction.guild.name,
        interaction.user.id,
        initialMetrics,
        initialRole?.id ?? null,
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const updateStatsCommand: BotCommand = {
  name: 'update-stats',
  toJSON: () => updateStatsBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await useCases.configureGuild.updateServerStats(interaction.guildId);
    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Stats Updated',
          `${result.updatedChannels} dari ${result.checkedChannels} counter voice channel diperbarui.`,
        ),
      ],
    });
  },
};

export const setupStatusCommand: BotCommand = {
  name: 'setup-status',
  toJSON: () => setupStatusBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const config = await useCases.configureGuild.getConfig(interaction.guildId);
    await interaction.reply({
      embeds: [formatSetupStatusEmbed(interaction.guild.name, config)],
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const setupVoiceCommand: BotCommand = {
  name: 'setup-voice',
  toJSON: () => setupVoiceBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;

    const category = interaction.options.getChannel('category');
    const hubName = interaction.options.getString('hub_name');
    const controlChannel = interaction.options.getChannel('control_channel');

    if (!category && !hubName && !controlChannel) {
      const panel = formatTempVoiceSetupBuilderMessage(
        interaction.guild.name,
        interaction.user.id,
        null,
      );
      await interaction.reply({
        embeds: panel.embeds,
        components: panel.components,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const setupResult = await useCases.manageTempVoice.setupVoiceChannels({
      guildId: interaction.guildId,
      everyoneRoleId: interaction.guild.roles.everyone.id,
      parentId: category?.id ?? null,
      hubName,
      controlChannelId: controlChannel?.id ?? null,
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
  },
};

export const setupGreetingCommand: BotCommand = {
  name: 'setup-greeting',
  toJSON: () => setupGreetingBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const config = await useCases.manageDailyGreetings.configure({
      guildId: interaction.guildId,
      channelId: interaction.options.getChannel('channel')?.id ?? null,
      morningTime: interaction.options.getString('morning_time'),
      nightTime: interaction.options.getString('night_time'),
      timezone: interaction.options.getString('timezone'),
      enabled: interaction.options.getBoolean('enabled'),
    });

    const preview = interaction.options.getString('preview') as GreetingSlot | null;
    if (preview) {
      if (!config.channelId) {
        throw new ValidationError('Pilih opsi `channel` terlebih dahulu untuk mengirim preview salam.');
      }
      await sendGreetingBannerMessage({
        rest: interaction.client.rest,
        channelId: config.channelId,
        slot: preview,
        hhmm: preview === 'morning' ? config.morningTime : config.nightTime,
        timezone: config.timezone,
        guildName: interaction.guild.name,
      });
    }

    await interaction.editReply({
      embeds: [formatDailyGreetingConfigEmbed(interaction.guild.name, config, preview)],
    });
  },
};

export const setupDownloaderCommand: BotCommand = {
  name: 'setup-downloader',
  toJSON: () => setupDownloaderBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;

    const category = interaction.options.getChannel('category');

    if (!category) {
      const panel = formatDownloaderSetupBuilderMessage(
        interaction.guild.name,
        interaction.user.id,
        null,
      );
      await interaction.reply({
        embeds: panel.embeds,
        components: panel.components,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const setupResult = await useCases.manageDownloader.setupChannels({
      guildId: interaction.guildId,
      parentId: category.id,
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
  },
};

const setupBannerBuilder = new SlashCommandBuilder()
  .setName('setup-banner')
  .setDescription('Ubah banner GIF/gambar pada bagian bawah embed publik bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('url')
      .setDescription('URL gambar/GIF https://... (kosongkan jika upload file atau reset)')
      .setMaxLength(512)
      .setRequired(false),
  )
  .addAttachmentOption((opt) =>
    opt
      .setName('file')
      .setDescription('Upload file GIF/gambar langsung dari perangkat (opsional)')
      .setRequired(false),
  )
  .addBooleanOption((opt) =>
    opt
      .setName('reset')
      .setDescription('Kembalikan ke banner GIF default bawaan bot')
      .setRequired(false),
  );

export const setupBannerCommand: BotCommand = {
  name: 'setup-banner',
  toJSON: () => setupBannerBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const url = interaction.options.getString('url');
    const attachment = interaction.options.getAttachment('file');
    const reset = interaction.options.getBoolean('reset');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const updated = await useCases.configureGuild.updateEmbedBanner({
      guildId: interaction.guildId,
      url,
      attachment: attachment ? { url: attachment.url, contentType: attachment.contentType } : null,
      reset,
    });

    await interaction.editReply({
      embeds: [formatEmbedBannerUpdatedEmbed(updated.embedBannerUrl)],
    });
  },
};

const setupAmPremiumBuilder = new SlashCommandBuilder()
  .setName('setup-ampremium')
  .setDescription('Pasang panel AM Premium Generator di channel yang dipilih atau buat channel baru')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel tujuan panel (kosongkan untuk buat channel baru otomatis)')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(false),
  )
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Kategori untuk channel baru jika channel tidak dipilih (opsional)')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(false),
  );

export const setupAmPremiumCommand: BotCommand = {
  name: 'setup-ampremium',
  toJSON: () => setupAmPremiumBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const channel = interaction.options.getChannel('channel');
    const category = interaction.options.getChannel('category');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [setupResult, visuals] = await Promise.all([
      useCases.manageAmPremium.setupPanelChannel({
        guildId: interaction.guildId,
        channelId: channel?.id ?? null,
        categoryId: category?.id ?? null,
      }),
      buildGatewayPublicVisuals(interaction, useCases.configureGuild),
    ]);

    const targetChannel = await interaction.guild.channels.fetch(setupResult.channelId);
    if (!targetChannel || !targetChannel.isSendable()) {
      throw new ValidationError('Channel AM Premium tidak valid atau tidak mendukung pengiriman pesan.');
    }

    await targetChannel.send(formatAmPremiumPanelMessage(interaction.guild.name, visuals));
    const statusText = setupResult.created
      ? `Channel baru <#${setupResult.channelId}> berhasil dibuat dan panel AM Premium Generator sudah dikirim.`
      : `Panel AM Premium Generator berhasil dikirim ke <#${setupResult.channelId}>.`;

    await interaction.editReply({
      embeds: [formatSuccessEmbed('AM Premium Panel Ready', statusText)],
    });
  },
};

const setupNicknameBuilder = new SlashCommandBuilder()
  .setName('setup-nickname')
  .setDescription('Atur tag nickname otomatis per role (depan/belakang) tanpa menghapus nickname user')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('set')
      .setDescription('Pasang atau ubah tag nickname untuk role tertentu')
      .addRoleOption((opt) => opt.setName('role').setDescription('Role target').setRequired(true))
      .addStringOption((opt) =>
        opt
          .setName('position')
          .setDescription('Letak tag di nickname')
          .setRequired(true)
          .addChoices(
            { name: 'Depan (Prefix)', value: 'prefix' },
            { name: 'Belakang (Suffix)', value: 'suffix' },
          ),
      )
      .addStringOption((opt) =>
        opt
          .setName('source')
          .setDescription('Sumber icon/tag nickname')
          .setRequired(true)
          .addChoices(
            { name: 'Pakai Icon/Emoji Role Langsung', value: 'role_icon' },
            { name: 'Custom Emoji / Teks', value: 'custom' },
          ),
      )
      .addStringOption((opt) =>
        opt
          .setName('tag')
          .setDescription('Teks/emoji custom jika memilih mode Custom Emoji / Teks')
          .setMaxLength(16)
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('remove')
      .setDescription('Hapus aturan tag nickname dari suatu role')
      .addRoleOption((opt) => opt.setName('role').setDescription('Role target').setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub.setName('list').setDescription('Lihat semua aturan tag nickname di server'),
  )
  .addSubcommand((sub) =>
    sub
      .setName('sync')
      .setDescription('Sinkronkan nickname member sesuai role yang dimilikinya sekarang')
      .addUserOption((opt) => opt.setName('user').setDescription('Member target').setRequired(true)),
  );

export const setupNicknameCommand: BotCommand = {
  name: 'setup-nickname',
  toJSON: () => setupNicknameBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const sub = interaction.options.getSubcommand(true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (sub === 'set') {
      const role = interaction.options.getRole('role', true);
      const position = interaction.options.getString('position', true) as NicknameTagPosition;
      const source = interaction.options.getString('source', true) as RoleNicknameTagSource;
      const tag = interaction.options.getString('tag');
      const rule = await useCases.manageRoleNicknames.setRule({
        guildId: interaction.guildId,
        roleId: role.id,
        position,
        source,
        tag,
      });
      await interaction.editReply({ embeds: [formatRoleNicknameRuleEmbed(rule)] });
      return;
    }

    if (sub === 'remove') {
      const role = interaction.options.getRole('role', true);
      await useCases.manageRoleNicknames.removeRule(interaction.guildId, role.id);
      await interaction.editReply({ embeds: [formatRoleNicknameRemovedEmbed(role.id)] });
      return;
    }

    if (sub === 'list') {
      const rules = await useCases.manageRoleNicknames.listRules(interaction.guildId);
      await interaction.editReply({ embeds: [formatRoleNicknameListEmbed(rules)] });
      return;
    }

    const user = interaction.options.getUser('user', true);
    const updated = await useCases.manageRoleNicknames.syncMember(interaction.guildId, user.id);
    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Nickname Synced',
          updated
            ? `Nickname <@${user.id}> berhasil diperbarui sesuai aturan role.`
            : `Nickname <@${user.id}> sudah sesuai (atau tidak dapat diubah oleh bot).`,
        ),
      ],
    });
  },
};
