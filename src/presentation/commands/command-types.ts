import type {
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { CommandAccessPolicy } from '../../application/validation/command-access.js';
import type { ConfigureGuildUseCase } from '../../application/use-cases/configure-guild.use-case.js';
import type { HandleMemberEventsUseCase } from '../../application/use-cases/handle-member-events.use-case.js';
import type { LevelMemberUseCase } from '../../application/use-cases/level-member.use-case.js';
import type { ManageBotProfileUseCase } from '../../application/use-cases/manage-bot-profile.use-case.js';
import type { ManageChannelsUseCase } from '../../application/use-cases/manage-channels.use-case.js';
import type { ManageDailyGreetingsUseCase } from '../../application/use-cases/manage-daily-greetings.use-case.js';
import type { ManageDownloaderUseCase } from '../../application/use-cases/manage-downloader.use-case.js';
import type { ManageInvitesUseCase } from '../../application/use-cases/manage-invites.use-case.js';
import type { ManageRolesUseCase } from '../../application/use-cases/manage-roles.use-case.js';
import type { ManageTempVoiceUseCase } from '../../application/use-cases/manage-temp-voice.use-case.js';
import type { ModerateMemberUseCase } from '../../application/use-cases/moderate-member.use-case.js';
import type { VerifyMemberUseCase } from '../../application/use-cases/verify-member.use-case.js';
import type { ManageAmPremiumUseCase } from '../../application/use-cases/manage-am-premium.use-case.js';
import type { ManageRoleNicknamesUseCase } from '../../application/use-cases/manage-role-nicknames.use-case.js';
import type { ManageSocialNotifierUseCase } from '../../application/use-cases/manage-social-notifier.use-case.js';
import type { SendMessageUseCase } from '../../application/use-cases/send-message.use-case.js';

export interface AppUseCases {
  configureGuild: ConfigureGuildUseCase;
  handleMemberEvents: HandleMemberEventsUseCase;
  levelMember: LevelMemberUseCase;
  manageInvites: ManageInvitesUseCase;
  verifyMember: VerifyMemberUseCase;
  manageRoles: ManageRolesUseCase;
  manageChannels: ManageChannelsUseCase;
  manageTempVoice: ManageTempVoiceUseCase;
  manageDailyGreetings: ManageDailyGreetingsUseCase;
  manageDownloader: ManageDownloaderUseCase;
  manageAmPremium: ManageAmPremiumUseCase;
  manageRoleNicknames: ManageRoleNicknamesUseCase;
  manageSocialNotifier: ManageSocialNotifierUseCase;
  sendMessage: SendMessageUseCase;
  moderateMember: ModerateMemberUseCase;
  manageBotProfile: ManageBotProfileUseCase;
  accessPolicy: CommandAccessPolicy;
}

export interface BotCommand {
  name: string;
  toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: ChatInputCommandInteraction, useCases: AppUseCases): Promise<void>;
}
